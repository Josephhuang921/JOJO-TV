jest.mock("@/services/api", () => ({
  api: {
    getDoubanData: jest.fn(),
  },
}));

jest.mock("@/services/storage", () => ({
  PlayRecordManager: {
    getAll: jest.fn(),
  },
}));

jest.mock("../authStore", () => ({
  __esModule: true,
  default: {
    getState: jest.fn(() => ({
      isLoggedIn: true,
      checkLoginStatus: jest.fn(async () => undefined),
    })),
  },
}));

jest.mock("../settingsStore", () => ({
  useSettingsStore: {
    getState: jest.fn(() => ({
      apiBaseUrl: "http://example.local",
    })),
  },
}));

import { api } from "@/services/api";
import { PlayRecordManager } from "@/services/storage";
import { useSettingsStore } from "../settingsStore";
import useHomeStore, { clearHomeDataCache, getHomeCacheKey } from "../homeStore";

const makePage = (prefix: string, start: number, count: number, year = "2025") =>
  Array.from({ length: count }, (_, i) => ({
    title: `${prefix}-${start + i}`,
    poster: `https://img.example.com/${prefix}-${start + i}.jpg`,
    year,
  }));

const flushAsync = async (ticks = 10) => {
  for (let i = 0; i < ticks; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
};

const createDeferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: any) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe("homeStore A8 & v8 preload/dedup", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      apiBaseUrl: "http://example.local",
    });
    clearHomeDataCache();
    const categories = useHomeStore.getState().categories;
    useHomeStore.setState({
      selectedCategory: categories[0],
      contentData: [],
      loading: false,
      loadingMore: false,
      pageStart: 0,
      hasMore: true,
      error: null,
    });
  });

  it("guards divide-by-zero when record.total_time is 0", async () => {
    (PlayRecordManager.getAll as jest.Mock).mockResolvedValue({
      "s1+1": {
        title: "ZeroDuration",
        source_name: "S1",
        cover: "",
        index: 1,
        total_episodes: 1,
        play_time: 120,
        total_time: 0,
        save_time: 1000,
        year: "2026",
      },
      "s1+2": {
        title: "OverTotal",
        source_name: "S1",
        cover: "",
        index: 1,
        total_episodes: 1,
        play_time: 200,
        total_time: 100,
        save_time: 900,
        year: "2026",
      },
    });

    await useHomeStore.getState().loadMoreData();

    const items = useHomeStore.getState().contentData;
    expect(items[0].progress).toBe(0);
    expect(Number.isNaN(items[0].progress)).toBe(false);
    expect(items[1].progress).toBe(1);
  });

  it("persists hasMore=false in dataCache when incremental API returns empty list", async () => {
    const categories = useHomeStore.getState().categories;
    const hotTv = categories[1]; // 热门剧集 (tv, tag: 热门)
    const movieTop = categories[5]; // 豆瓣 Top250

    (api.getDoubanData as jest.Mock)
      .mockResolvedValueOnce({
        code: 200,
        message: "ok",
        list: makePage("Show", 0, 20),
      })
      .mockResolvedValueOnce({
        code: 200,
        message: "ok",
        list: [],
      })
      .mockResolvedValueOnce({
        code: 200,
        message: "ok",
        list: makePage("Movie", 0, 5),
      });

    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();

    // Background preload ran pageStart=20, received [], and persisted hasMore=false
    expect(useHomeStore.getState().hasMore).toBe(false);
    expect(useHomeStore.getState().contentData).toHaveLength(20);
    expect(api.getDoubanData).toHaveBeenNthCalledWith(1, "tv", "热门", 20, 0);
    expect(api.getDoubanData).toHaveBeenNthCalledWith(2, "tv", "热门", 20, 20);

    // Switch away (short page -> hasMore=false, no preload) and switch back
    useHomeStore.getState().selectCategory(movieTop);
    await flushAsync();
    expect(api.getDoubanData).toHaveBeenNthCalledWith(3, "movie", "top250", 20, 0);
    expect(useHomeStore.getState().hasMore).toBe(false);

    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();
    expect(useHomeStore.getState().hasMore).toBe(false);
    expect(useHomeStore.getState().contentData).toHaveLength(20);
    expect(api.getDoubanData).toHaveBeenCalledTimes(3);

    // Calling loadMoreData should be a no-op because hasMore is false
    await useHomeStore.getState().loadMoreData();
    expect(api.getDoubanData).toHaveBeenCalledTimes(3);
  });

  it("preloads sequentially in background up to 60 items without showing loadingMore or error", async () => {
    const categories = useHomeStore.getState().categories;
    const hotTv = categories[1];

    const loadingMoreSeen: boolean[] = [];
    const unsubscribe = useHomeStore.subscribe((state) => {
      loadingMoreSeen.push(state.loadingMore);
    });

    (api.getDoubanData as jest.Mock)
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("P0", 0, 20) })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("P1", 20, 20) })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("P2", 40, 20) });

    try {
      useHomeStore.getState().selectCategory(hotTv);
      await flushAsync();

      const state = useHomeStore.getState();
      expect(state.contentData).toHaveLength(60);
      expect(state.pageStart).toBe(60);
      expect(state.hasMore).toBe(true);
      expect(state.error).toBeNull();
      expect(state.loading).toBe(false);
      expect(loadingMoreSeen.every((v) => v === false)).toBe(true);
      expect(api.getDoubanData).toHaveBeenCalledTimes(3);
      expect(api.getDoubanData).toHaveBeenNthCalledWith(1, "tv", "热门", 20, 0);
      expect(api.getDoubanData).toHaveBeenNthCalledWith(2, "tv", "热门", 20, 20);
      expect(api.getDoubanData).toHaveBeenNthCalledWith(3, "tv", "热门", 20, 40);
    } finally {
      unsubscribe();
    }
  });

  it("tops up preload on cache hit when cached data has < 60 items and hasMore=true", async () => {
    const categories = useHomeStore.getState().categories;
    const hotTv = categories[1];
    const movieTop = categories[5];

    (api.getDoubanData as jest.Mock)
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Tv", 0, 20) })
      .mockRejectedValueOnce(new Error("Network error")) // preload fails after first page (cache has 20, hasMore=true)
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Top", 0, 10) }) // movieTop short page
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Tv", 20, 20) }) // cache-hit preload 1
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Tv", 40, 20) }); // cache-hit preload 2

    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();
    expect(useHomeStore.getState().contentData).toHaveLength(20);
    expect(useHomeStore.getState().hasMore).toBe(true);
    expect(useHomeStore.getState().error).toBeNull();

    useHomeStore.getState().selectCategory(movieTop);
    await flushAsync();
    expect(useHomeStore.getState().contentData).toHaveLength(10);

    // Switch back to hotTv: cache hit (20 items, hasMore=true) triggers background preload to 60
    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();
    expect(useHomeStore.getState().contentData).toHaveLength(60);
    expect(useHomeStore.getState().pageStart).toBe(60);
    expect(api.getDoubanData).toHaveBeenCalledTimes(5);
  });

  it("discards stale results and errors after switching categories", async () => {
    const categories = useHomeStore.getState().categories;
    const hotTv = categories[1];
    const variety = categories[4]; // 综艺 (tv, tag: 综艺)

    const staleReq = createDeferred<any>();
    const freshReq = createDeferred<any>();

    (api.getDoubanData as jest.Mock)
      .mockReturnValueOnce(staleReq.promise)
      .mockReturnValueOnce(freshReq.promise);

    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync(2);

    useHomeStore.getState().selectCategory(variety);
    await flushAsync(2);

    // Resolve old category after switching: must be ignored and must not reset new in-flight guard
    staleReq.resolve({ code: 200, message: "ok", list: makePage("Stale", 0, 20) });
    await flushAsync(3);
    expect(useHomeStore.getState().contentData).toEqual([]);
    expect(useHomeStore.getState().selectedCategory.title).toBe(variety.title);

    // Calling loadMoreData while freshReq is still in flight must be blocked
    await useHomeStore.getState().loadMoreData({ silent: true });
    expect(api.getDoubanData).toHaveBeenCalledTimes(2);

    freshReq.resolve({ code: 200, message: "ok", list: makePage("Fresh", 0, 12) });
    await flushAsync(3);

    expect(useHomeStore.getState().contentData).toHaveLength(12);
    expect(useHomeStore.getState().contentData[0].title).toBe("Fresh-0");
    expect(useHomeStore.getState().hasMore).toBe(false);
    expect(useHomeStore.getState().error).toBeNull();
  });

  it("deduplicates within-page and cross-page by source+id+year+poster and advances pageStart by raw count", async () => {
    const categories = useHomeStore.getState().categories;
    const hotTv = categories[1];

    const page0 = [
      ...makePage("Item", 0, 19, "2024"),
      {
        title: "Item-0",
        poster: "https://img.example.com/Item-0.jpg",
        year: "2024",
      }, // true intra-page duplicate (same title+year+poster)
    ]; // raw 20, unique 19

    const page1 = [
      {
        title: "Item-1",
        poster: "https://img.example.com/Item-1.jpg",
        year: "2024",
      }, // true cross-page duplicate
      {
        title: "Item-1",
        poster: "https://img.example.com/Item-1-other-movie.jpg",
        year: "2024",
      }, // same title & year, different poster -> kept!
      { title: "Item-1", poster: "p-remake", year: "1999" }, // same title, different year -> kept
      ...makePage("Next", 0, 10, "2025"),
    ]; // raw 13 (< 20 -> hasMore=false), adds 12 unique

    (api.getDoubanData as jest.Mock)
      .mockResolvedValueOnce({ code: 200, message: "ok", list: page0 })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: page1 });

    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();

    const state = useHomeStore.getState();
    expect(api.getDoubanData).toHaveBeenNthCalledWith(1, "tv", "热门", 20, 0);
    expect(api.getDoubanData).toHaveBeenNthCalledWith(2, "tv", "热门", 20, 20);
    expect(state.pageStart).toBe(33); // 20 raw + 13 raw
    expect(state.contentData).toHaveLength(31); // 19 unique + 12 unique
    expect(state.hasMore).toBe(false);
    expect(
      state.contentData.filter((i) => i.title === "Item-1").map((i) => `${i.year}:${i.poster}`)
    ).toEqual([
      "2024:https://img.example.com/Item-1.jpg",
      "2024:https://img.example.com/Item-1-other-movie.jpg",
      "1999:p-remake",
    ]);
  });

  it("sets hasMore=false on short page (< 20) and stops preloading", async () => {
    const categories = useHomeStore.getState().categories;
    const movieTop = categories[5];

    (api.getDoubanData as jest.Mock).mockResolvedValueOnce({
      code: 200,
      message: "ok",
      list: makePage("Short", 0, 19),
    });

    useHomeStore.getState().selectCategory(movieTop);
    await flushAsync();

    expect(api.getDoubanData).toHaveBeenCalledTimes(1);
    expect(useHomeStore.getState().contentData).toHaveLength(19);
    expect(useHomeStore.getState().hasMore).toBe(false);
  });

  it("preserves contentData and skips error screen on append failure, allowing retry", async () => {
    const categories = useHomeStore.getState().categories;
    const hotTv = categories[1];

    (api.getDoubanData as jest.Mock)
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Keep", 0, 20) })
      .mockRejectedValueOnce(new Error("Network error")) // preload fails
      .mockRejectedValueOnce(new Error("timeout")) // manual loadMore fails
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Retry", 20, 5) }); // retry succeeds

    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();

    expect(useHomeStore.getState().contentData).toHaveLength(20);
    expect(useHomeStore.getState().error).toBeNull();
    expect(useHomeStore.getState().hasMore).toBe(true);

    // Non-silent append failure still preserves data & does not set error
    await useHomeStore.getState().loadMoreData();
    expect(useHomeStore.getState().contentData).toHaveLength(20);
    expect(useHomeStore.getState().error).toBeNull();
    expect(useHomeStore.getState().loadingMore).toBe(false);

    // Retry succeeds and appends
    await useHomeStore.getState().loadMoreData();
    expect(useHomeStore.getState().contentData).toHaveLength(25);
    expect(useHomeStore.getState().pageStart).toBe(25);
    expect(useHomeStore.getState().hasMore).toBe(false);
    expect(useHomeStore.getState().error).toBeNull();
  });

  it("sets error on initial load failure when no contentData exists", async () => {
    const categories = useHomeStore.getState().categories;
    const hotTv = categories[1];

    (api.getDoubanData as jest.Mock).mockRejectedValueOnce(new Error("Network error"));

    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();

    expect(useHomeStore.getState().contentData).toEqual([]);
    expect(useHomeStore.getState().error).toBe("网络连接失败，请检查网络连接");
    expect(useHomeStore.getState().loading).toBe(false);
  });

  it("skips silent record refresh when another request is already in flight", async () => {
    const deferred = createDeferred<Record<string, any>>();
    (PlayRecordManager.getAll as jest.Mock).mockReturnValueOnce(deferred.promise);

    const first = useHomeStore.getState().loadMoreData({ silent: true });
    const second = useHomeStore.getState().loadMoreData({ silent: true });
    expect(PlayRecordManager.getAll).toHaveBeenCalledTimes(1);

    deferred.resolve({});
    await Promise.all([first, second]);
  });

  it("does not advance cached pageStart past 60 when append exceeds cache cap", async () => {
    const categories = useHomeStore.getState().categories;
    const hotTv = categories[1];
    const movieTop = categories[5];

    // Page 0: 20, Page 1: 20 (with 2 dupes -> 38 unique, raw 40), Page 2: 20 (unique 58, raw 60)
    const p0 = makePage("Cap", 0, 20);
    const p1 = [
      ...makePage("Cap", 0, 2), // 2 dupes
      ...makePage("Cap", 20, 18),
    ];
    const p2 = makePage("Cap", 38, 20);
    const p3 = makePage("Cap", 58, 20); // exceeds 60 unique -> cache capped at 60, cached pageStart stays 60

    (api.getDoubanData as jest.Mock)
      .mockResolvedValueOnce({ code: 200, message: "ok", list: p0 })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: p1 })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: p2 })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: p3 })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Top", 0, 5) });

    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();

    // Preload stopped after p3 pushed unique count to 78 (>= 60)
    expect(useHomeStore.getState().contentData).toHaveLength(78);
    expect(useHomeStore.getState().pageStart).toBe(80);

    // Switch away and back: cache holds 60 items and pageStart stays 60 (not 80)
    useHomeStore.getState().selectCategory(movieTop);
    await flushAsync();
    useHomeStore.getState().selectCategory(hotTv);
    expect(useHomeStore.getState().contentData).toHaveLength(60);
    expect(useHomeStore.getState().pageStart).toBe(60);
  });

  it("uses explicit result.hasMore=true even when recommends returns 19 items and advances pageStart by raw count", async () => {
    const categories = useHomeStore.getState().categories;
    const actionMovie = { ...categories[3], tag: "动作" }; // 电影 -> 动作

    (api.getDoubanData as jest.Mock)
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Act", 0, 19), hasMore: true })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Act", 19, 19), hasMore: true })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Act", 38, 10), hasMore: false });

    useHomeStore.getState().selectCategory(actionMovie);
    await flushAsync();

    expect(api.getDoubanData).toHaveBeenCalledTimes(3);
    expect(api.getDoubanData).toHaveBeenNthCalledWith(1, "movie", "动作", 20, 0);
    expect(api.getDoubanData).toHaveBeenNthCalledWith(2, "movie", "动作", 20, 19);
    expect(api.getDoubanData).toHaveBeenNthCalledWith(3, "movie", "动作", 20, 38);
    expect(useHomeStore.getState().contentData).toHaveLength(48);
    expect(useHomeStore.getState().pageStart).toBe(48);
    expect(useHomeStore.getState().hasMore).toBe(false);
  });

  it("honors explicit result.hasMore=false even when 20 items are returned", async () => {
    const categories = useHomeStore.getState().categories;
    const tvAnime = { ...categories[2], tag: "动画" };

    (api.getDoubanData as jest.Mock).mockResolvedValueOnce({
      code: 200,
      message: "ok",
      list: makePage("Anime", 0, 20),
      hasMore: false,
    });

    useHomeStore.getState().selectCategory(tvAnime);
    await flushAsync();

    expect(api.getDoubanData).toHaveBeenCalledTimes(1);
    expect(useHomeStore.getState().contentData).toHaveLength(20);
    expect(useHomeStore.getState().hasMore).toBe(false);
  });

  it("does not cache empty pageStart=0 results and re-fetches on retry or switch back", async () => {
    const categories = useHomeStore.getState().categories;
    const actionMovie = { ...categories[3], tag: "动作" };
    const movieTop = categories[5];

    (api.getDoubanData as jest.Mock)
      .mockResolvedValueOnce({ code: 200, message: "ok", list: [], hasMore: false })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Top", 0, 5) })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Act", 0, 10), hasMore: false });

    useHomeStore.getState().selectCategory(actionMovie);
    await flushAsync();
    expect(useHomeStore.getState().contentData).toEqual([]);
    expect(useHomeStore.getState().hasMore).toBe(false);
    expect(useHomeStore.getState().error).toBeNull();
    expect(api.getDoubanData).toHaveBeenNthCalledWith(1, "movie", "动作", 20, 0);

    // Switch away and back: empty result must not be served from cache
    useHomeStore.getState().selectCategory(movieTop);
    await flushAsync();
    useHomeStore.getState().selectCategory(actionMovie);
    await flushAsync();

    expect(api.getDoubanData).toHaveBeenNthCalledWith(3, "movie", "动作", 20, 0);
    expect(useHomeStore.getState().contentData).toHaveLength(10);
    expect(useHomeStore.getState().hasMore).toBe(false);
  });

  it("re-fetches via fetchInitialData after an empty pageStart=0 result instead of returning empty cache", async () => {
    const categories = useHomeStore.getState().categories;
    const actionMovie = { ...categories[3], tag: "动作" };

    (api.getDoubanData as jest.Mock)
      .mockResolvedValueOnce({ code: 200, message: "ok", list: [], hasMore: false })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("RetryAct", 0, 8), hasMore: false });

    useHomeStore.getState().selectCategory(actionMovie);
    await flushAsync();
    expect(useHomeStore.getState().contentData).toEqual([]);

    await useHomeStore.getState().fetchInitialData();
    expect(api.getDoubanData).toHaveBeenCalledTimes(2);
    expect(useHomeStore.getState().contentData).toHaveLength(8);
    expect(useHomeStore.getState().contentData[0].title).toBe("RetryAct-0");
  });

  it("defines expanded v11 categories with expected counts, no duplicates, and key tags", () => {
    const categories = useHomeStore.getState().categories;
    const tvCategory = categories.find((c) => c.title === "电视剧");
    const movieCategory = categories.find((c) => c.title === "电影");

    expect(tvCategory?.tags).toBeDefined();
    expect(movieCategory?.tags).toBeDefined();

    const tvTags = tvCategory!.tags!;
    const movieTags = movieCategory!.tags!;

    expect(tvTags).toHaveLength(35);
    expect(movieTags).toHaveLength(45);
    expect(new Set(tvTags).size).toBe(tvTags.length);
    expect(new Set(movieTags).size).toBe(movieTags.length);

    expect(tvTags).toContain("灾难");
    expect(movieTags).toContain("灾难");
    expect(tvTags).toContain("美剧");
    expect(tvTags[1]).toBe("美剧");

    expect(tvTags).not.toContain("儿童");
    for (const excluded of ["情色", "都市", "农村", "谍战", "警匪", "黑帮", "怪兽", "末日", "治愈", "文艺"]) {
      expect(tvTags).not.toContain(excluded);
      expect(movieTags).not.toContain(excluded);
    }
  });

  it("includes normalized apiBaseUrl in getHomeCacheKey and isolates cache across server switches", async () => {
    const categories = useHomeStore.getState().categories;
    const hotTv = categories[1];

    expect(getHomeCacheKey(hotTv, "https://server-a.example.com/")).toBe(
      getHomeCacheKey(hotTv, "https://server-a.example.com")
    );
    expect(getHomeCacheKey(hotTv, "https://server-a.example.com")).not.toBe(
      getHomeCacheKey(hotTv, "https://server-b.example.com")
    );

    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      apiBaseUrl: "https://server-a.example.com",
    });
    (api.getDoubanData as jest.Mock)
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("ServerA", 0, 5), hasMore: false })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("ServerB", 0, 6), hasMore: false });

    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();
    expect(useHomeStore.getState().contentData[0].title).toBe("ServerA-0");
    expect(api.getDoubanData).toHaveBeenCalledTimes(1);

    // Switch server URL: must NOT hit ServerA's cache
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      apiBaseUrl: "https://server-b.example.com",
    });
    await useHomeStore.getState().fetchInitialData();
    expect(api.getDoubanData).toHaveBeenCalledTimes(2);
    expect(useHomeStore.getState().contentData[0].title).toBe("ServerB-0");
    expect(useHomeStore.getState().contentData).toHaveLength(6);
  });

  it("retries when re-pressing the already-selected category in error or empty state", async () => {
    const categories = useHomeStore.getState().categories;
    const hotTv = categories[1];

    (api.getDoubanData as jest.Mock)
      .mockRejectedValueOnce(new Error("Network error"))
      .mockResolvedValueOnce({ code: 200, message: "ok", list: [], hasMore: false })
      .mockResolvedValueOnce({ code: 200, message: "ok", list: makePage("Recovered", 0, 4), hasMore: false });

    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();
    expect(useHomeStore.getState().error).toBe("网络连接失败，请检查网络连接");

    // Re-pressing same category on error triggers retry
    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();
    expect(api.getDoubanData).toHaveBeenCalledTimes(2);
    expect(useHomeStore.getState().error).toBeNull();
    expect(useHomeStore.getState().contentData).toEqual([]);

    // Re-pressing same category on empty state triggers retry
    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();
    expect(api.getDoubanData).toHaveBeenCalledTimes(3);
    expect(useHomeStore.getState().contentData).toHaveLength(4);

    // Re-pressing same category when healthy with data is a no-op
    useHomeStore.getState().selectCategory(hotTv);
    await flushAsync();
    expect(api.getDoubanData).toHaveBeenCalledTimes(3);
  });

  it("normalizes container category to default first tag and stops loading cleanly when server is unconfigured", async () => {
    const categories = useHomeStore.getState().categories;
    const tvCategory = categories[2]; // 电视剧 (has tags, no tag)

    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      apiBaseUrl: "",
    });
    useHomeStore.setState({ loading: true });

    useHomeStore.getState().selectCategory(tvCategory);
    await flushAsync();

    expect(useHomeStore.getState().selectedCategory.tag).toBe(tvCategory.tags![0]);
    expect(useHomeStore.getState().loading).toBe(false);
    expect(api.getDoubanData).not.toHaveBeenCalled();
  });
});
