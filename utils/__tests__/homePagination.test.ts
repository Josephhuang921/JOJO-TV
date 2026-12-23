import {
  DOUBAN_PAGE_SIZE,
  HOME_PRELOAD_TARGET,
  POSTER_PREFETCH_BATCH_SIZE,
  collectPrefetchablePosterUrls,
  computeHasMore,
  getHomeItemDedupKey,
  mergeUniqueItems,
  shouldPreloadMore,
} from "../homePagination";

describe("homePagination", () => {
  describe("getHomeItemDedupKey", () => {
    it("builds composite source+id+year key", () => {
      expect(getHomeItemDedupKey({ source: "douban", id: "沙丘", year: "2021" })).toBe(
        "douban+沙丘+2021"
      );
      expect(getHomeItemDedupKey({ source: "douban", id: "沙丘", year: "1984" })).toBe(
        "douban+沙丘+1984"
      );
      expect(getHomeItemDedupKey({ source: "douban", id: "未知" })).toBe("douban+未知+");
    });
  });

  describe("mergeUniqueItems", () => {
    it("deduplicates within incoming batch and across pages while preserving order", () => {
      const existing = [
        { source: "douban", id: "A", year: "2024", poster: "p1" },
        { source: "douban", id: "B", year: "2023", poster: "p2" },
      ];
      const incoming = [
        { source: "douban", id: "B", year: "2023", poster: "p2-dup" },
        { source: "douban", id: "C", year: "2025", poster: "p3" },
        { source: "douban", id: "C", year: "2025", poster: "p3-intra-dup" },
        // Same title but different year must be preserved
        { source: "douban", id: "B", year: "1999", poster: "p2-remake" },
      ];

      const merged = mergeUniqueItems(existing, incoming);
      expect(merged.map((i) => `${i.id}:${i.year}`)).toEqual([
        "A:2024",
        "B:2023",
        "C:2025",
        "B:1999",
      ]);
      expect(merged[1].poster).toBe("p2");
      expect(merged[2].poster).toBe("p3");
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
});
