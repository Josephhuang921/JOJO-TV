export const DOUBAN_PAGE_SIZE = 20;
export const HOME_PRELOAD_TARGET = 60;
export const MAX_ITEMS_PER_CACHE = 60;
export const POSTER_PREFETCH_BATCH_SIZE = 20;
export const MAX_PRELOAD_ATTEMPTS = 5;
export const LOAD_MORE_RETRY_COOLDOWN_MS = 1500;

export interface HomeItemIdentity {
  source?: string | null;
  id?: string | number | null;
  title?: string | null;
  year?: string | number | null;
  poster?: string | null;
}

/**
 * Stable composite key for home items (dedup + React list key).
 * Incorporates source + id + year + poster so distinct works sharing a title
 * (especially Douban items where year may be omitted and id falls back to title)
 * are not mistakenly deduplicated.
 */
export function getHomeItemDedupKey(item: HomeItemIdentity): string {
  const source = item?.source ?? "";
  const id = item?.id !== undefined && item?.id !== null ? String(item.id) : "";
  const year = item?.year !== undefined && item?.year !== null ? String(item.year) : "";
  const poster = typeof item?.poster === "string" ? item.poster.trim() : "";
  return poster ? `${source}+${id}+${year}+${poster}` : `${source}+${id}+${year}`;
}

/**
 * Single source of truth for resolving the active tag of a category.
 */
export function resolveActiveTag(
  category?: { tag?: string; tags?: string[] } | null
): string | null {
  if (!category) return null;
  if (typeof category.tag === "string" && category.tag.length > 0) {
    return category.tag;
  }
  if (Array.isArray(category.tags) && category.tags.length > 0) {
    return category.tags[0];
  }
  return null;
}

/**
 * Merge existing and incoming home items while removing duplicates both
 * within each batch and across pages by composite key (source+id+year+poster).
 * Preserves first-seen ordering.
 */
export function mergeUniqueItems<T extends HomeItemIdentity>(existing: T[], incoming: T[]): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];

  for (const item of existing) {
    const key = getHomeItemDedupKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }

  for (const item of incoming) {
    const key = getHomeItemDedupKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }

  return merged;
}

/**
 * Determine whether another page likely exists based on raw API result count
 * (not deduplicated count).
 */
export function computeHasMore(
  rawReturnedCount: number,
  pageSize: number = DOUBAN_PAGE_SIZE
): boolean {
  if (!Number.isFinite(rawReturnedCount) || rawReturnedCount <= 0) {
    return false;
  }
  return rawReturnedCount >= pageSize;
}

/**
 * Determine whether background sequential preloading should fetch another page.
 */
export function shouldPreloadMore(
  currentCount: number,
  hasMore: boolean,
  targetCount: number = HOME_PRELOAD_TARGET
): boolean {
  return Boolean(hasMore && currentCount < targetCount);
}

/**
 * Select the slice of upcoming items immediately following the active render window
 * (or starting from a cursor) bounded by batchSize so poster prefetch targets
 * soon-to-be-visible items without skipping or misaligning indices.
 */
export function selectUpcomingPosterSlice<T>(
  items: T[],
  startCursor: number,
  batchSize: number = POSTER_PREFETCH_BATCH_SIZE
): { items: T[]; startIndex: number; endIndex: number } {
  if (!Array.isArray(items) || items.length === 0 || !Number.isFinite(batchSize) || batchSize <= 0) {
    return { items: [], startIndex: 0, endIndex: 0 };
  }
  const safeStart =
    Number.isFinite(startCursor) && startCursor > 0
      ? Math.min(items.length, Math.floor(startCursor))
      : 0;
  if (safeStart >= items.length) {
    return { items: [], startIndex: safeStart, endIndex: safeStart };
  }
  const endIndex = Math.min(items.length, safeStart + Math.floor(batchSize));
  return {
    items: items.slice(safeStart, endIndex),
    startIndex: safeStart,
    endIndex,
  };
}

/**
 * Filter, deduplicate, and cap poster URLs to prefetch in one batch.
 * Only allows http/https URLs.
 */
export function collectPrefetchablePosterUrls(
  urls: (string | undefined | null)[],
  maxCount: number = POSTER_PREFETCH_BATCH_SIZE
): string[] {
  if (maxCount <= 0) return [];
  const result: string[] = [];
  const seen = new Set<string>();

  for (const raw of urls) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!/^https?:\/\//i.test(trimmed)) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= maxCount) break;
  }

  return result;
}

export interface LoadMoreGuardState {
  inFlight: boolean;
  lastTriggeredHeight: number;
  lastCompletedAt: number;
}

export function createLoadMoreGuardState(): LoadMoreGuardState {
  return {
    inFlight: false,
    lastTriggeredHeight: -1,
    lastCompletedAt: 0,
  };
}

/**
 * Decide whether onEndReached may fire for the current contentHeight:
 * - Blocks re-entry while inFlight.
 * - Allows immediate trigger when contentHeight changed (new items appended) or after reset.
 * - After a completed/failed attempt that didn't change contentHeight, allows retry after cooldown.
 */
export function canTriggerLoadMore(
  state: LoadMoreGuardState,
  params: {
    contentHeight: number;
    now: number;
    retryCooldownMs?: number;
  }
): boolean {
  if (state.inFlight) return false;
  if (!Number.isFinite(params.contentHeight) || params.contentHeight <= 0) return false;
  if (state.lastTriggeredHeight === params.contentHeight) {
    const cooldown = params.retryCooldownMs ?? LOAD_MORE_RETRY_COOLDOWN_MS;
    if (state.lastCompletedAt <= 0) return false;
    if (params.now - state.lastCompletedAt < cooldown) return false;
  }
  return true;
}

export function markLoadMoreStarted(
  state: LoadMoreGuardState,
  contentHeight: number
): LoadMoreGuardState {
  return {
    inFlight: true,
    lastTriggeredHeight: contentHeight,
    lastCompletedAt: state.lastCompletedAt,
  };
}

export function markLoadMoreFinished(
  state: LoadMoreGuardState,
  params: {
    dataLengthChanged: boolean;
    now: number;
  }
): LoadMoreGuardState {
  if (params.dataLengthChanged) {
    return {
      inFlight: false,
      lastTriggeredHeight: -1,
      lastCompletedAt: 0,
    };
  }
  return {
    inFlight: false,
    lastTriggeredHeight: state.lastTriggeredHeight,
    lastCompletedAt: params.now,
  };
}

export function resetLoadMoreHeightGuard(state: LoadMoreGuardState): LoadMoreGuardState {
  if (state.lastTriggeredHeight === -1 && state.lastCompletedAt === 0) {
    return state;
  }
  return {
    inFlight: state.inFlight,
    lastTriggeredHeight: -1,
    lastCompletedAt: 0,
  };
}
