export const DOUBAN_PAGE_SIZE = 20;
export const HOME_PRELOAD_TARGET = 60;
export const MAX_ITEMS_PER_CACHE = 60;
export const POSTER_PREFETCH_BATCH_SIZE = 20;
export const MAX_PRELOAD_ATTEMPTS = 5;

export interface HomeItemIdentity {
  source?: string | null;
  id?: string | number | null;
  year?: string | number | null;
}

/**
 * Stable composite key for home items (dedup + React list key).
 * Uses source+id+year to avoid collisions when distinct works share a title.
 */
export function getHomeItemDedupKey(item: HomeItemIdentity): string {
  const source = item?.source ?? "";
  const id = item?.id !== undefined && item?.id !== null ? String(item.id) : "";
  const year = item?.year !== undefined && item?.year !== null ? String(item.year) : "";
  return `${source}+${id}+${year}`;
}

/**
 * Merge existing and incoming home items while removing duplicates both
 * within each batch and across pages by composite key (source+id+year).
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
