import {
  DOUBAN_PAGE_SIZE,
  HOME_PRELOAD_TARGET,
  LOAD_MORE_RETRY_COOLDOWN_MS,
  POSTER_PREFETCH_BATCH_SIZE,
  canTriggerLoadMore,
  collectPrefetchablePosterUrls,
  computeHasMore,
  createLoadMoreGuardState,
  getHomeItemDedupKey,
  markLoadMoreFinished,
  markLoadMoreStarted,
  mergeUniqueItems,
  resetLoadMoreHeightGuard,
  resolveActiveTag,
  selectUpcomingPosterSlice,
  shouldPreloadMore,
} from "../homePagination";

describe("homePagination", () => {
  describe("getHomeItemDedupKey", () => {
    it("builds composite source+id+year+poster key", () => {
      expect(getHomeItemDedupKey({ source: "douban", id: "沙丘", year: "2021" })).toBe(
        "douban+沙丘+2021"
      );
      expect(getHomeItemDedupKey({ source: "douban", id: "沙丘", year: "1984" })).toBe(
        "douban+沙丘+1984"
      );
      expect(getHomeItemDedupKey({ source: "douban", id: "未知" })).toBe("douban+未知+");
      expect(
        getHomeItemDedupKey({
          source: "douban",
          id: "重生",
          poster: "https://img.example.com/a.jpg",
        })
      ).toBe("douban+重生++https://img.example.com/a.jpg");
      expect(
        getHomeItemDedupKey({
          source: "douban",
          id: "重生",
          poster: "https://img.example.com/b.jpg",
        })
      ).toBe("douban+重生++https://img.example.com/b.jpg");
    });
  });

  describe("mergeUniqueItems", () => {
    it("deduplicates exact matches while preserving same-title works with different poster or id/year", () => {
      const existing = [
        { source: "douban", id: "A", year: "2024", poster: "p1" },
        { source: "douban", id: "B", year: "2023", poster: "p2" },
      ];
      const incoming = [
        { source: "douban", id: "B", year: "2023", poster: "p2" }, // true cross-page duplicate
        { source: "douban", id: "C", year: "2025", poster: "p3" },
        { source: "douban", id: "C", year: "2025", poster: "p3" }, // true intra-page duplicate
        // Same title & year but different poster (distinct work) must be preserved
        { source: "douban", id: "B", year: "2023", poster: "p2-other-film" },
        // Same title but different year must be preserved
        { source: "douban", id: "B", year: "1999", poster: "p2-remake" },
        // Same title but distinct real id must be preserved
        { source: "douban", id: "B-1002", year: "2023", poster: "p2" },
      ];

      const merged = mergeUniqueItems(existing, incoming);
      expect(merged.map((i) => `${i.id}:${i.year}:${i.poster}`)).toEqual([
        "A:2024:p1",
        "B:2023:p2",
        "C:2025:p3",
        "B:2023:p2-other-film",
        "B:1999:p2-remake",
        "B-1002:2023:p2",
      ]);
    });

    it("handles empty inputs", () => {
      expect(mergeUniqueItems([], [])).toEqual([]);
      const items = [{ source: "douban", id: "X", year: "2025" }];
      expect(mergeUniqueItems([], items)).toEqual(items);
    });
  });

  describe("computeHasMore", () => {
    it("returns true only when raw count >= pageSize", () => {
      expect(computeHasMore(0)).toBe(false);
      expect(computeHasMore(-1)).toBe(false);
      expect(computeHasMore(NaN)).toBe(false);
      expect(computeHasMore(DOUBAN_PAGE_SIZE - 1)).toBe(false);
      expect(computeHasMore(DOUBAN_PAGE_SIZE)).toBe(true);
      expect(computeHasMore(DOUBAN_PAGE_SIZE + 5)).toBe(true);
      expect(computeHasMore(10, 10)).toBe(true);
      expect(computeHasMore(9, 10)).toBe(false);
    });
  });

  describe("shouldPreloadMore", () => {
    it("returns true only when hasMore and count < target", () => {
      expect(shouldPreloadMore(0, true)).toBe(true);
      expect(shouldPreloadMore(HOME_PRELOAD_TARGET - 1, true)).toBe(true);
      expect(shouldPreloadMore(HOME_PRELOAD_TARGET, true)).toBe(false);
      expect(shouldPreloadMore(HOME_PRELOAD_TARGET + 20, true)).toBe(false);
      expect(shouldPreloadMore(20, false)).toBe(false);
    });
  });

  describe("collectPrefetchablePosterUrls", () => {
    it("filters to unique http/https URLs and caps at maxCount", () => {
      const urls = [
        "",
        null,
        undefined,
        "/relative/path.jpg",
        "file:///local.png",
        "data:image/png;base64,abc",
        "http://img.example.com/1.jpg",
        "https://img.example.com/2.jpg",
        "https://img.example.com/2.jpg",
        ...Array.from({ length: 30 }, (_, i) => `https://img.example.com/extra-${i}.jpg`),
      ];

      const result = collectPrefetchablePosterUrls(urls);
      expect(result).toHaveLength(POSTER_PREFETCH_BATCH_SIZE);
      expect(result[0]).toBe("http://img.example.com/1.jpg");
      expect(result[1]).toBe("https://img.example.com/2.jpg");
      expect(result.every((u) => /^https?:\/\//i.test(u))).toBe(true);
      expect(new Set(result).size).toBe(result.length);
    });

    it("returns empty array when maxCount <= 0", () => {
      expect(collectPrefetchablePosterUrls(["https://a.com/1.jpg"], 0)).toEqual([]);
    });
  });

  describe("resolveActiveTag", () => {
    it("resolves single source of truth from category.tag or falls back to category.tags[0]", () => {
      expect(resolveActiveTag(null)).toBeNull();
      expect(resolveActiveTag({ tag: "美剧", tags: ["国产剧", "美剧"] })).toBe("美剧");
      expect(resolveActiveTag({ tags: ["国产剧", "美剧"] })).toBe("国产剧");
      expect(resolveActiveTag({ tag: "热门" })).toBe("热门");
      expect(resolveActiveTag({})).toBeNull();
    });
  });

  describe("selectUpcomingPosterSlice", () => {
    it("slices exact upcoming items starting at windowEndIndex capped by batchSize", () => {
      const items = Array.from({ length: 60 }, (_, i) => i);
      const first = selectUpcomingPosterSlice(items, 0, 20);
      expect(first.startIndex).toBe(0);
      expect(first.endIndex).toBe(20);
      expect(first.items).toHaveLength(20);
      expect(first.items[0]).toBe(0);
      expect(first.items[19]).toBe(19);

      // Next upcoming batch right after mounted window [0..36)
      const upcoming = selectUpcomingPosterSlice(items, 36, 20);
      expect(upcoming.startIndex).toBe(36);
      expect(upcoming.endIndex).toBe(56);
      expect(upcoming.items[0]).toBe(36);
      expect(upcoming.items[19]).toBe(55);

      // Tail clamp
      const tail = selectUpcomingPosterSlice(items, 56, 20);
      expect(tail.startIndex).toBe(56);
      expect(tail.endIndex).toBe(60);
      expect(tail.items).toEqual([56, 57, 58, 59]);

      // Past end returns empty
      expect(selectUpcomingPosterSlice(items, 60, 20).items).toEqual([]);
      expect(selectUpcomingPosterSlice([], 0, 20).items).toEqual([]);
    });
  });

  describe("LoadMoreGuard", () => {
    it("prevents re-entry while in flight and resets cleanly after append or error", () => {
      let guard = createLoadMoreGuardState();
      const t0 = 100_000;

      // Initial trigger allowed
      expect(canTriggerLoadMore(guard, { contentHeight: 2000, now: t0 })).toBe(true);
      guard = markLoadMoreStarted(guard, 2000);

      // Re-entry blocked while in flight (even if height changes)
      expect(canTriggerLoadMore(guard, { contentHeight: 2000, now: t0 + 50 })).toBe(false);
      expect(canTriggerLoadMore(guard, { contentHeight: 2500, now: t0 + 50 })).toBe(false);

      // Failure / no new items: inFlight resets, immediate duplicate blocked within cooldown
      guard = markLoadMoreFinished(guard, { dataLengthChanged: false, now: t0 + 100 });
      expect(guard.inFlight).toBe(false);
      expect(canTriggerLoadMore(guard, { contentHeight: 2000, now: t0 + 500 })).toBe(false);

      // After retry cooldown: retry allowed at same contentHeight (never stuck forever!)
      expect(
        canTriggerLoadMore(guard, {
          contentHeight: 2000,
          now: t0 + 100 + LOAD_MORE_RETRY_COOLDOWN_MS,
        })
      ).toBe(true);

      // Or if user scrolls away from bottom: height guard resets immediately
      guard = resetLoadMoreHeightGuard(guard);
      expect(canTriggerLoadMore(guard, { contentHeight: 2000, now: t0 + 200 })).toBe(true);

      // On successful append (dataLengthChanged = true): clears guard immediately
      guard = markLoadMoreStarted(guard, 2000);
      guard = markLoadMoreFinished(guard, { dataLengthChanged: true, now: t0 + 300 });
      expect(guard.inFlight).toBe(false);
      expect(canTriggerLoadMore(guard, { contentHeight: 2000, now: t0 + 301 })).toBe(true);
    });
  });
});
