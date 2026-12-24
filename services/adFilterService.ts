import Logger from "@/utils/Logger";
import { sharedTcpHttpServer, isLoopbackAddress, HttpRequest, HttpResponse } from "./tcpHttpServer";
import { isHttpUrl, isM3u8Url, processPlaylistRecursive, FilterStats } from "./m3u8AdFilter";

const logger = Logger.withTag("AdFilterService");

export const ADFILTER_ROUTE_PREFIX = "/adfilter/";
export const DEFAULT_RESOLVE_TIMEOUT_MS = 12000;
export const DEFAULT_SELF_CHECK_TIMEOUT_MS = 3000;
const MAX_CACHE_ENTRIES = 40;
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const FETCH_MAX_RETRIES = 1;
const SELF_CHECK_MAX_RETRIES = 1;

export class HttpStatusError extends Error {
  public readonly status: number;

  constructor(status: number) {
    super(`HTTP ${status}`);
    this.name = "HttpStatusError";
    this.status = status;
  }
}

const isRetryableFetchError = (error: unknown): boolean => {
  if (error instanceof HttpStatusError) {
    return error.status >= 500;
  }
  return true;
};

const classifyFallbackReason = (error: unknown, timedOut: boolean): string => {
  if (timedOut) {
    return "timeout";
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

export interface ResolvePlayableUrlOptions {
  enabled?: boolean;
  stripDiscontinuity?: boolean;
  timeoutMs?: number;
  selfCheck?: (localUrl: string, timeoutMs: number) => Promise<boolean>;
  selfCheckTimeoutMs?: number;
}

export interface ResolvePlayableUrlResult {
  url: string;
  filtered: boolean;
  stats?: FilterStats;
  reason?: string;
}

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

    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }

    this.entries.set(id, {
      token,
      body,
      createdAt: Date.now(),
    });
    return { id, token };
  }

  public get(id: string, token: string): string | null {
    if (!id || !token) return null;
    const entry = this.entries.get(id);
    if (!entry) return null;
    if (Date.now() - entry.createdAt > this.ttlMs) {
      this.entries.delete(id);
      return null;
    }
    if (!constantTimeEqual(entry.token, token)) {
      return null;
    }
    return entry.body;
  }

  public prune() {
    const now = Date.now();
    for (const [id, entry] of this.entries.entries()) {
      if (now - entry.createdAt > this.ttlMs) {
        this.entries.delete(id);
      }
    }
  }

  public clear() {
    this.entries.clear();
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

  public async resolvePlayableUrl(
    originalUrl: string,
    options: ResolvePlayableUrlOptions = {}
  ): Promise<ResolvePlayableUrlResult> {
    const enabled = options.enabled !== false;
    const timeoutMs = options.timeoutMs ?? DEFAULT_RESOLVE_TIMEOUT_MS;
    const selfCheckTimeoutMs = options.selfCheckTimeoutMs ?? DEFAULT_SELF_CHECK_TIMEOUT_MS;
    const selfCheckFn = options.selfCheck ?? defaultSelfCheckLocalPlaylist;

    if (!enabled || !isM3u8Url(originalUrl) || this.isLocalFilteredUrl(originalUrl)) {
      return { url: originalUrl, filtered: false, reason: "skipped" };
    }

    const deadline = Date.now() + timeoutMs;
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const timeoutPromise = new Promise<ResolvePlayableUrlResult>((resolve) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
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
          const text = await resp.text();
          const finalUrl = resp.url && isHttpUrl(resp.url) ? resp.url : url;
          return { finalUrl, text };
        };

        const fetchText = async (url: string): Promise<{ finalUrl: string; text: string }> => {
          let lastError: unknown;
          for (let attempt = 0; attempt <= FETCH_MAX_RETRIES; attempt++) {
            try {
              return await fetchTextOnce(url);
            } catch (error) {
              lastError = error;
              const hasBudget = Date.now() < deadline;
              if (
                attempt >= FETCH_MAX_RETRIES ||
                timedOut ||
                !hasBudget ||
                !isRetryableFetchError(error)
              ) {
                throw error;
              }
              logger.warn(
                `Ad filter fetch retry (${attempt + 1}/${FETCH_MAX_RETRIES}) for error: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
            }
          }
          throw lastError;
        };

        const result = await processPlaylistRecursive(originalUrl, {
          fetchText,
          removeAds: true,
          stripDiscontinuity: Boolean(options.stripDiscontinuity),
          maxDepth: 3,
          registerPlaylist: (body: string) => {
            const { id, token } = this.store.put(body);
            return `${baseLocalUrl}${ADFILTER_ROUTE_PREFIX}${id}/${token}.m3u8`;
          },
        });

        if (timedOut) {
          return { url: originalUrl, filtered: false, reason: "timeout" };
        }

        if (!result.filtered) {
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
          return { url: originalUrl, filtered: false, reason: "timeout" };
        }
        if (!ranAnySelfCheck) {
          logger.warn("Ad filter self-check skipped due to exhausted timeout budget");
          return { url: originalUrl, filtered: false, reason: "timeout" };
        }
        if (!selfCheckOk) {
          logger.warn("Ad filter local playlist self-check failed, falling back to original URL");
          return {
            url: originalUrl,
            filtered: false,
            stats: result.stats,
            reason: "self_check_failed",
          };
        }

        logger.info(
          `Ad filter applied: reason=${result.reason || "media"} ` +
            `blocks=${result.stats?.origBlocks ?? "?"}->${result.stats?.keptBlocks ?? "?"} ` +
            `removed=${result.stats?.removedBlocks ?? 0} ` +
            `stripped=${result.stats?.discontinuityStripped ?? 0} ` +
            `segs=${result.stats?.origSegments ?? "?"}->${result.stats?.keptSegments ?? "?"}`
        );

        return {
          url: result.url,
          filtered: true,
          stats: result.stats,
          reason: result.reason,
        };
      } catch (error) {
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
      return await Promise.race([workPromise, timeoutPromise]);
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  public clearCache() {
    this.store.clear();
  }
}

export const adFilterService = new AdFilterService();
export default adFilterService;
