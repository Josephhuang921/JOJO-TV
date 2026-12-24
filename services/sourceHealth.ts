import AsyncStorage from "@react-native-async-storage/async-storage";
import { isAdFilterFriendlySource } from "@/utils/sourceAdFilter";

export const SOURCE_HEALTH_STORAGE_KEY = "sourceHealth:v1";
export const MAX_SOURCE_HEALTH_ENTRIES = 100;
export const SOURCE_HEALTH_HALF_LIFE_DAYS = 14;
export const SOURCE_HEALTH_MIN_EFFECTIVE_SAMPLES = 3;
export const SOURCE_HEALTH_NEUTRAL_SCORE = 50;
export const SOURCE_HEALTH_SUCCESS_MIN_PLAY_MS = 5000;
export const MAX_FUTURE_TIMESTAMP_DRIFT_MS = 5 * 60 * 1000; // 5 minutes tolerance

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const LATENCY_BEST_MS = 3000;
const LATENCY_WORST_MS = 20000;
const LOG_LATENCY_BEST = Math.log(LATENCY_BEST_MS);
const LOG_LATENCY_WORST = Math.log(LATENCY_WORST_MS);

export type SourceHealthErrorType = "ssl" | "network" | "other";

export interface SourceHealthRecord {
  source: string;
  sourceName: string;
  success: number;
  failure: number;
  sslFailure: number;
  networkFailure: number;
  otherFailure: number;
  totalLatencyMs: number;
  latencySamples: number;
  lastSuccessAt: number | null;
  lastFailureAt: number | null;
  updatedAt: number;
}

export type SourceHealthMap = Record<string, SourceHealthRecord>;

export interface SourceHealthSnapshotItem extends SourceHealthRecord {
  score: number | null;
  avgLatencyMs: number | null;
  effectiveSamples: number;
}

export interface SortBySourceHealthOptions {
  enabled: boolean;
  adFilterEnabled: boolean;
  now?: number;
}

// ==================== Pure Core Functions (zero RN dependency) ====================

export function createEmptyHealthRecord(
  source: string,
  sourceName: string,
  now = Date.now()
): SourceHealthRecord {
  return {
    source,
    sourceName: sourceName || source,
    success: 0,
    failure: 0,
    sslFailure: 0,
    networkFailure: 0,
    otherFailure: 0,
    totalLatencyMs: 0,
    latencySamples: 0,
    lastSuccessAt: null,
    lastFailureAt: null,
    updatedAt: now,
  };
}

export function clampFutureTimestamp(ts: number, now = Date.now()): number {
  if (!Number.isFinite(ts) || ts <= 0) return 0;
  const maxAllowed = now + MAX_FUTURE_TIMESTAMP_DRIFT_MS;
  return ts > maxAllowed ? maxAllowed : ts;
}

function clampNullableFutureTimestamp(ts: number | null, now = Date.now()): number | null {
  if (ts === null || !Number.isFinite(ts) || ts <= 0) return null;
  const maxAllowed = now + MAX_FUTURE_TIMESTAMP_DRIFT_MS;
  return ts > maxAllowed ? maxAllowed : ts;
}

/**
 * Exponential time decay with 14-day half-life: old counts * 0.5^(ageDays / 14).
 * Latency totals and sample counts decay together so average latency stays unbiased.
 * Future timestamps beyond now + MAX_FUTURE_TIMESTAMP_DRIFT_MS are clamped so decay
 * cannot be frozen indefinitely by a bad system clock.
 */
export function applyDecay(record: SourceHealthRecord, now = Date.now()): SourceHealthRecord {
  const clampedUpdatedAt = clampFutureTimestamp(record.updatedAt, now);
  const clampedLastSuccessAt = clampNullableFutureTimestamp(record.lastSuccessAt, now);
  const clampedLastFailureAt = clampNullableFutureTimestamp(record.lastFailureAt, now);

  if (!clampedUpdatedAt || !Number.isFinite(clampedUpdatedAt) || now <= clampedUpdatedAt) {
    return {
      ...record,
      updatedAt: clampedUpdatedAt,
      lastSuccessAt: clampedLastSuccessAt,
      lastFailureAt: clampedLastFailureAt,
    };
  }
  const ageDays = (now - clampedUpdatedAt) / MS_PER_DAY;
  const factor = Math.pow(0.5, ageDays / SOURCE_HEALTH_HALF_LIFE_DAYS);
  return {
    ...record,
    success: record.success * factor,
    failure: record.failure * factor,
    sslFailure: record.sslFailure * factor,
    networkFailure: record.networkFailure * factor,
    otherFailure: record.otherFailure * factor,
    totalLatencyMs: record.totalLatencyMs * factor,
    latencySamples: record.latencySamples * factor,
    lastSuccessAt: clampedLastSuccessAt,
    lastFailureAt: clampedLastFailureAt,
    updatedAt: now,
  };
}

function computeLatencyFactor(avgLatencyMs: number | null): number {
  if (avgLatencyMs === null || !Number.isFinite(avgLatencyMs)) {
    return 0.5;
  }
  if (avgLatencyMs <= LATENCY_BEST_MS) {
    return 1;
  }
  if (avgLatencyMs >= LATENCY_WORST_MS) {
    return 0;
  }
  const ratio = (Math.log(avgLatencyMs) - LOG_LATENCY_BEST) / (LOG_LATENCY_WORST - LOG_LATENCY_BEST);
  return Math.max(0, Math.min(1, 1 - ratio));
}

/**
 * Transparent 0-100 health score.
 * Returns null when effective samples (decayed success + failure) < 3 (cold start / insufficient data).
 * Formula: 70 * successRate + 30 * latencyFactor.
 */
export function computeHealthScore(
  record: SourceHealthRecord | undefined | null,
  now = Date.now()
): number | null {
  if (!record) return null;
  const decayed = applyDecay(record, now);
  const effectiveSamples = decayed.success + decayed.failure;
  if (!Number.isFinite(effectiveSamples) || effectiveSamples < SOURCE_HEALTH_MIN_EFFECTIVE_SAMPLES) {
    return null;
  }
  const successRate = Math.max(0, Math.min(1, decayed.success / effectiveSamples));
  const avgLatencyMs =
    decayed.latencySamples > 0 ? decayed.totalLatencyMs / decayed.latencySamples : null;
  const latencyFactor = computeLatencyFactor(avgLatencyMs);
  const rawScore = 70 * successRate + 30 * latencyFactor;
  return Math.max(0, Math.min(100, rawScore));
}

export function getHealthBucket(
  record: SourceHealthRecord | undefined | null,
  now = Date.now()
): number {
  const score = computeHealthScore(record, now);
  const effectiveScore = score === null ? SOURCE_HEALTH_NEUTRAL_SCORE : score;
  return Math.round(effectiveScore / 5);
}

/**
 * Sort candidates by:
 *  (a) ad-filter-friendly tier first when adFilterEnabled is true
 *  (b) health score bucket Math.round(score / 5) descending (null treated as 50)
 *  (c) original index (stable)
 * Returns the original list untouched when enabled is false.
 */
export function sortBySourceHealth<T extends { source: string; source_name?: string }>(
  list: T[],
  healthMap: SourceHealthMap,
  options: SortBySourceHealthOptions
): T[] {
  if (!options.enabled || list.length <= 1) {
    return list;
  }
  const now = options.now ?? Date.now();
  return list
    .map((item, idx) => ({
      item,
      idx,
      friendly: options.adFilterEnabled ? isAdFilterFriendlySource(item.source_name) : false,
      bucket: getHealthBucket(healthMap[item.source], now),
    }))
    .sort((a, b) => {
      if (options.adFilterEnabled && a.friendly !== b.friendly) {
        return a.friendly ? -1 : 1;
      }
      if (a.bucket !== b.bucket) {
        return b.bucket - a.bucket;
      }
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

export function pruneHealthMap(
  map: SourceHealthMap,
  maxEntries = MAX_SOURCE_HEALTH_ENTRIES
): SourceHealthMap {
  const keys = Object.keys(map);
  if (keys.length <= maxEntries) {
    return map;
  }
  const sortedEntries = keys
    .map((key) => map[key])
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .slice(0, maxEntries);
  const pruned: SourceHealthMap = {};
  for (const rec of sortedEntries) {
    pruned[rec.source] = rec;
  }
  return pruned;
}

export function buildHealthSnapshot(
  map: SourceHealthMap,
  now = Date.now()
): SourceHealthSnapshotItem[] {
  return Object.values(map)
    .map((record) => {
      const decayed = applyDecay(record, now);
      const effectiveSamples = decayed.success + decayed.failure;
      const avgLatencyMs =
        decayed.latencySamples > 0 ? decayed.totalLatencyMs / decayed.latencySamples : null;
      const score = computeHealthScore(record, now);
      return {
        ...decayed,
        score,
        avgLatencyMs,
        effectiveSamples,
      };
    })
    .sort((a, b) => {
      if (a.score !== null && b.score !== null) {
        if (b.score !== a.score) return b.score - a.score;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      }
      if (a.score !== null) return -1;
      if (b.score !== null) return 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
}

// ==================== AsyncStorage Persistence Wrapper ====================

let cachedMap: SourceHealthMap | null = null;
let loadPromise: Promise<SourceHealthMap> | null = null;
let cacheEpoch = 0;
let lastPersistPromise: Promise<void> = Promise.resolve();

function sanitizeStoredRecord(raw: unknown, key: string, now = Date.now()): SourceHealthRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown): number =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
  const nullableTimestamp = (v: unknown): number | null => {
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return null;
    return clampFutureTimestamp(v, now);
  };

  return {
    source: typeof r.source === "string" && r.source ? r.source : key,
    sourceName: typeof r.sourceName === "string" && r.sourceName ? r.sourceName : key,
    success: num(r.success),
    failure: num(r.failure),
    sslFailure: num(r.sslFailure),
    networkFailure: num(r.networkFailure),
    otherFailure: num(r.otherFailure),
    totalLatencyMs: num(r.totalLatencyMs),
    latencySamples: num(r.latencySamples),
    lastSuccessAt: nullableTimestamp(r.lastSuccessAt),
    lastFailureAt: nullableTimestamp(r.lastFailureAt),
    updatedAt: clampFutureTimestamp(num(r.updatedAt), now),
  };
}

export function loadSourceHealth(now = Date.now()): Promise<SourceHealthMap> {
  if (cachedMap !== null) {
    return Promise.resolve(cachedMap);
  }
  if (loadPromise !== null) {
    return loadPromise;
  }
  const epochAtStart = cacheEpoch;
  loadPromise = (async (): Promise<SourceHealthMap> => {
    try {
      const raw = await AsyncStorage.getItem(SOURCE_HEALTH_STORAGE_KEY);
      if (cacheEpoch !== epochAtStart) {
        return cachedMap ?? {};
      }
      if (!raw) {
        cachedMap = {};
        return cachedMap;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        cachedMap = {};
        return cachedMap;
      }
      const loaded: SourceHealthMap = {};
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        const sanitized = sanitizeStoredRecord(value, key, now);
        if (sanitized) {
          loaded[sanitized.source] = sanitized;
        }
      }
      if (cacheEpoch !== epochAtStart) {
        return cachedMap ?? {};
      }
      cachedMap = pruneHealthMap(loaded);
      return cachedMap;
    } catch {
      if (cacheEpoch !== epochAtStart) {
        return cachedMap ?? {};
      }
      cachedMap = {};
      return cachedMap;
    } finally {
      if (cacheEpoch === epochAtStart) {
        loadPromise = null;
      }
    }
  })();
  return loadPromise;
}

export function getCachedSourceHealthMap(): SourceHealthMap {
  return cachedMap ?? {};
}

function persistMapFireAndForget(map: SourceHealthMap, expectedEpoch: number): void {
  if (cacheEpoch !== expectedEpoch) {
    return;
  }
  const snapshot = JSON.stringify(map);
  lastPersistPromise = AsyncStorage.setItem(SOURCE_HEALTH_STORAGE_KEY, snapshot).catch(() => {});
}

export async function recordSourceSuccess(
  source: string,
  sourceName: string,
  latencyMs?: number,
  now = Date.now()
): Promise<void> {
  if (!source) return;
  const epochAtStart = cacheEpoch;
  try {
    if (cachedMap === null) {
      await loadSourceHealth(now);
    }
    if (cacheEpoch !== epochAtStart) {
      return;
    }
    const latestMap = cachedMap ?? {};
    const existing = latestMap[source];
    const base = existing ? applyDecay(existing, now) : createEmptyHealthRecord(source, sourceName, now);
    const hasValidLatency =
      typeof latencyMs === "number" && Number.isFinite(latencyMs) && latencyMs >= 0;

    const updated: SourceHealthRecord = {
      ...base,
      source,
      sourceName: sourceName || base.sourceName || source,
      success: base.success + 1,
      totalLatencyMs: hasValidLatency ? base.totalLatencyMs + latencyMs : base.totalLatencyMs,
      latencySamples: hasValidLatency ? base.latencySamples + 1 : base.latencySamples,
      lastSuccessAt: clampFutureTimestamp(Math.max(base.lastSuccessAt || 0, now), now),
      updatedAt: clampFutureTimestamp(Math.max(base.updatedAt || 0, now), now),
    };

    cachedMap = pruneHealthMap({
      ...latestMap,
      [source]: updated,
    });
    persistMapFireAndForget(cachedMap, epochAtStart);
  } catch {
    // Silent failure: never block or break playback
  }
}

export async function recordSourceFailure(
  source: string,
  sourceName: string,
  errorType: SourceHealthErrorType,
  now = Date.now()
): Promise<void> {
  if (!source) return;
  const epochAtStart = cacheEpoch;
  try {
    if (cachedMap === null) {
      await loadSourceHealth(now);
    }
    if (cacheEpoch !== epochAtStart) {
      return;
    }
    const latestMap = cachedMap ?? {};
    const existing = latestMap[source];
    const base = existing ? applyDecay(existing, now) : createEmptyHealthRecord(source, sourceName, now);

    const updated: SourceHealthRecord = {
      ...base,
      source,
      sourceName: sourceName || base.sourceName || source,
      failure: base.failure + 1,
      sslFailure: base.sslFailure + (errorType === "ssl" ? 1 : 0),
      networkFailure: base.networkFailure + (errorType === "network" ? 1 : 0),
      otherFailure: base.otherFailure + (errorType === "other" ? 1 : 0),
      lastFailureAt: clampFutureTimestamp(Math.max(base.lastFailureAt || 0, now), now),
      updatedAt: clampFutureTimestamp(Math.max(base.updatedAt || 0, now), now),
    };

    cachedMap = pruneHealthMap({
      ...latestMap,
      [source]: updated,
    });
    persistMapFireAndForget(cachedMap, epochAtStart);
  } catch {
    // Silent failure: never block or break playback
  }
}

export async function resetSourceHealth(): Promise<void> {
  const resetEpoch = ++cacheEpoch;
  cachedMap = {};
  loadPromise = null;
  try {
    await lastPersistPromise;
    if (cacheEpoch === resetEpoch) {
      await AsyncStorage.removeItem(SOURCE_HEALTH_STORAGE_KEY);
    }
  } catch {
    // Silent failure
  }
}

export function getSourceHealthSnapshot(now = Date.now()): SourceHealthSnapshotItem[] {
  return buildHealthSnapshot(cachedMap ?? {}, now);
}

export async function loadSourceHealthSnapshot(
  now = Date.now()
): Promise<SourceHealthSnapshotItem[]> {
  const map = await loadSourceHealth();
  return buildHealthSnapshot(map, now);
}

/**
 * Reset in-memory cache only (for unit testing persistence reload).
 */
export function _resetSourceHealthMemoryCache(): void {
  cacheEpoch += 1;
  cachedMap = null;
  loadPromise = null;
}
