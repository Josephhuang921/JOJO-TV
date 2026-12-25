import Logger from "@/utils/Logger";
import { sharedTcpHttpServer, isLoopbackAddress, HttpRequest, HttpResponse } from "./tcpHttpServer";
import { isHttpUrl, isM3u8Url, processPlaylistRecursive, FilterStats } from "./m3u8AdFilter";

const logger = Logger.withTag("AdFilterService");

export const ADFILTER_ROUTE_PREFIX = "/adfilter/";
export const DEFAULT_RESOLVE_TIMEOUT_MS = 12000;
export const DEFAULT_SELF_CHECK_TIMEOUT_MS = 3000;
export const MAX_PLAYLIST_FETCH_BYTES = 4 * 1024 * 1024; // 4 MB safety limit
export const FETCH_MAX_RETRIES = 2;
export const FETCH_RETRY_BASE_DELAY_MS = 200;
export const FETCH_RETRY_MAX_DELAY_MS = 1000;
const MAX_CACHE_ENTRIES = 40;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes (sliding)
const SELF_CHECK_MAX_RETRIES = 1;

export class HttpStatusError extends Error {
  public readonly status: number;

  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = "HttpStatusError";
    this.status = status;
  }
}

export class PlaylistSizeLimitError extends Error {
  public readonly bytesRead: number;
  public readonly maxBytes: number;

  constructor(bytesRead: number, maxBytes: number) {
    super(`Playlist exceeded size limit (${bytesRead} > ${maxBytes} bytes)`);
    this.name = "PlaylistSizeLimitError";
    this.bytesRead = bytesRead;
    this.maxBytes = maxBytes;
  }
}

export function computeRetryBackoffMs(
  attempt: number,
  baseDelayMs = FETCH_RETRY_BASE_DELAY_MS,
  maxDelayMs = FETCH_RETRY_MAX_DELAY_MS
): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  const safeBase = Math.max(0, baseDelayMs);
  const safeMax = Math.max(safeBase, maxDelayMs);
  return Math.min(safeMax, safeBase * Math.pow(2, safeAttempt));
}

const getUtf8ByteLength = (str: string): number => {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(str).length;
  }
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
};

/**
 * Read an HTTP response body as UTF-8 text while enforcing a hard byte limit.
 * Streams via ReadableStream reader when available, cancelling and aborting immediately on overflow.
 */
export async function readResponseTextWithLimit(
  resp: {
    headers?: { get?: (name: string) => string | null };
    body?: { getReader?: () => { read: () => Promise<{ done: boolean; value?: Uint8Array | string }>; cancel?: () => Promise<unknown> } } | null;
    text: () => Promise<string>;
  },
  maxBytes = MAX_PLAYLIST_FETCH_BYTES,
  controller?: AbortController | null
): Promise<string> {
  const contentLengthRaw = resp.headers?.get?.("content-length");
  if (contentLengthRaw) {
    const declaredLen = parseInt(contentLengthRaw, 10);
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      try {
        controller?.abort();
      } catch {
        // Ignore abort errors
      }
      throw new PlaylistSizeLimitError(declaredLen, maxBytes);
    }
  }

  const reader = resp.body && typeof resp.body.getReader === "function" ? resp.body.getReader() : null;
  if (reader) {
    const decoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;
    const chunks: string[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value === undefined || value === null) continue;
        if (typeof value === "string") {
          totalBytes += getUtf8ByteLength(value);
          if (totalBytes > maxBytes) {
            reader.cancel?.().catch(() => {});
            try {
              controller?.abort();
            } catch {
              // Ignore abort errors
            }
            throw new PlaylistSizeLimitError(totalBytes, maxBytes);
          }
          chunks.push(value);
        } else {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            reader.cancel?.().catch(() => {});
            try {
              controller?.abort();
            } catch {
              // Ignore abort errors
            }
            throw new PlaylistSizeLimitError(totalBytes, maxBytes);
          }
          if (decoder) {
            chunks.push(decoder.decode(value, { stream: true }));
          } else {
            let s = "";
            for (let i = 0; i < value.length; i++) {
              s += String.fromCharCode(value[i]);
            }
            chunks.push(s);
          }
        }
      }
      if (decoder) {
        const tail = decoder.decode();
        if (tail) chunks.push(tail);
      }
      return chunks.join("");
    } catch (err) {
      if (err instanceof PlaylistSizeLimitError) {
        throw err;
      }
      reader.cancel?.().catch(() => {});
      throw err;
    }
  }

  const text = await resp.text();
  const bytes = getUtf8ByteLength(text);
  if (bytes > maxBytes) {
    throw new PlaylistSizeLimitError(bytes, maxBytes);
  }
  return text;
}

const isRetryableFetchError = (error: unknown): boolean => {
  if (error instanceof PlaylistSizeLimitError) {
    return false;
  }
  if (error instanceof HttpStatusError) {
    return error.status >= 500;
  }
  return true;
};

const classifyFallbackReason = (error: unknown, timedOut: boolean): string => {
  if (timedOut) {
    return "timeout";
  }
  if (error instanceof PlaylistSizeLimitError) {
    return "size_limit";
  }
  if (error instanceof HttpStatusError) {
    return error.status === 404 ? "http_404" : `http_${error.status}`;
  }
  if (error instanceof Error) {
    const msg = error.message.toLowerCase();
    if (error.name === "AbortError" || msg.includes("timeout") || msg.includes("aborted")) {
      return "timeout";
    }
    const httpMatch = error.message.match(/^HTTP\s+(\d{3})$/i);
    if (httpMatch) {
      return httpMatch[1] === "404" ? "http_404" : `http_${httpMatch[1]}`;
    }
  }
  return "error";
};

const sleepWithAbort = (delayMs: number, signal?: AbortSignal): Promise<void> => {
  if (delayMs <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.("abort", onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener?.("abort", onAbort, { once: true });
  });
};

export interface ResolvePlayableUrlOptions {
  enabled?: boolean;
  /** @deprecated v19 已停用（移除分段標記在 ExoPlayer 會造成卡頓），傳入 true 亦一律忽略 */
  stripDiscontinuity?: boolean;
  timeoutMs?: number;
  selfCheck?: (localUrl: string, timeoutMs: number) => Promise<boolean>;
  selfCheckTimeoutMs?: number;
  maxFetchBytes?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
}

export interface ResolvePlayableUrlResult {
  url: string;
  filtered: boolean;
  stats?: FilterStats;
  /** Representative VOD duration in seconds (never double-counted across master variants). */
  estimatedDurationSec?: number;
  reason?: string;
}

export interface AdFilterLastSummary {
  timestamp: number;
  host?: string;
  filtered: boolean;
  removedBlocks: number;
  removedDurationSec: number;
  reason?: string;
  playbackFallback?: boolean;
}

const extractHostSafe = (rawUrl: string): string | undefined => {
  const m = (rawUrl || "").match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#:]+)/);
  return m?.[1]?.toLowerCase();
};

export const formatAdFilterLastSummary = (summary: AdFilterLastSummary | null | undefined): string => {
  if (!summary) {
    return "尚無播放過濾紀錄";
  }
  const hostSuffix = summary.host ? ` · ${summary.host}` : "";
  if (summary.playbackFallback) {
    return `本機過濾清單播放失敗，已退回原網址${hostSuffix}`;
  }
  if (summary.filtered && summary.removedBlocks > 0) {
    const dur =
      summary.removedDurationSec > 0 ? `（約 ${Math.round(summary.removedDurationSec)} 秒）` : "";
    return `已移除 ${summary.removedBlocks} 段廣告${dur}${hostSuffix}`;
  }
  if (summary.reason === "skipped") {
    return `非 .m3u8 網址，已略過過濾${hostSuffix}`;
  }
  if (summary.reason === "live") {
    return `直播串流，不進行靜態過濾${hostSuffix}`;
  }
  if (summary.reason === "http_404") {
    return `清單 404，已退回原網址${hostSuffix}`;
  }
  if (summary.reason === "timeout") {
    return `解析逾時，已退回原網址${hostSuffix}`;
  }
  if (summary.reason === "self_check_failed") {
    return `本機清單自檢失敗，已退回原網址${hostSuffix}`;
  }
  if (summary.reason === "validation_failed") {
    return `清單驗證失敗，已退回原網址${hostSuffix}`;
  }
  if (summary.reason === "unchanged" || summary.reason === "master") {
    return `未偵測到符合規則的廣告段${hostSuffix}`;
  }
  return `未過濾（${summary.reason || "未知"}）${hostSuffix}`;
};

export const defaultSelfCheckLocalPlaylist = async (
  localUrl: string,
  timeoutMs: number
): Promise<boolean> => {
  if (timeoutMs <= 0) return false;

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const timeoutPromise = new Promise<boolean>((resolve) => {
    timerId = setTimeout(() => {
      try {
        controller?.abort();
      } catch {
        // Ignore abort errors
      }
      resolve(false);
    }, timeoutMs);
  });

  const checkPromise = (async (): Promise<boolean> => {
    try {
      const resp = await fetch(localUrl, {
        method: "GET",
        headers: {
          Accept: "application/vnd.apple.mpegurl, text/plain, */*",
        },
        signal: controller?.signal,
      });
      if (!resp.ok || resp.status !== 200) {
        return false;
      }
      const body = await resp.text();
      return body.trimStart().startsWith("#EXTM3U");
    } catch {
      return false;
    }
  })();

  try {
    return await Promise.race([checkPromise, timeoutPromise]);
  } finally {
    if (timerId) {
      clearTimeout(timerId);
    }
  }
};

interface StoredPlaylist {
  token: string;
  body: string;
  createdAt: number;
  lastAccessedAt: number;
}

const randomHex = (length: number): string => {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  const cryptoObj = (globalThis as any)?.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, length);
};

export const constantTimeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
};

export class AdFilterPlaylistStore {
  private entries = new Map<string, StoredPlaylist>();
  private pinnedIds = new Set<string>();
  private counter = 0;
  private maxEntries: number;
  private ttlMs: number;

  constructor(maxEntries = MAX_CACHE_ENTRIES, ttlMs = CACHE_TTL_MS) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  public put(body: string): { id: string; token: string } {
    this.prune();
    this.counter += 1;
    const id = `${this.counter.toString(36)}-${randomHex(8)}`;
    const token = randomHex(32);
    const now = Date.now();

    while (this.entries.size >= this.maxEntries) {
      let evictKey: string | null = null;
      for (const candidateKey of this.entries.keys()) {
        if (!this.pinnedIds.has(candidateKey)) {
          evictKey = candidateKey;
          break;
        }
      }
      if (!evictKey) {
        // All entries are currently pinned for active playback; do not evict them
        break;
      }
      this.entries.delete(evictKey);
    }

    this.entries.set(id, {
      token,
      body,
      createdAt: now,
      lastAccessedAt: now,
    });
    return { id, token };
  }

  public get(id: string, token: string): string | null {
    if (!id || !token) return null;
    const entry = this.entries.get(id);
    if (!entry) return null;
    const now = Date.now();
    if (!this.pinnedIds.has(id) && now - entry.lastAccessedAt > this.ttlMs) {
      this.entries.delete(id);
      return null;
    }
    if (!constantTimeEqual(entry.token, token)) {
      return null;
    }
    // Sliding TTL refresh + LRU touch (move to MRU end of Map)
    entry.lastAccessedAt = now;
    this.entries.delete(id);
    this.entries.set(id, entry);
    return entry.body;
  }

  public delete(id: string): void {
    this.pinnedIds.delete(id);
    this.entries.delete(id);
  }

  public pin(ids: string | string[]): void {
    const list = Array.isArray(ids) ? ids : [ids];
    for (const id of list) {
      if (id && this.entries.has(id)) {
        this.pinnedIds.add(id);
        const entry = this.entries.get(id)!;
        entry.lastAccessedAt = Date.now();
      }
    }
  }

  public unpin(ids: string | string[]): void {
    const list = Array.isArray(ids) ? ids : [ids];
    for (const id of list) {
      this.pinnedIds.delete(id);
    }
  }

  public unpinAll(): void {
    this.pinnedIds.clear();
  }

  public isPinned(id: string): boolean {
    return this.pinnedIds.has(id);
  }

  public prune() {
    const now = Date.now();
    for (const [id, entry] of this.entries.entries()) {
      if (this.pinnedIds.has(id)) {
        continue;
      }
      if (now - entry.lastAccessedAt > this.ttlMs) {
        this.entries.delete(id);
      }
    }
  }

  public clear() {
    this.entries.clear();
    this.pinnedIds.clear();
  }

  public size(): number {
    return this.entries.size;
  }
}

export const parseAdFilterRequestPath = (
  rawUrl: string
): { id: string; token: string } | null => {
  const pathPart = (rawUrl || "").split("?")[0];
  if (!pathPart.startsWith(ADFILTER_ROUTE_PREFIX)) {
    return null;
  }
  const rest = pathPart.slice(ADFILTER_ROUTE_PREFIX.length);
  // Strict format: /adfilter/<id>/<token>.m3u8
  const match = rest.match(/^([a-zA-Z0-9-]+)\/([a-fA-F0-9]{16,64})\.m3u8$/);
  if (!match) {
    return null;
  }
  return {
    id: match[1],
    token: match[2].toLowerCase(),
  };
};

class AdFilterService {
  private store = new AdFilterPlaylistStore();
  private routeRegistered = false;
  private urlToRegisteredIds = new Map<string, string[]>();
  private activePinnedUrl: string | null = null;
  private lastSummary: AdFilterLastSummary | null = null;

  public ensureRouteRegistered() {
    if (this.routeRegistered) return;
    sharedTcpHttpServer.registerRoute(ADFILTER_ROUTE_PREFIX, (req) => this.handleRequest(req));
    this.routeRegistered = true;
  }

  public handleRequest(request: HttpRequest): HttpResponse {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return {
        statusCode: 405,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: "Method Not Allowed",
      };
    }

    // Restrict local playlist endpoint to loopback connections only
    if (request.remoteAddress && !isLoopbackAddress(request.remoteAddress)) {
      logger.warn("Blocked non-loopback request to adfilter route");
      return {
        statusCode: 403,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: "Forbidden",
      };
    }

    const parsed = parseAdFilterRequestPath(request.url);
    if (!parsed) {
      return {
        statusCode: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: "Not Found",
      };
    }

    const playlist = this.store.get(parsed.id, parsed.token);
    if (playlist === null) {
      return {
        statusCode: 403,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: "Forbidden",
      };
    }

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/vnd.apple.mpegurl; charset=utf-8",
        "Cache-Control": "no-store",
      },
      body: playlist,
      headOnly: request.method === "HEAD",
    };
  }

  public isLocalFilteredUrl(url: string): boolean {
    return /^http:\/\/127\.0\.0\.1:\d+\/adfilter\//.test(url || "");
  }

  /**
   * Pin the currently playing local playlist (and its child playlists for master streams)
   * so it is never evicted or expired while playback is active. Pass null to unpin.
   */
  public setActivePlaybackUrl(localUrl: string | null | undefined): void {
    if (this.activePinnedUrl === (localUrl || null)) {
      return;
    }
    this.store.unpinAll();
    this.activePinnedUrl = null;

    if (!localUrl || !this.isLocalFilteredUrl(localUrl)) {
      return;
    }

    const ids = this.urlToRegisteredIds.get(localUrl);
    if (ids && ids.length > 0) {
      this.store.pin(ids);
      this.activePinnedUrl = localUrl;
      return;
    }

    const pathOnly = localUrl.replace(/^http:\/\/127\.0\.0\.1:\d+/, "");
    const parsed = parseAdFilterRequestPath(pathOnly);
    if (parsed) {
      this.store.pin(parsed.id);
      this.activePinnedUrl = localUrl;
    }
  }

  public getCacheSize(): number {
    return this.store.size();
  }

  public getLastSummary(): AdFilterLastSummary | null {
    return this.lastSummary;
  }

  public recordPlaybackFallback(reason?: string): void {
    this.lastSummary = {
      timestamp: Date.now(),
      host: this.lastSummary?.host,
      filtered: false,
      removedBlocks: 0,
      removedDurationSec: 0,
      reason: reason || "playback_fallback",
      playbackFallback: true,
    };
  }

  public async resolvePlayableUrl(
    originalUrl: string,
    options: ResolvePlayableUrlOptions = {}
  ): Promise<ResolvePlayableUrlResult> {
    const enabled = options.enabled !== false;
    const timeoutMs = options.timeoutMs ?? DEFAULT_RESOLVE_TIMEOUT_MS;
    const selfCheckTimeoutMs = options.selfCheckTimeoutMs ?? DEFAULT_SELF_CHECK_TIMEOUT_MS;
    const selfCheckFn = options.selfCheck ?? defaultSelfCheckLocalPlaylist;
    const maxFetchBytes = options.maxFetchBytes ?? MAX_PLAYLIST_FETCH_BYTES;
    const maxRetries = options.maxRetries ?? FETCH_MAX_RETRIES;
    const retryBaseDelayMs = options.retryBaseDelayMs ?? FETCH_RETRY_BASE_DELAY_MS;
    const retryMaxDelayMs = options.retryMaxDelayMs ?? FETCH_RETRY_MAX_DELAY_MS;

    if (!enabled || !isM3u8Url(originalUrl) || this.isLocalFilteredUrl(originalUrl)) {
      return { url: originalUrl, filtered: false, reason: "skipped" };
    }

    const deadline = Date.now() + timeoutMs;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const registeredIds: string[] = [];

    const rollbackRegistered = () => {
      for (const id of registeredIds) {
        this.store.delete(id);
      }
      registeredIds.length = 0;
    };

    const timeoutPromise = new Promise<ResolvePlayableUrlResult>((resolve) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        rollbackRegistered();
        try {
          controller?.abort();
        } catch {
          // Ignore abort errors
        }
        logger.warn(`Ad filter resolving timed out after ${timeoutMs}ms, falling back to original URL`);
        resolve({ url: originalUrl, filtered: false, reason: "timeout" });
      }, timeoutMs);
    });

    const workPromise = (async (): Promise<ResolvePlayableUrlResult> => {
      try {
        this.ensureRouteRegistered();
        const baseLocalUrl = await sharedTcpHttpServer.startLocal("adfilter");

        if (timedOut) {
          rollbackRegistered();
          return { url: originalUrl, filtered: false, reason: "timeout" };
        }

        const fetchTextOnce = async (url: string): Promise<{ finalUrl: string; text: string }> => {
          const resp = await fetch(url, {
            method: "GET",
            headers: {
              "User-Agent": "Mozilla/5.0",
              Accept: "application/vnd.apple.mpegurl,*/*",
            },
            signal: controller?.signal,
          });
          if (!resp.ok) {
            throw new HttpStatusError(resp.status);
          }
          const text = await readResponseTextWithLimit(resp as any, maxFetchBytes, controller);
          const finalUrl = resp.url && isHttpUrl(resp.url) ? resp.url : url;
          return { finalUrl, text };
        };

        const fetchText = async (url: string): Promise<{ finalUrl: string; text: string }> => {
          let lastError: unknown;
          for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
              return await fetchTextOnce(url);
            } catch (error) {
              lastError = error;
              const remainingMs = deadline - Date.now();
              if (
                attempt >= maxRetries ||
                timedOut ||
                remainingMs <= 0 ||
                !isRetryableFetchError(error)
              ) {
                throw error;
              }
              const backoffMs = Math.min(
                computeRetryBackoffMs(attempt, retryBaseDelayMs, retryMaxDelayMs),
                remainingMs
              );
              logger.warn(
                `Ad filter fetch retry (${attempt + 1}/${maxRetries}) in ${backoffMs}ms for error: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
              await sleepWithAbort(backoffMs, controller?.signal);
              if (timedOut || Date.now() >= deadline) {
                throw error;
              }
            }
          }
          throw lastError;
        };

        const result = await processPlaylistRecursive(originalUrl, {
          fetchText,
          removeAds: true,
          maxDepth: 3,
          registerPlaylist: (body: string) => {
            if (timedOut) {
              throw new Error("Ad filter resolve timed out before register");
            }
            const { id, token } = this.store.put(body);
            registeredIds.push(id);
            return `${baseLocalUrl}${ADFILTER_ROUTE_PREFIX}${id}/${token}.m3u8`;
          },
        });

        if (timedOut) {
          rollbackRegistered();
          return { url: originalUrl, filtered: false, reason: "timeout" };
        }

        if (!result.filtered) {
          rollbackRegistered();
          if (result.reason === "validation_failed") {
            logger.warn("Ad filter playlist validation failed, falling back to original URL");
            return {
              url: originalUrl,
              filtered: false,
              stats: result.stats,
              reason: "validation_failed",
            };
          }
          logger.debug(`Ad filter fallback/unchanged: reason=${result.reason || "unchanged"}`);
          return {
            url: result.url,
            filtered: false,
            stats: result.stats,
            estimatedDurationSec: result.estimatedDurationSec,
            reason: result.reason,
          };
        }

        // Pre-play self-check against the local loopback URL (master checks master itself), retry once
        let selfCheckOk = false;
        let ranAnySelfCheck = false;
        for (let attempt = 0; attempt <= SELF_CHECK_MAX_RETRIES; attempt++) {
          const remainingBudget = Math.max(0, deadline - Date.now());
          const checkTimeout = Math.min(selfCheckTimeoutMs, remainingBudget);
          if (checkTimeout <= 0 || timedOut) {
            break;
          }
          ranAnySelfCheck = true;
          selfCheckOk = await selfCheckFn(result.url, checkTimeout);
          if (selfCheckOk || timedOut) {
            break;
          }
          if (attempt < SELF_CHECK_MAX_RETRIES) {
            logger.warn(
              `Ad filter self-check failed, retrying (${attempt + 1}/${SELF_CHECK_MAX_RETRIES})`
            );
          }
        }
        if (timedOut) {
          rollbackRegistered();
          return { url: originalUrl, filtered: false, reason: "timeout" };
        }
        if (!ranAnySelfCheck) {
          rollbackRegistered();
          logger.warn("Ad filter self-check skipped due to exhausted timeout budget");
          return { url: originalUrl, filtered: false, reason: "timeout" };
        }
        if (!selfCheckOk) {
          rollbackRegistered();
          logger.warn("Ad filter local playlist self-check failed, falling back to original URL");
          return {
            url: originalUrl,
            filtered: false,
            stats: result.stats,
            reason: "self_check_failed",
          };
        }

        // Remember all registered playlist IDs (master + children) for active playback pinning
        if (registeredIds.length > 0) {
          this.urlToRegisteredIds.set(result.url, [...registeredIds]);
          if (this.urlToRegisteredIds.size > MAX_CACHE_ENTRIES * 2) {
            const oldestKey = this.urlToRegisteredIds.keys().next().value;
            if (oldestKey && oldestKey !== this.activePinnedUrl) {
              this.urlToRegisteredIds.delete(oldestKey);
            }
          }
        }

        logger.info(
          `Ad filter applied: reason=${result.reason || "media"} ` +
            `blocks=${result.stats?.origBlocks ?? "?"}->${result.stats?.keptBlocks ?? "?"} ` +
            `removed=${result.stats?.removedBlocks ?? 0} ` +
            `segs=${result.stats?.origSegments ?? "?"}->${result.stats?.keptSegments ?? "?"}`
        );

        return {
          url: result.url,
          filtered: true,
          stats: result.stats,
          estimatedDurationSec: result.estimatedDurationSec,
          reason: result.reason,
        };
      } catch (error) {
        rollbackRegistered();
        const reason = classifyFallbackReason(error, timedOut);
        logger.warn(
          `Ad filter failed, falling back to original URL: reason=${reason} detail=${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return { url: originalUrl, filtered: false, reason };
      }
    })();

    try {
      const outcome = await Promise.race([workPromise, timeoutPromise]);
      this.lastSummary = {
        timestamp: Date.now(),
        host: extractHostSafe(originalUrl),
        filtered: outcome.filtered,
        removedBlocks: outcome.stats?.removedBlocks ?? 0,
        removedDurationSec: outcome.stats?.removedDuration ?? 0,
        reason: outcome.reason,
        playbackFallback: false,
      };
      return outcome;
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  public clearCache() {
    this.store.clear();
    this.urlToRegisteredIds.clear();
    this.activePinnedUrl = null;
    this.lastSummary = null;
  }
}

export const adFilterService = new AdFilterService();
export default adFilterService;
