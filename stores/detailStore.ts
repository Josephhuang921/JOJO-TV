import { create } from "zustand";
import { ApiSite, SearchResult, api, normalizeTitleForMatch } from "@/services/api";
import { generateSearchVariants } from "@/services/searchVariants";
import { getResolutionFromM3U8 } from "@/services/m3u8";
import { useSettingsStore } from "@/stores/settingsStore";
import { FavoriteManager } from "@/services/storage";
import { isAdFilterFriendlySource } from "@/utils/sourceAdFilter";
import {
  getCachedSourceHealthMap,
  getHealthBucket,
  loadSourceHealth,
  sortBySourceHealth,
} from "@/services/sourceHealth";
import Logger from "@/utils/Logger";

const logger = Logger.withTag('DetailStore');

const stablePrioritizeAdFilterSources = <T extends { source_name?: string }>(
  list: T[],
  adFilterEnabled: boolean
): T[] => {
  if (!adFilterEnabled || list.length <= 1) {
    return list;
  }
  return list
    .map((item, idx) => ({ item, idx, friendly: isAdFilterFriendlySource(item.source_name) }))
    .sort((a, b) => {
      if (a.friendly !== b.friendly) {
        return a.friendly ? -1 : 1;
      }
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
};

export const FAILED_SOURCE_ACTIVE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const SOURCE_SEARCH_CONCURRENCY = 5;
export const SOURCE_SEARCH_TIMEOUT_MS = 10_000;
export const SOURCE_SEARCH_ALL_TIMEOUT_MS = 12_000;
export const SOURCE_SEARCH_RETRY_DELAY_MS = 200;
export const EXPANDED_SEARCH_MAX_VARIANTS = 8;
export const EXPANDED_SEARCH_TIMEOUT_MS = 20_000;

export type SourceSearchFailureReason =
  | "no_enabled_sources"
  | "no_results"
  | "timeout"
  | "network"
  | "unauthorized"
  | "partial_error"
  | "unknown";

export interface SourceSearchStats {
  total: number;
  succeededWithResults: number;
  succeededEmpty: number;
  timedOut: number;
  networkErrors: number;
  unauthorizedErrors: number;
  otherErrors: number;
}

type SingleSearchOutcome =
  | "ok_with_results"
  | "ok_empty"
  | "timeout"
  | "network"
  | "unauthorized"
  | "other_error"
  | "aborted";

export function createEmptySourceSearchStats(): SourceSearchStats {
  return {
    total: 0,
    succeededWithResults: 0,
    succeededEmpty: 0,
    timedOut: 0,
    networkErrors: 0,
    unauthorizedErrors: 0,
    otherErrors: 0,
  };
}

function recordOutcome(stats: SourceSearchStats, outcome: SingleSearchOutcome): void {
  if (outcome === "aborted") return;
  stats.total += 1;
  switch (outcome) {
    case "ok_with_results":
      stats.succeededWithResults += 1;
      break;
    case "ok_empty":
      stats.succeededEmpty += 1;
      break;
    case "timeout":
      stats.timedOut += 1;
      break;
    case "network":
      stats.networkErrors += 1;
      break;
    case "unauthorized":
      stats.unauthorizedErrors += 1;
      break;
    case "other_error":
    default:
      stats.otherErrors += 1;
      break;
  }
}

export function classifySourceSearchError(stats: SourceSearchStats): SourceSearchFailureReason {
  if (stats.total <= 0) {
    return "no_enabled_sources";
  }
  if (stats.unauthorizedErrors > 0 && stats.succeededWithResults === 0) {
    return "unauthorized";
  }
  if (
    stats.timedOut > 0 &&
    stats.succeededEmpty === 0 &&
    stats.networkErrors === 0 &&
    stats.otherErrors === 0
  ) {
    return "timeout";
  }
  if (
    stats.networkErrors > 0 &&
    stats.succeededEmpty === 0 &&
    stats.timedOut === 0 &&
    stats.otherErrors === 0
  ) {
    return "network";
  }
  if (stats.timedOut + stats.networkErrors + stats.otherErrors > 0) {
    return "partial_error";
  }
  if (stats.succeededEmpty > 0) {
    return "no_results";
  }
  return "unknown";
}

export function formatSourceSearchErrorMessage(
  query: string,
  reason: SourceSearchFailureReason,
  stats?: SourceSearchStats | null
): string {
  switch (reason) {
    case "no_enabled_sources":
      return "目前沒有啟用的影片來源，請前往設定頁檢查";
    case "unauthorized":
      return "登入狀態已過期或未授權（401），請重新登入後重試";
    case "timeout":
      return `搜尋「${query}」時來源全部逾時，請稍後重試`;
    case "network":
      return `搜尋「${query}」時發生網路錯誤，無法連線至來源，請檢查網路後重試`;
    case "partial_error": {
      const parts: string[] = [];
      if (stats?.timedOut) parts.push(`逾時 ${stats.timedOut}`);
      const otherErrCount = (stats?.networkErrors || 0) + (stats?.otherErrors || 0);
      if (otherErrCount) parts.push(`錯誤 ${otherErrCount}`);
      if (stats?.succeededEmpty) parts.push(`無結果 ${stats.succeededEmpty}`);
      const suffix = parts.length > 0 ? `（${parts.join("、")}）` : "";
      return `未找到「${query}」的可用來源${suffix}，請點擊重試`;
    }
    case "no_results":
      return stats && stats.total > 0
        ? `所有來源（共 ${stats.total} 個）皆未找到「${query}」，請嘗試其他關鍵字或重試`
        : `未找到「${query}」的可用播放源，請嘗試其他關鍵字或重試`;
    case "unknown":
    default:
      return `搜尋「${query}」失敗，請稍後重試`;
  }
}

function createTimeoutAbortError(): Error {
  const err = new Error("SOURCE_SEARCH_TIMEOUT");
  err.name = "TimeoutError";
  return err;
}

function classifyFetchError(
  error: unknown,
  didTimeout: boolean,
  outerAborted: boolean
): SingleSearchOutcome {
  if (outerAborted) {
    return "aborted";
  }
  if (didTimeout) {
    return "timeout";
  }
  const errObj = error as { name?: string; message?: string } | null;
  const name = typeof errObj?.name === "string" ? errObj.name : "";
  const message = typeof errObj?.message === "string" ? errObj.message : "";
  if (name === "TimeoutError") {
    return "timeout";
  }
  if (message === "UNAUTHORIZED" || /\b401\b/.test(message)) {
    return "unauthorized";
  }
  if (name === "AbortError" || /timeout|timed\s*out/i.test(message)) {
    return "timeout";
  }
  if (
    name === "TypeError" ||
    /network|fetch|econnrefused|enotfound|etimedout|socket|failed to connect/i.test(message)
  ) {
    return "network";
  }
  return "other_error";
}

async function runWithTimeout<T>(
  outerSignal: AbortSignal,
  timeoutMs: number,
  task: (signal: AbortSignal) => Promise<T>
): Promise<{ ok: true; value: T } | { ok: false; outcome: SingleSearchOutcome; error: unknown }> {
  if (outerSignal.aborted) {
    return { ok: false, outcome: "aborted", error: new Error("ABORTED") };
  }

  const childController = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let rejectRace: ((err: unknown) => void) | null = null;

  const onOuterAbort = () => {
    childController.abort();
    rejectRace?.(new Error("ABORTED"));
  };

  outerSignal.addEventListener("abort", onOuterAbort, { once: true });

  const racePromise = new Promise<never>((_, reject) => {
    rejectRace = reject;
    timer = setTimeout(() => {
      timedOut = true;
      childController.abort();
      reject(createTimeoutAbortError());
    }, timeoutMs);
  });

  try {
    const value = await Promise.race([task(childController.signal), racePromise]);
    return { ok: true, value };
  } catch (error) {
    const outcome = classifyFetchError(error, timedOut, outerSignal.aborted);
    return { ok: false, outcome, error };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    outerSignal.removeEventListener("abort", onOuterAbort);
  }
}

async function delayWithSignal(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return false;
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  const workerCount = Math.max(1, Math.min(limit, items.length));
  let nextIndex = 0;

  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      await worker(items[idx], idx);
    }
  });

  await Promise.all(workers);
}

function matchesNormalizedTitle(candidateTitle: unknown, targetQuery: string): boolean {
  if (typeof candidateTitle !== "string") return false;
  const normalizedTarget = normalizeTitleForMatch(targetQuery);
  if (!normalizedTarget) return false;
  return normalizeTitleForMatch(candidateTitle) === normalizedTarget;
}

function matchesAnyNormalizedTitle(candidateTitle: unknown, targetQueries: string[]): boolean {
  if (typeof candidateTitle !== "string") return false;
  const normalizedCandidate = normalizeTitleForMatch(candidateTitle);
  if (!normalizedCandidate) return false;
  return targetQueries.some((target) => {
    const normalizedTarget = normalizeTitleForMatch(target);
    return Boolean(normalizedTarget) && normalizedCandidate === normalizedTarget;
  });
}

function mergeSourceSearchStats(a: SourceSearchStats, b: SourceSearchStats): SourceSearchStats {
  return {
    total: a.total + b.total,
    succeededWithResults: a.succeededWithResults + b.succeededWithResults,
    succeededEmpty: a.succeededEmpty + b.succeededEmpty,
    timedOut: a.timedOut + b.timedOut,
    networkErrors: a.networkErrors + b.networkErrors,
    unauthorizedErrors: a.unauthorizedErrors + b.unauthorizedErrors,
    otherErrors: a.otherErrors + b.otherErrors,
  };
}

function hasUsableEpisodeSource(results: SearchResultWithResolution[]): boolean {
  return results.some((r) => Array.isArray(r.episodes) && r.episodes.length > 0);
}

function pickDefaultDetail(
  results: SearchResultWithResolution[]
): SearchResultWithResolution | null {
  if (results.length === 0) return null;
  const firstWithEpisodes = results.find((r) => r.episodes && r.episodes.length > 0);
  return firstWithEpisodes ?? results[0];
}

export interface FailedSourceInfo {
  source: string;
  failedAt: number;
  reason: string;
}

export type SourceFailureStatus = "active" | "stale" | null;

/**
 * Parse numeric vertical resolution height (in pixels) for sorting.
 * Recognizes explicit WxH ("3840x2160"), numeric heights ("2160p", "1440p", "1080p",
 * "720p", "608p", "540p", "480p", "360p"), and standard shorthands (4K/UHD, 2K/QHD, FHD, HD, SD).
 */
export function parseResolutionHeight(resolution?: string | null): number {
  if (!resolution || typeof resolution !== "string") return 0;
  const trimmed = resolution.trim();
  if (!trimmed) return 0;

  const dimMatch = trimmed.match(/\b\d{3,4}\s*[xX×]\s*(\d{3,4})\b/);
  if (dimMatch) {
    const h = parseInt(dimMatch[1], 10);
    return Number.isFinite(h) && h > 0 ? h : 0;
  }

  const numericMatch = trimmed.match(/\b(\d{3,4})\s*[pPiI]?\b/);
  if (numericMatch) {
    const h = parseInt(numericMatch[1], 10);
    return Number.isFinite(h) && h > 0 ? h : 0;
  }

  const upper = trimmed.toUpperCase();
  if (/\b(4K|UHD)\b/.test(upper)) return 2160;
  if (/\b(2K|QHD)\b/.test(upper)) return 1440;
  if (/\bFHD\b/.test(upper)) return 1080;
  if (/\bHD\b/.test(upper)) return 720;
  if (/\bSD\b/.test(upper)) return 480;
  return 0;
}

/**
 * Classify a source's failure state:
 * - "active": failed within FAILED_SOURCE_ACTIVE_TTL_MS (10 min) -> show "失效", skip in auto-switch
 * - "stale": failed >= 10 min ago -> show "曾失敗", eligible for auto-switch after fresh sources
 * - null: no failure recorded
 */
export function getSourceFailureStatus(
  source: string,
  failedSources: Set<string>,
  failedSourceDetails: Record<string, FailedSourceInfo>,
  now = Date.now()
): SourceFailureStatus {
  if (!failedSources.has(source)) {
    return null;
  }
  const info = failedSourceDetails[source];
  if (info && Number.isFinite(info.failedAt)) {
    return now - info.failedAt < FAILED_SOURCE_ACTIVE_TTL_MS ? "active" : "stale";
  }
  return "active";
}

export type SearchResultWithResolution = SearchResult & { resolution?: string | null };

interface DetailState {
  q: string | null;
  searchResults: SearchResultWithResolution[];
  sources: { source: string; source_name: string; resolution: string | null | undefined }[];
  detail: SearchResultWithResolution | null;
  isDetailUserSelected: boolean;
  loading: boolean;
  error: string | null;
  errorReason: SourceSearchFailureReason | null;
  searchStats: SourceSearchStats | null;
  expandedQuery: string | null;
  allSourcesLoaded: boolean;
  controller: AbortController | null;
  isFavorited: boolean;
  failedSources: Set<string>; // 记录失败的source列表（向后兼容）
  failedSourceDetails: Record<string, FailedSourceInfo>; // 记录失败时间与原因

  init: (q: string, preferredSource?: string, id?: string) => Promise<void>;
  setDetail: (detail: SearchResultWithResolution, options?: { userSelected?: boolean }) => Promise<void>;
  abort: () => void;
  toggleFavorite: () => Promise<void>;
  markSourceAsFailed: (source: string, reason: string, now?: number) => void;
  clearFailedSource: (source: string) => void;
  getNextAvailableSource: (
    currentSource: string,
    episodeIndex: number,
    now?: number
  ) => SearchResultWithResolution | null;
}

const useDetailStore = create<DetailState>((set, get) => ({
  q: null,
  searchResults: [],
  sources: [],
  detail: null,
  isDetailUserSelected: false,
  loading: true,
  error: null,
  errorReason: null,
  searchStats: null,
  expandedQuery: null,
  allSourcesLoaded: false,
  controller: null,
  isFavorited: false,
  failedSources: new Set(),
  failedSourceDetails: {},

  init: async (q, preferredSource, id) => {
    const perfStart = performance.now();
    logger.info(`[PERF] DetailStore.init START - q: ${q}, preferredSource: ${preferredSource}, id: ${id}`);
    
    const { controller: oldController } = get();
    if (oldController) {
      oldController.abort();
    }
    const newController = new AbortController();
    const signal = newController.signal;

    set({
      q,
      loading: true,
      searchResults: [],
      detail: null,
      isDetailUserSelected: false,
      error: null,
      errorReason: null,
      searchStats: null,
      expandedQuery: null,
      allSourcesLoaded: false,
      controller: newController,
      failedSources: new Set(),
      failedSourceDetails: {},
    });

    const { videoSource } = useSettingsStore.getState();
    loadSourceHealth().catch(() => {});

    const sortResults = (list: SearchResultWithResolution[]) => {
      const settings = useSettingsStore.getState();
      const adFilterEnabled = Boolean(settings.adFilterEnabled);
      const healthEnabled = settings.sourceHealthSortingEnabled !== false;
      return healthEnabled
        ? sortBySourceHealth(list, getCachedSourceHealthMap(), {
            enabled: true,
            adFilterEnabled,
          })
        : stablePrioritizeAdFilterSources(list, adFilterEnabled);
    };

    const probeResolutionsInBackground = (results: SearchResult[]) => {
      const resolutionTargets = results.filter(
        (r) => r.episodes && r.episodes.length > 0
      );
      if (resolutionTargets.length === 0) return;

      const resolutionStart = performance.now();
      logger.info(`[PERF] Resolution detection START (background) - ${resolutionTargets.length} sources`);

      void Promise.all(
        resolutionTargets.map(async (searchResult) => {
          let resolution: string | null | undefined;
          const m3u8Start = performance.now();
          try {
            resolution = await getResolutionFromM3U8(searchResult.episodes[0], signal);
          } catch (e) {
            if ((e as Error).name !== "AbortError") {
              logger.info(`Failed to get resolution for ${searchResult.source_name}`, e);
            }
            return;
          }
          const m3u8End = performance.now();
          logger.info(
            `[PERF] M3U8 resolution for ${searchResult.source_name}: ${(m3u8End - m3u8Start).toFixed(2)}ms (${resolution || "failed"})`
          );

          if (signal.aborted || !resolution) return;

          set((state) => {
            let changed = false;
            const nextSearchResults = state.searchResults.map((r) => {
              if (r.source === searchResult.source && r.resolution !== resolution) {
                changed = true;
                return { ...r, resolution };
              }
              return r;
            });
            if (!changed) return state;
            const nextDetail =
              state.detail && state.detail.source === searchResult.source
                ? { ...state.detail, resolution }
                : state.detail;
            return {
              searchResults: nextSearchResults,
              sources: nextSearchResults.map((r) => ({
                source: r.source,
                source_name: r.source_name,
                resolution: r.resolution,
              })),
              detail: nextDetail,
            };
          });
        })
      ).finally(() => {
        const resolutionEnd = performance.now();
        logger.info(
          `[PERF] Resolution detection COMPLETE - took ${(resolutionEnd - resolutionStart).toFixed(2)}ms`
        );
      });
    };

    const processAndSetResults = async (results: SearchResult[], merge = false) => {
      if (signal.aborted || results.length === 0) return;

      await loadSourceHealth().catch(() => {});
      if (signal.aborted) return;

      set((state) => {
        const incomingBySource = new Map<string, SearchResultWithResolution>();
        for (const item of results) {
          if (!item || !item.source) continue;
          const existing = incomingBySource.get(item.source);
          if (
            !existing ||
            ((!existing.episodes || existing.episodes.length === 0) &&
              item.episodes &&
              item.episodes.length > 0)
          ) {
            incomingBySource.set(item.source, { ...item, resolution: undefined });
          }
        }

        let combinedResults: SearchResultWithResolution[];
        if (merge) {
          const existingMap = new Map<string, SearchResultWithResolution>();
          for (const r of state.searchResults) {
            existingMap.set(r.source, r);
          }
          combinedResults = state.searchResults.map((existing) => {
            const incoming = incomingBySource.get(existing.source);
            if (
              incoming &&
              (!existing.episodes || existing.episodes.length === 0) &&
              incoming.episodes &&
              incoming.episodes.length > 0
            ) {
              return { ...incoming, resolution: existing.resolution };
            }
            return existing;
          });
          for (const [src, incoming] of incomingBySource.entries()) {
            if (!existingMap.has(src)) {
              combinedResults.push(incoming);
            }
          }
        } else {
          combinedResults = Array.from(incomingBySource.values());
        }

        const finalResults = sortResults(combinedResults);

        const nextDetail =
          state.isDetailUserSelected && state.detail
            ? finalResults.find((r) => r.source === state.detail?.source) ?? state.detail
            : pickDefaultDetail(finalResults);

        return {
          searchResults: finalResults,
          sources: finalResults.map((r) => ({
            source: r.source,
            source_name: r.source_name,
            resolution: r.resolution,
          })),
          detail: nextDetail,
          ...(finalResults.length > 0 ? { error: null, errorReason: null } : {}),
        };
      });

      probeResolutionsInBackground(results);
    };

    const searchOneResourceWithRetry = async (
      resource: ApiSite,
      queryText: string,
      timeoutMs: number = SOURCE_SEARCH_TIMEOUT_MS
    ): Promise<{ outcome: SingleSearchOutcome; results: SearchResult[] }> => {
      const searchStart = performance.now();
      let result = await runWithTimeout(signal, timeoutMs, (childSignal) =>
        api.searchVideo(queryText, resource.key, childSignal)
      );

      // Retry once on transient network errors (never on abort, timeout, or 401)
      if (!result.ok && result.outcome === "network" && !signal.aborted) {
        logger.warn(`[RETRY] Source "${resource.name}" hit network error, retrying once...`);
        const shouldContinue = await delayWithSignal(SOURCE_SEARCH_RETRY_DELAY_MS, signal);
        if (!shouldContinue) {
          return { outcome: "aborted", results: [] };
        }
        result = await runWithTimeout(signal, timeoutMs, (childSignal) =>
          api.searchVideo(queryText, resource.key, childSignal)
        );
      }

      const searchEnd = performance.now();
      if (result.ok) {
        const list = Array.isArray(result.value?.results) ? result.value.results : [];
        logger.info(
          `[PERF] API searchVideo (${resource.name}, "${queryText}") took ${(searchEnd - searchStart).toFixed(2)}ms, results: ${list.length}`
        );
        return {
          outcome: list.length > 0 ? "ok_with_results" : "ok_empty",
          results: list,
        };
      }

      if (result.outcome !== "aborted") {
        logger.error(
          `[ERROR] Failed to fetch from ${resource.name} (${result.outcome}) in ${(searchEnd - searchStart).toFixed(2)}ms:`,
          result.error
        );
      }
      return { outcome: result.outcome, results: [] };
    };

    const runStandardResourceSearch = async (
      queryText: string = q,
      options: {
        skipSourceKey?: string;
        preloadedResources?: ApiSite[];
        perSourceTimeoutMs?: number;
      } = {}
    ): Promise<{
      stats: SourceSearchStats;
      totalResults: number;
      resourcesError: SingleSearchOutcome | null;
      enabledResources: ApiSite[];
    }> => {
      const { skipSourceKey, preloadedResources, perSourceTimeoutMs = SOURCE_SEARCH_TIMEOUT_MS } =
        options;
      const stats = createEmptySourceSearchStats();
      let enabledResources: ApiSite[];

      if (preloadedResources) {
        enabledResources = preloadedResources.filter(
          (r) => !skipSourceKey || r.key !== skipSourceKey
        );
      } else {
        const resourcesStart = performance.now();
        logger.info(`[PERF] API getResources START - query: "${queryText}"`);

        const resourcesRes = await runWithTimeout(
          signal,
          perSourceTimeoutMs,
          (childSignal) => api.getResources(childSignal)
        );
        if (!resourcesRes.ok) {
          if (resourcesRes.outcome === "aborted") {
            return { stats, totalResults: 0, resourcesError: "aborted", enabledResources: [] };
          }
          logger.error(
            `[ERROR] Failed to get resources (${resourcesRes.outcome}):`,
            resourcesRes.error
          );
          return {
            stats,
            totalResults: 0,
            resourcesError: resourcesRes.outcome,
            enabledResources: [],
          };
        }

        const allResources = Array.isArray(resourcesRes.value) ? resourcesRes.value : [];
        const resourcesEnd = performance.now();
        logger.info(
          `[PERF] API getResources END - took ${(resourcesEnd - resourcesStart).toFixed(2)}ms, resources: ${allResources.length}`
        );

        enabledResources = (
          videoSource.enabledAll
            ? allResources
            : allResources.filter((r) => videoSource.sources[r.key])
        ).filter((r) => !skipSourceKey || r.key !== skipSourceKey);
      }

      logger.info(`[PERF] Enabled resources: ${enabledResources.length} (query: "${queryText}")`);
      if (enabledResources.length === 0) {
        return { stats, totalResults: 0, resourcesError: null, enabledResources };
      }

      let firstResultFound = get().searchResults.length > 0;
      let totalResults = 0;

      await runWithConcurrency(enabledResources, SOURCE_SEARCH_CONCURRENCY, async (resource) => {
        if (signal.aborted) return;
        const { outcome, results } = await searchOneResourceWithRetry(
          resource,
          queryText,
          perSourceTimeoutMs
        );
        if (signal.aborted || outcome === "aborted") return;

        recordOutcome(stats, outcome);
        if (outcome === "ok_with_results" && results.length > 0) {
          totalResults += results.length;
          logger.info(
            `[SUCCESS] Source "${resource.name}" found ${results.length} results for "${queryText}"`
          );
          await processAndSetResults(results, true);
          if (!firstResultFound && !signal.aborted) {
            set({ loading: false });
            firstResultFound = true;
            logger.info(
              `[SUCCESS] First result found from "${resource.name}", stopping loading indicator`
            );
          }
        } else if (outcome === "ok_empty") {
          logger.warn(`[WARN] Source "${resource.name}" returned 0 results for "${queryText}"`);
        }
      });

      return { stats, totalResults, resourcesError: null, enabledResources };
    };

    const runSearchVideosWithTimeout = async (
      queryText: string = q,
      timeoutMs: number = SOURCE_SEARCH_ALL_TIMEOUT_MS
    ) =>
      runWithTimeout(signal, timeoutMs, (childSignal) =>
        api.searchVideos(queryText, childSignal)
      );

    const runExpandedVariantSearch = async (
      initialStats: SourceSearchStats,
      preloadedResources?: ApiSite[]
    ): Promise<{
      found: boolean;
      unauthorized: boolean;
      matchedVariant: string | null;
      stats: SourceSearchStats;
    }> => {
      const fallbackVariants = generateSearchVariants(q, {
        maxVariants: EXPANDED_SEARCH_MAX_VARIANTS,
      }).slice(1);
      if (fallbackVariants.length === 0) {
        return { found: false, unauthorized: false, matchedVariant: null, stats: initialStats };
      }

      const deadline = Date.now() + EXPANDED_SEARCH_TIMEOUT_MS;
      let combinedStats = { ...initialStats };
      let cachedResources = preloadedResources;
      let firstMatchedVariant: string | null = null;

      logger.info(
        `[EXPAND] Starting variant search for "${q}" with ${fallbackVariants.length} variants: ${JSON.stringify(fallbackVariants)}`
      );

      for (const variant of fallbackVariants) {
        if (signal.aborted || Date.now() >= deadline) {
          logger.warn(`[EXPAND] Stopped variant search (aborted=${signal.aborted})`);
          break;
        }

        const aggRemainingMs = deadline - Date.now();
        if (aggRemainingMs <= 0) break;

        const aggRes = await runSearchVideosWithTimeout(
          variant,
          Math.min(SOURCE_SEARCH_ALL_TIMEOUT_MS, aggRemainingMs)
        );
        if (signal.aborted || (!aggRes.ok && aggRes.outcome === "aborted")) {
          return { found: false, unauthorized: false, matchedVariant: null, stats: combinedStats };
        }
        if (!aggRes.ok && aggRes.outcome === "unauthorized") {
          recordOutcome(combinedStats, "unauthorized");
          return { found: false, unauthorized: true, matchedVariant: null, stats: combinedStats };
        }

        if (aggRes.ok) {
          const safeResults = Array.isArray(aggRes.value?.results) ? aggRes.value.results : [];
          const matched = safeResults.filter((item) =>
            matchesAnyNormalizedTitle(item?.title, [variant, q])
          );
          if (matched.length > 0) {
            recordOutcome(combinedStats, "ok_with_results");
            logger.info(
              `[EXPAND] Variant "${variant}" matched ${matched.length} aggregate results`
            );
            await processAndSetResults(matched, true);
            if (!firstMatchedVariant) {
              firstMatchedVariant = variant;
            }
            if (!signal.aborted && hasUsableEpisodeSource(get().searchResults)) {
              set({ loading: false, expandedQuery: variant, error: null, errorReason: null });
              return {
                found: true,
                unauthorized: false,
                matchedVariant: variant,
                stats: combinedStats,
              };
            }
          } else {
            recordOutcome(combinedStats, "ok_empty");
          }
        } else {
          recordOutcome(combinedStats, aggRes.outcome);
        }

        if (signal.aborted || Date.now() >= deadline) break;

        // Per-source fallback for this variant (reuses preloaded resource list when available)
        if (cachedResources && cachedResources.length === 0) {
          continue;
        }
        const perSourceRemainingMs = deadline - Date.now();
        if (perSourceRemainingMs <= 0) break;

        const std = await runStandardResourceSearch(variant, {
          preloadedResources: cachedResources,
          perSourceTimeoutMs: Math.min(SOURCE_SEARCH_TIMEOUT_MS, perSourceRemainingMs),
        });
        if (!cachedResources && std.resourcesError === null) {
          cachedResources = std.enabledResources;
        }
        if (signal.aborted || std.resourcesError === "aborted") {
          return { found: false, unauthorized: false, matchedVariant: null, stats: combinedStats };
        }
        combinedStats = mergeSourceSearchStats(combinedStats, std.stats);

        if (
          std.resourcesError === "unauthorized" ||
          (std.stats.unauthorizedErrors > 0 && get().searchResults.length === 0)
        ) {
          return { found: false, unauthorized: true, matchedVariant: null, stats: combinedStats };
        }

        if (std.totalResults > 0) {
          if (!firstMatchedVariant) {
            firstMatchedVariant = variant;
          }
          if (!signal.aborted && hasUsableEpisodeSource(get().searchResults)) {
            set({ loading: false, expandedQuery: variant, error: null, errorReason: null });
            return {
              found: true,
              unauthorized: false,
              matchedVariant: variant,
              stats: combinedStats,
            };
          }
        }
      }

      if (!signal.aborted && get().searchResults.length > 0) {
        set({
          loading: false,
          expandedQuery: firstMatchedVariant,
          error: null,
          errorReason: null,
        });
        return {
          found: true,
          unauthorized: false,
          matchedVariant: firstMatchedVariant,
          stats: combinedStats,
        };
      }

      return { found: false, unauthorized: false, matchedVariant: null, stats: combinedStats };
    };

    let backgroundMergeRunning = false;

    try {
      // Optimization for favorite / card navigation
      if (preferredSource && id) {
        const searchPreferredStart = performance.now();
        logger.info(`[PERF] API searchVideo (preferred) START - source: ${preferredSource}, query: "${q}"`);

        const preferredRes = await runWithTimeout(signal, SOURCE_SEARCH_TIMEOUT_MS, (childSignal) =>
          api.searchVideo(q, preferredSource, childSignal)
        );
        const preferredResult =
          preferredRes.ok && Array.isArray(preferredRes.value?.results)
            ? preferredRes.value.results
            : [];
        const preferredOutcome: SingleSearchOutcome = preferredRes.ok
          ? preferredResult.length > 0
            ? "ok_with_results"
            : "ok_empty"
          : preferredRes.outcome;

        const searchPreferredEnd = performance.now();
        logger.info(
          `[PERF] API searchVideo (preferred) END - took ${(searchPreferredEnd - searchPreferredStart).toFixed(2)}ms, results: ${preferredResult.length}, outcome: ${preferredOutcome}`
        );

        if (signal.aborted) return;

        if (preferredResult.length > 0) {
          logger.info(`[SUCCESS] Preferred source "${preferredSource}" found ${preferredResult.length} results for "${q}"`);
          await processAndSetResults(preferredResult, false);
          set({ loading: false });

          // Background merge of remaining sources: never blocks initial playback or overwrites manual selection
          backgroundMergeRunning = true;
          void (async () => {
            const searchAllStart = performance.now();
            logger.info(`[PERF] API searchVideos (background) START`);
            try {
              const bgRes = await runSearchVideosWithTimeout();
              if (signal.aborted) return;
              if (bgRes.ok) {
                const safeAllResults = Array.isArray(bgRes.value?.results)
                  ? bgRes.value.results
                  : [];
                const matched = safeAllResults.filter((item) =>
                  matchesNormalizedTitle(item?.title, q)
                );
                const searchAllEnd = performance.now();
                logger.info(
                  `[PERF] API searchVideos (background) END - took ${(searchAllEnd - searchAllStart).toFixed(2)}ms, total: ${safeAllResults.length}, matched: ${matched.length}`
                );
                if (matched.length > 0) {
                  await processAndSetResults(matched, true);
                }
              } else if (bgRes.outcome !== "aborted") {
                logger.warn(
                  `[WARN] Background search failed (${bgRes.outcome}), keeping preferred source:`,
                  bgRes.error
                );
              }
            } catch (backgroundError) {
              logger.warn(`[WARN] Background search threw, keeping preferred source:`, backgroundError);
            } finally {
              if (!signal.aborted) {
                set({ allSourcesLoaded: true });
              }
            }
          })();
        } else {
          // Fallback: preferred source failed or returned empty
          const stats = createEmptySourceSearchStats();
          recordOutcome(stats, preferredOutcome);

          logger.warn(
            `[FALLBACK] Preferred source "${preferredSource}" returned ${preferredOutcome}, trying aggregate search`
          );

          const fallbackStart = performance.now();
          const fallbackRes = await runSearchVideosWithTimeout();
          if (signal.aborted) return;

          let fallbackFiltered: SearchResult[] = [];
          let fallbackOutcome: SingleSearchOutcome = "other_error";
          if (fallbackRes.ok) {
            const safeAllResults = Array.isArray(fallbackRes.value?.results)
              ? fallbackRes.value.results
              : [];
            fallbackFiltered = safeAllResults.filter((item) =>
              matchesNormalizedTitle(item?.title, q)
            );
            fallbackOutcome = fallbackFiltered.length > 0 ? "ok_with_results" : "ok_empty";
            logger.info(
              `[PERF] FALLBACK search END - took ${(performance.now() - fallbackStart).toFixed(2)}ms, total: ${safeAllResults.length}, matched: ${fallbackFiltered.length}`
            );
          } else {
            fallbackOutcome = fallbackRes.outcome;
            logger.error(`[ERROR] FALLBACK search FAILED (${fallbackOutcome}):`, fallbackRes.error);
          }

          if (fallbackFiltered.length > 0) {
            await processAndSetResults(fallbackFiltered, false);
            set({ loading: false });
          } else if (fallbackOutcome === "unauthorized" || preferredOutcome === "unauthorized") {
            recordOutcome(stats, fallbackOutcome);
            const reason: SourceSearchFailureReason = "unauthorized";
            set({
              error: formatSourceSearchErrorMessage(q, reason, stats),
              errorReason: reason,
              searchStats: stats,
              loading: false,
            });
          } else {
            // Second-tier fallback: query individual resources with bounded concurrency & timeout
            const skipKey = preferredOutcome === "ok_empty" ? preferredSource : undefined;
            const std = await runStandardResourceSearch(q, { skipSourceKey: skipKey });
            if (signal.aborted) return;

            if (std.totalResults === 0 && get().searchResults.length === 0) {
              recordOutcome(stats, fallbackOutcome);
              const combinedStats: SourceSearchStats =
                std.stats.total > 0 ? mergeSourceSearchStats(stats, std.stats) : stats;
              const reason =
                std.resourcesError && std.resourcesError !== "aborted" && std.stats.total === 0
                  ? std.resourcesError === "unauthorized"
                    ? "unauthorized"
                    : std.resourcesError === "timeout"
                    ? "timeout"
                    : std.resourcesError === "network"
                    ? "network"
                    : classifySourceSearchError(combinedStats)
                  : classifySourceSearchError(combinedStats);

              if (reason === "no_results") {
                const expanded = await runExpandedVariantSearch(
                  combinedStats,
                  std.resourcesError === null ? std.enabledResources : undefined
                );
                if (signal.aborted) return;
                if (expanded.found) {
                  set({ searchStats: expanded.stats });
                } else {
                  const finalReason: SourceSearchFailureReason = expanded.unauthorized
                    ? "unauthorized"
                    : "no_results";
                  set({
                    error: formatSourceSearchErrorMessage(q, finalReason, expanded.stats),
                    errorReason: finalReason,
                    searchStats: expanded.stats,
                    loading: false,
                  });
                }
              } else {
                set({
                  error: formatSourceSearchErrorMessage(q, reason, combinedStats),
                  errorReason: reason,
                  searchStats: combinedStats,
                  loading: false,
                });
              }
            }
          }
        }
      } else {
        // Standard navigation: fetch resources, then search with bounded concurrency & per-source timeout
        const { stats, totalResults, resourcesError, enabledResources } =
          await runStandardResourceSearch(q);
        if (signal.aborted) return;

        if (resourcesError) {
          if (resourcesError === "aborted") return;
          const reason: SourceSearchFailureReason =
            resourcesError === "unauthorized"
              ? "unauthorized"
              : resourcesError === "timeout"
              ? "timeout"
              : resourcesError === "network"
              ? "network"
              : "unknown";
          set({
            error: formatSourceSearchErrorMessage(q, reason, stats),
            errorReason: reason,
            searchStats: stats,
            loading: false,
          });
          return;
        }

        if (stats.total === 0 && totalResults === 0) {
          logger.error(`[ERROR] No enabled resources available for search`);
          const reason: SourceSearchFailureReason = "no_enabled_sources";
          set({
            error: formatSourceSearchErrorMessage(q, reason, stats),
            errorReason: reason,
            searchStats: stats,
            loading: false,
          });
          return;
        }

        if (totalResults === 0 && get().searchResults.length === 0) {
          const reason = classifySourceSearchError(stats);
          if (reason === "no_results") {
            const expanded = await runExpandedVariantSearch(stats, enabledResources);
            if (signal.aborted) return;
            if (expanded.found) {
              logger.info(
                `[SUCCESS] Expanded search found sources for "${q}" via "${expanded.matchedVariant}"`
              );
              set({ searchStats: expanded.stats });
            } else {
              const finalReason: SourceSearchFailureReason = expanded.unauthorized
                ? "unauthorized"
                : "no_results";
              logger.error(
                `[ERROR] All sources and variants returned 0 results for "${q}" (reason: ${finalReason})`,
                expanded.stats
              );
              set({
                error: formatSourceSearchErrorMessage(q, finalReason, expanded.stats),
                errorReason: finalReason,
                searchStats: expanded.stats,
                loading: false,
              });
            }
          } else {
            logger.error(
              `[ERROR] All sources returned 0 results for "${q}" (reason: ${reason})`,
              stats
            );
            set({
              error: formatSourceSearchErrorMessage(q, reason, stats),
              errorReason: reason,
              searchStats: stats,
              loading: false,
            });
          }
        } else {
          logger.info(
            `[SUCCESS] Standard search completed, total results: ${totalResults}, stats: ${JSON.stringify(stats)}`
          );
          set({ searchStats: stats });
        }
      }

      const favoriteCheckStart = performance.now();
      const finalState = get();

      if (finalState.searchResults.length === 0 && !finalState.error) {
        logger.error(`[ERROR] All search attempts completed but no results found for "${q}"`);
        const reason: SourceSearchFailureReason = "no_results";
        set({
          error: formatSourceSearchErrorMessage(q, reason, finalState.searchStats),
          errorReason: reason,
        });
      } else if (finalState.searchResults.length > 0) {
        logger.info(`[SUCCESS] DetailStore.init completed successfully with ${finalState.searchResults.length} sources`);
      }

      if (finalState.detail) {
        const { source, id } = finalState.detail;
        logger.info(`[INFO] Checking favorite status for source: ${source}, id: ${id}`);
        try {
          const isFavorited = await FavoriteManager.isFavorited(source, id.toString());
          if (!signal.aborted) {
            set({ isFavorited });
          }
          logger.info(`[INFO] Favorite status: ${isFavorited}`);
        } catch (favoriteError) {
          logger.warn(`[WARN] Failed to check favorite status:`, favoriteError);
        }
      } else {
        logger.warn(`[WARN] No detail found after all search attempts for "${q}"`);
      }

      const favoriteCheckEnd = performance.now();
      logger.info(`[PERF] Favorite check took ${(favoriteCheckEnd - favoriteCheckStart).toFixed(2)}ms`);
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        logger.error(`[ERROR] DetailStore.init caught unexpected error:`, e);
        const reason = classifyFetchError(e, false, false);
        const mappedReason: SourceSearchFailureReason =
          reason === "timeout"
            ? "timeout"
            : reason === "network"
            ? "network"
            : reason === "unauthorized"
            ? "unauthorized"
            : "unknown";
        set({
          error: formatSourceSearchErrorMessage(q, mappedReason),
          errorReason: mappedReason,
        });
      } else {
        logger.info(`[INFO] DetailStore.init aborted by user`);
      }
    } finally {
      if (!signal.aborted && !backgroundMergeRunning) {
        set({ loading: false, allSourcesLoaded: true });
        logger.info(`[INFO] DetailStore.init cleanup completed`);
      } else if (!signal.aborted && backgroundMergeRunning) {
        set({ loading: false });
      }

      const perfEnd = performance.now();
      logger.info(`[PERF] DetailStore.init COMPLETE - total time: ${(perfEnd - perfStart).toFixed(2)}ms`);
    }
  },

  setDetail: async (detail, options) => {
    const userSelected = options?.userSelected ?? true;
    set({ detail, isFavorited: false, isDetailUserSelected: userSelected });
    const { source, id } = detail;
    const idStr = id != null ? id.toString() : "";
    try {
      const isFavorited = await FavoriteManager.isFavorited(source, idStr);
      const current = get().detail;
      if (current && current.source === source && (current.id != null ? current.id.toString() : "") === idStr) {
        set({ isFavorited: Boolean(isFavorited) });
      }
    } catch (error) {
      logger.warn(`[WARN] setDetail failed to check favorite status, degrading to false:`, error);
      const current = get().detail;
      if (current && current.source === source && (current.id != null ? current.id.toString() : "") === idStr) {
        set({ isFavorited: false });
      }
    }
  },

  abort: () => {
    get().controller?.abort();
  },

  toggleFavorite: async () => {
    const { detail } = get();
    if (!detail) return;

    const { source, id, title, poster, source_name, episodes, year } = detail;
    const favoriteItem = {
      cover: poster,
      title,
      poster,
      source_name,
      total_episodes: Array.isArray(episodes) ? episodes.length : 0,
      search_title: get().q || title,
      year: year || "",
    };

    const newIsFavorited = await FavoriteManager.toggle(source, id.toString(), favoriteItem);
    set({ isFavorited: newIsFavorited });
  },

  markSourceAsFailed: (source: string, reason: string, now = Date.now()) => {
    const { failedSources, failedSourceDetails } = get();
    const newFailedSources = new Set(failedSources);
    newFailedSources.add(source);
    const newFailedSourceDetails: Record<string, FailedSourceInfo> = {
      ...failedSourceDetails,
      [source]: {
        source,
        failedAt: now,
        reason,
      },
    };
    
    logger.warn(`[SOURCE_FAILED] Marking source "${source}" as failed due to: ${reason}`);
    logger.info(`[SOURCE_FAILED] Total failed sources: ${newFailedSources.size}`);
    
    set({ failedSources: newFailedSources, failedSourceDetails: newFailedSourceDetails });
  },

  clearFailedSource: (source: string) => {
    if (!source) return;
    const { failedSources, failedSourceDetails } = get();
    if (!failedSources.has(source) && !(source in failedSourceDetails)) {
      return;
    }
    const newFailedSources = new Set(failedSources);
    newFailedSources.delete(source);
    const newFailedSourceDetails = { ...failedSourceDetails };
    delete newFailedSourceDetails[source];
    logger.info(`[SOURCE_RECOVERED] Clearing failed mark for source "${source}"`);
    set({ failedSources: newFailedSources, failedSourceDetails: newFailedSourceDetails });
  },

  getNextAvailableSource: (currentSource: string, episodeIndex: number, now = Date.now()) => {
    const { searchResults, failedSources, failedSourceDetails } = get();
    
    logger.info(`[SOURCE_SELECTION] Looking for alternative to "${currentSource}" for episode ${episodeIndex + 1}`);
    logger.info(`[SOURCE_SELECTION] Failed sources: [${Array.from(failedSources).join(', ')}]`);
    
    // 过滤掉当前source和仍在有效期（10分钟）内失败的sources；超过10分钟的"曾失败"源可被重新考虑（排在未失败源之后）
    const availableSources = searchResults.filter((result) => {
      if (result.source === currentSource) return false;
      if (!result.episodes || result.episodes.length <= episodeIndex) return false;
      const status = getSourceFailureStatus(result.source, failedSources, failedSourceDetails, now);
      return status !== "active";
    });
    
    logger.info(`[SOURCE_SELECTION] Available sources: ${availableSources.length}`);
    availableSources.forEach(source => {
      logger.info(`[SOURCE_SELECTION] - ${source.source} (${source.source_name}): ${source.episodes?.length || 0} episodes`);
    });
    
    if (availableSources.length === 0) {
      logger.error(`[SOURCE_SELECTION] No available sources for episode ${episodeIndex + 1}`);
      return null;
    }
    
    // 排序鍵：未失敗優先於曾失敗 > 可去廣告層級（廣告過濾開啟時）> 健康分桶（健康排序開啟時）> 解析度數值高度 > 原序
    const settings = useSettingsStore.getState();
    const adFilterEnabled = Boolean(settings.adFilterEnabled);
    const healthEnabled = settings.sourceHealthSortingEnabled !== false;
    const healthMap = healthEnabled ? getCachedSourceHealthMap() : {};

    const sortedSources = availableSources
      .map((item, idx) => ({
        item,
        idx,
        staleFailed:
          getSourceFailureStatus(item.source, failedSources, failedSourceDetails, now) === "stale",
      }))
      .sort((a, b) => {
        if (a.staleFailed !== b.staleFailed) {
          return a.staleFailed ? 1 : -1;
        }
        if (adFilterEnabled) {
          const aFriendly = isAdFilterFriendlySource(a.item.source_name);
          const bFriendly = isAdFilterFriendlySource(b.item.source_name);
          if (aFriendly !== bFriendly) {
            return aFriendly ? -1 : 1;
          }
        }
        if (healthEnabled) {
          const healthDiff =
            getHealthBucket(healthMap[b.item.source], now) -
            getHealthBucket(healthMap[a.item.source], now);
          if (healthDiff !== 0) {
            return healthDiff;
          }
        }
        const resDiff =
          parseResolutionHeight(b.item.resolution) -
          parseResolutionHeight(a.item.resolution);
        if (resDiff !== 0) {
          return resDiff;
        }
        return a.idx - b.idx;
      })
      .map((entry) => entry.item);
    
    const selectedSource = sortedSources[0];
    logger.info(`[SOURCE_SELECTION] Selected fallback source: ${selectedSource.source} (${selectedSource.source_name}) with resolution: ${selectedSource.resolution || 'unknown'}`);
    
    return selectedSource;
  },
}));

export const sourcesSelector = (state: DetailState) => state.sources;
export default useDetailStore;
export const episodesSelectorBySource = (source: string) => (state: DetailState) =>
  state.searchResults.find((r) => r.source === source)?.episodes || [];
