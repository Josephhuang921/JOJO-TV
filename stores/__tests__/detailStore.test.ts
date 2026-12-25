const mockStorage = new Map<string, string>();

jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      mockStorage.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      mockStorage.delete(key);
    }),
  },
}));

jest.mock("@/services/api", () => {
  const actual = jest.requireActual("@/services/api");
  return {
    ...actual,
    api: {
      searchVideo: jest.fn(async () => ({ results: [] })),
      searchVideos: jest.fn(async () => ({ results: [] })),
      getResources: jest.fn(async () => []),
    },
  };
});

jest.mock("@/services/m3u8", () => ({
  getResolutionFromM3U8: jest.fn(async () => null),
}));

jest.mock("@/stores/settingsStore", () => ({
  useSettingsStore: {
    getState: jest.fn(() => ({
      videoSource: { enabledAll: true, sources: {} },
    })),
  },
}));

jest.mock("@/services/storage", () => ({
  FavoriteManager: {
    isFavorited: jest.fn(async () => false),
    toggle: jest.fn(async () => true),
  },
}));

import { api, normalizeTitleForMatch } from "@/services/api";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  _resetSourceHealthMemoryCache,
  recordSourceFailure,
  recordSourceSuccess,
} from "@/services/sourceHealth";
import useDetailStore, {
  EXPANDED_SEARCH_MAX_VARIANTS,
  EXPANDED_SEARCH_TIMEOUT_MS,
  FAILED_SOURCE_ACTIVE_TTL_MS,
  SOURCE_SEARCH_CONCURRENCY,
  classifySourceSearchError,
  formatSourceSearchErrorMessage,
  getSourceFailureStatus,
  parseResolutionHeight,
} from "../detailStore";

describe("detailStore A2", () => {
  beforeEach(() => {
    mockStorage.clear();
    _resetSourceHealthMemoryCache();
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      videoSource: { enabledAll: true, sources: {} },
      adFilterEnabled: false,
      sourceHealthSortingEnabled: true,
    });
  });

  it("resets failedSources when init() starts for a new title", async () => {
    useDetailStore.getState().markSourceAsFailed("badSrc", "timeout");
    expect(useDetailStore.getState().failedSources.has("badSrc")).toBe(true);

    await useDetailStore.getState().init("新電影");

    expect(useDetailStore.getState().failedSources.size).toBe(0);
    expect(useDetailStore.getState().failedSources.has("badSrc")).toBe(false);
  });

  it("prioritizes ad-filter friendly sources in getNextAvailableSource only when adFilterEnabled is true", () => {
    const base = {
      id: 1,
      title: "狂飆",
      poster: "",
      year: "2023",
      episodes: ["https://example.com/ep1.m3u8"],
    };
    useDetailStore.setState({
      searchResults: [
        { ...base, source: "cur", source_name: "目前來源", resolution: "1080p" },
        { ...base, source: "dytt", source_name: "电影天堂", resolution: "1080p" },
        { ...base, source: "lzi", source_name: "量子资源", resolution: "720p" },
      ],
      failedSources: new Set(),
    });

    // Disabled -> resolution order keeps 1080p source first
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      videoSource: { enabledAll: true, sources: {} },
      adFilterEnabled: false,
    });
    expect(useDetailStore.getState().getNextAvailableSource("cur", 0)?.source).toBe("dytt");

    // Enabled -> ad-filter friendly source (量子) comes first even with lower resolution
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      videoSource: { enabledAll: true, sources: {} },
      adFilterEnabled: true,
    });
    expect(useDetailStore.getState().getNextAvailableSource("cur", 0)?.source).toBe("lzi");
  });

  it("orders getNextAvailableSource by friendly tier > health bucket > resolution > original index", async () => {
    const now = Date.now();
    // "fastHealthy" has high health (score 100), lower resolution (720p)
    for (let i = 0; i < 4; i++) {
      await recordSourceSuccess("fastHealthy", "來源甲", 1500, now);
    }
    // "slowBad" has low health (score ~15), higher resolution (1080p)
    for (let i = 0; i < 4; i++) {
      await recordSourceFailure("slowBad", "來源乙", "ssl", now);
    }
    // "lziBad" is ad-filter friendly but low health
    for (let i = 0; i < 4; i++) {
      await recordSourceFailure("lziBad", "量子資源", "network", now);
    }

    const base = {
      id: 1,
      title: "測試片",
      poster: "",
      year: "2026",
      episodes: ["https://example.com/ep1.m3u8"],
    };
    useDetailStore.setState({
      searchResults: [
        { ...base, source: "cur", source_name: "目前", resolution: "1080p" },
        { ...base, source: "slowBad", source_name: "來源乙", resolution: "1080p" },
        { ...base, source: "fastHealthy", source_name: "來源甲", resolution: "720p" },
        { ...base, source: "lziBad", source_name: "量子資源", resolution: "480p" },
      ],
      failedSources: new Set(),
    });

    // adFilter off, health on -> health beats resolution
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      videoSource: { enabledAll: true, sources: {} },
      adFilterEnabled: false,
      sourceHealthSortingEnabled: true,
    });
    expect(useDetailStore.getState().getNextAvailableSource("cur", 0)?.source).toBe("fastHealthy");

    // adFilter on, health on -> friendly tier beats health
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      videoSource: { enabledAll: true, sources: {} },
      adFilterEnabled: true,
      sourceHealthSortingEnabled: true,
    });
    expect(useDetailStore.getState().getNextAvailableSource("cur", 0)?.source).toBe("lziBad");

    // adFilter off, health off -> falls back to resolution order
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      videoSource: { enabledAll: true, sources: {} },
      adFilterEnabled: false,
      sourceHealthSortingEnabled: false,
    });
    expect(useDetailStore.getState().getNextAvailableSource("cur", 0)?.source).toBe("slowBad");
  });

  it("awaits loadSourceHealth before first-round sorting on cold start", async () => {
    const now = Date.now();
    // Seed AsyncStorage directly while memory cache is cold
    mockStorage.set(
      "sourceHealth:v1",
      JSON.stringify({
        badSrc: {
          source: "badSrc",
          sourceName: "壞源",
          success: 0,
          failure: 5,
          sslFailure: 5,
          networkFailure: 0,
          otherFailure: 0,
          totalLatencyMs: 0,
          latencySamples: 0,
          lastSuccessAt: null,
          lastFailureAt: now,
          updatedAt: now,
        },
        goodSrc: {
          source: "goodSrc",
          sourceName: "好源",
          success: 5,
          failure: 0,
          sslFailure: 0,
          networkFailure: 0,
          otherFailure: 0,
          totalLatencyMs: 5000,
          latencySamples: 5,
          lastSuccessAt: now,
          lastFailureAt: null,
          updatedAt: now,
        },
      })
    );
    _resetSourceHealthMemoryCache();

    (api.getResources as jest.Mock).mockResolvedValueOnce([
      { key: "badSrc", name: "壞源" },
      { key: "goodSrc", name: "好源" },
    ]);
    (api.searchVideo as jest.Mock)
      .mockResolvedValueOnce({
        results: [
          {
            id: 1,
            source: "badSrc",
            source_name: "壞源",
            title: "冷啟動片",
            poster: "",
            year: "2026",
            episodes: ["https://example.com/bad.m3u8"],
          },
          {
            id: 2,
            source: "goodSrc",
            source_name: "好源",
            title: "冷啟動片",
            poster: "",
            year: "2026",
            episodes: ["https://example.com/good.m3u8"],
          },
        ],
      })
      .mockResolvedValueOnce({ results: [] });

    await useDetailStore.getState().init("冷啟動片");

    expect(useDetailStore.getState().searchResults.map((r) => r.source)).toEqual([
      "goodSrc",
      "badSrc",
    ]);
    expect(useDetailStore.getState().detail?.source).toBe("goodSrc");
  });

  it("setDetail degrades isFavorited cleanly to false when FavoriteManager.isFavorited throws and guards stale responses", async () => {
    const detailA = {
      id: 1,
      source: "srcA",
      source_name: "來源A",
      title: "片A",
      poster: "",
      year: "2026",
      episodes: ["https://example.com/a.m3u8"],
    };
    const detailB = {
      id: 2,
      source: "srcB",
      source_name: "來源B",
      title: "片B",
      poster: "",
      year: "2026",
      episodes: ["https://example.com/b.m3u8"],
    };

    const { FavoriteManager } = require("@/services/storage");
    useDetailStore.setState({ detail: detailA, isFavorited: true });

    // Favorite lookup rejects -> must NOT throw, must update detail and reset isFavorited to false
    (FavoriteManager.isFavorited as jest.Mock).mockRejectedValueOnce(new Error("storage read failed"));
    await expect(useDetailStore.getState().setDetail(detailB)).resolves.toBeUndefined();
    expect(useDetailStore.getState().detail?.source).toBe("srcB");
    expect(useDetailStore.getState().isFavorited).toBe(false);

    // Out-of-order favorite response for detailA must not overwrite detailB's favorite status
    let resolveSlowFav!: (v: boolean) => void;
    (FavoriteManager.isFavorited as jest.Mock)
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            resolveSlowFav = resolve;
          })
      )
      .mockResolvedValueOnce(false);

    const pA = useDetailStore.getState().setDetail(detailA);
    const pB = useDetailStore.getState().setDetail(detailB);
    await pB;
    resolveSlowFav(true);
    await pA;

    expect(useDetailStore.getState().detail?.source).toBe("srcB");
    expect(useDetailStore.getState().isFavorited).toBe(false);
  });

  it("updates default detail to follow health sorting until user manually selects a source (isDetailUserSelected)", async () => {
    const now = Date.now();
    for (let i = 0; i < 4; i++) {
      await recordSourceFailure("slowBad", "慢壞源", "network", now);
      await recordSourceSuccess("fastGood", "好源", 1200, now);
    }

    let resolveSecond!: (val: { results: any[] }) => void;
    (api.getResources as jest.Mock).mockResolvedValueOnce([
      { key: "slowBad", name: "慢壞源" },
      { key: "fastGood", name: "好源" },
    ]);
    (api.searchVideo as jest.Mock)
      .mockResolvedValueOnce({
        results: [
          {
            id: 1,
            source: "slowBad",
            source_name: "慢壞源",
            title: "跟隨健康片",
            poster: "",
            year: "2026",
            episodes: ["https://example.com/bad.m3u8"],
          },
        ],
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );

    const initPromise = useDetailStore.getState().init("跟隨健康片");
    // Flush async microtasks so first (unhealthy) source lands first
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useDetailStore.getState().detail?.source).toBe("slowBad");
    expect(useDetailStore.getState().isDetailUserSelected).toBe(false);

    // Second (healthier) source arrives -> default detail automatically switches to fastGood
    resolveSecond({
      results: [
        {
          id: 2,
          source: "fastGood",
          source_name: "好源",
          title: "跟隨健康片",
          poster: "",
          year: "2026",
          episodes: ["https://example.com/good.m3u8"],
        },
      ],
    });
    await initPromise;
    expect(useDetailStore.getState().detail?.source).toBe("fastGood");
    expect(useDetailStore.getState().isDetailUserSelected).toBe(false);

    // Now test user manual selection: once user picks slowBad, late healthier arrival must NOT overwrite
    let resolveLateGood!: (val: { results: any[] }) => void;
    (api.getResources as jest.Mock).mockResolvedValueOnce([
      { key: "slowBad", name: "慢壞源" },
      { key: "fastGood", name: "好源" },
    ]);
    (api.searchVideo as jest.Mock)
      .mockResolvedValueOnce({
        results: [
          {
            id: 1,
            source: "slowBad",
            source_name: "慢壞源",
            title: "手動鎖定片",
            poster: "",
            year: "2026",
            episodes: ["https://example.com/bad.m3u8"],
          },
        ],
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveLateGood = resolve;
          })
      );

    const initPromise2 = useDetailStore.getState().init("手動鎖定片");
    await new Promise((resolve) => setTimeout(resolve, 0));
    // User explicitly clicks slowBad
    await useDetailStore.getState().setDetail(useDetailStore.getState().searchResults[0]);
    expect(useDetailStore.getState().isDetailUserSelected).toBe(true);

    // Healthier source arrives later -> searchResults sorts fastGood first, but detail stays slowBad!
    resolveLateGood({
      results: [
        {
          id: 2,
          source: "fastGood",
          source_name: "好源",
          title: "手動鎖定片",
          poster: "",
          year: "2026",
          episodes: ["https://example.com/good.m3u8"],
        },
      ],
    });
    await initPromise2;
    expect(useDetailStore.getState().searchResults.map((r) => r.source)).toEqual([
      "fastGood",
      "slowBad",
    ]);
    expect(useDetailStore.getState().detail?.source).toBe("slowBad");
  });

  it("parses numeric resolution heights including 2160/4K, 1440/2K, 608p, 540p and sorts accurately", () => {
    expect(parseResolutionHeight("4K")).toBe(2160);
    expect(parseResolutionHeight("2160p")).toBe(2160);
    expect(parseResolutionHeight("3840x2160")).toBe(2160);
    expect(parseResolutionHeight("2K")).toBe(1440);
    expect(parseResolutionHeight("1440p")).toBe(1440);
    expect(parseResolutionHeight("1080p")).toBe(1080);
    expect(parseResolutionHeight("720p")).toBe(720);
    expect(parseResolutionHeight("608p")).toBe(608);
    expect(parseResolutionHeight("540p")).toBe(540);
    expect(parseResolutionHeight("480p")).toBe(480);
    expect(parseResolutionHeight("360p")).toBe(360);
    expect(parseResolutionHeight(null)).toBe(0);

    // Verify full ordering in getNextAvailableSource when adFilter & health are off
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      videoSource: { enabledAll: true, sources: {} },
      adFilterEnabled: false,
      sourceHealthSortingEnabled: false,
    });
    const base = {
      id: 1,
      title: "解析度排序測試",
      poster: "",
      year: "2026",
      episodes: ["https://example.com/ep1.m3u8"],
    };
    const resolutions = ["360p", "540p", "608p", "720p", "1080p", "1440p", "2160p"];
    useDetailStore.setState({
      searchResults: [
        { ...base, source: "cur", source_name: "目前", resolution: "1080p" },
        ...resolutions.map((res, idx) => ({
          ...base,
          source: `s_${res}`,
          source_name: `來源_${idx}`,
          resolution: res,
        })),
      ],
      failedSources: new Set(),
      failedSourceDetails: {},
    });

    // Pick sequentially by marking each top choice failed -> must descend 2160 > 1440 > 1080 > 720 > 608 > 540 > 360
    const picked: string[] = [];
    for (let i = 0; i < resolutions.length; i++) {
      const next = useDetailStore.getState().getNextAvailableSource("cur", 0);
      expect(next).not.toBeNull();
      picked.push(next!.resolution!);
      useDetailStore.getState().markSourceAsFailed(next!.source, "test");
    }
    expect(picked).toEqual(["2160p", "1440p", "1080p", "720p", "608p", "540p", "360p"]);
  });

  it("tracks failedSources metadata, expires active failure to stale ('曾失敗') after 10 min, and clears on clearFailedSource", () => {
    const t0 = Date.UTC(2026, 11, 24, 12, 0, 0);
    const base = {
      id: 1,
      title: "失效時效測試",
      poster: "",
      year: "2026",
      episodes: ["https://example.com/ep1.m3u8"],
    };
    useDetailStore.setState({
      searchResults: [
        { ...base, source: "cur", source_name: "目前", resolution: "1080p" },
        { ...base, source: "ffzy", source_name: "非凡影視", resolution: "1080p" },
        { ...base, source: "lzi", source_name: "量子資源", resolution: "608p" },
      ],
      failedSources: new Set(),
      failedSourceDetails: {},
    });

    // Mark ffzy failed at t0
    useDetailStore.getState().markSourceAsFailed("ffzy", "ssl error", t0);
    expect(useDetailStore.getState().failedSourceDetails.ffzy).toEqual({
      source: "ffzy",
      failedAt: t0,
      reason: "ssl error",
    });
    expect(
      getSourceFailureStatus(
        "ffzy",
        useDetailStore.getState().failedSources,
        useDetailStore.getState().failedSourceDetails,
        t0 + FAILED_SOURCE_ACTIVE_TTL_MS - 1
      )
    ).toBe("active");

    // Within 10 min: active failure skipped -> picks lzi
    expect(
      useDetailStore.getState().getNextAvailableSource("cur", 0, t0 + 60_000)?.source
    ).toBe("lzi");

    // After 10 min: ffzy becomes "stale" ("曾失敗"); fresh lzi is still preferred over stale ffzy
    const tExpired = t0 + FAILED_SOURCE_ACTIVE_TTL_MS;
    expect(
      getSourceFailureStatus(
        "ffzy",
        useDetailStore.getState().failedSources,
        useDetailStore.getState().failedSourceDetails,
        tExpired
      )
    ).toBe("stale");
    expect(useDetailStore.getState().getNextAvailableSource("cur", 0, tExpired)?.source).toBe(
      "lzi"
    );

    // If lzi now fails actively at tExpired, stale ffzy CAN be reconsidered by auto-switch!
    useDetailStore.getState().markSourceAsFailed("lzi", "network error", tExpired);
    expect(useDetailStore.getState().getNextAvailableSource("cur", 0, tExpired)?.source).toBe(
      "ffzy"
    );

    // clearFailedSource removes both Set entry and metadata
    useDetailStore.getState().clearFailedSource("ffzy");
    expect(useDetailStore.getState().failedSources.has("ffzy")).toBe(false);
    expect(useDetailStore.getState().failedSourceDetails.ffzy).toBeUndefined();
    expect(
      getSourceFailureStatus(
        "ffzy",
        useDetailStore.getState().failedSources,
        useDetailStore.getState().failedSourceDetails,
        tExpired
      )
    ).toBeNull();
  });
});

describe("detailStore v26 source aggregation", () => {
  beforeEach(() => {
    mockStorage.clear();
    _resetSourceHealthMemoryCache();
    jest.clearAllMocks();
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      videoSource: { enabledAll: true, sources: {} },
      adFilterEnabled: false,
      sourceHealthSortingEnabled: true,
    });
  });

  it("merges late-arriving background sources without overwriting manually selected source", async () => {
    let resolveBg!: (val: { results: any[] }) => void;

    (api.searchVideo as jest.Mock).mockResolvedValueOnce({
      results: [
        {
          id: 10,
          source: "pref",
          source_name: "偏好來源",
          title: "大明王朝",
          poster: "",
          year: "2007",
          episodes: ["https://example.com/pref-1.m3u8"],
        },
      ],
    });
    (api.searchVideos as jest.Mock).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBg = resolve;
        })
    );

    await useDetailStore.getState().init("大明王朝", "pref", "10");

    // Preferred source is immediately playable without waiting for background merge
    expect(useDetailStore.getState().loading).toBe(false);
    expect(useDetailStore.getState().allSourcesLoaded).toBe(false);
    expect(useDetailStore.getState().detail?.source).toBe("pref");

    // User explicitly locks selection to pref
    await useDetailStore.getState().setDetail(useDetailStore.getState().detail!, {
      userSelected: true,
    });

    // Late background search returns another source (with minor fullwidth whitespace/colon diff)
    resolveBg({
      results: [
        {
          id: 20,
          source: "lateSrc",
          source_name: "後到來源",
          title: "  大明王朝 ",
          poster: "",
          year: "2007",
          episodes: ["https://example.com/late-1.m3u8"],
        },
      ],
    });

    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(useDetailStore.getState().allSourcesLoaded).toBe(true);
    expect(useDetailStore.getState().searchResults.map((r) => r.source)).toEqual(
      expect.arrayContaining(["pref", "lateSrc"])
    );
    // Manual selection must NOT be overwritten by late arrival
    expect(useDetailStore.getState().detail?.source).toBe("pref");
    expect(useDetailStore.getState().error).toBeNull();
  });

  it("keeps available sources when some sources time out or fail", async () => {
    (api.getResources as jest.Mock).mockResolvedValueOnce([
      { key: "okSrc", name: "正常源" },
      { key: "timeoutSrc", name: "逾時源" },
      { key: "netErrSrc", name: "錯誤源" },
    ]);
    (api.searchVideo as jest.Mock).mockImplementation(async (_q: string, key: string) => {
      if (key === "okSrc") {
        return {
          results: [
            {
              id: 1,
              source: "okSrc",
              source_name: "正常源",
              title: "繁花",
              poster: "",
              year: "2023",
              episodes: ["https://example.com/ok.m3u8"],
            },
          ],
        };
      }
      if (key === "timeoutSrc") {
        const err = new Error("Request timed out");
        err.name = "TimeoutError";
        throw err;
      }
      throw new TypeError("Network request failed");
    });

    await useDetailStore.getState().init("繁花");

    const state = useDetailStore.getState();
    expect(state.error).toBeNull();
    expect(state.errorReason).toBeNull();
    expect(state.searchResults.map((r) => r.source)).toEqual(["okSrc"]);
    expect(state.detail?.source).toBe("okSrc");
    expect(state.searchStats?.succeededWithResults).toBe(1);
    expect(state.searchStats?.timedOut).toBe(1);
    expect(state.searchStats?.networkErrors).toBe(1);
  });

  it("classifies all-failed search reasons accurately (timeout, network, unauthorized, no_results, partial_error)", () => {
    expect(
      classifySourceSearchError({
        total: 0,
        succeededWithResults: 0,
        succeededEmpty: 0,
        timedOut: 0,
        networkErrors: 0,
        unauthorizedErrors: 0,
        otherErrors: 0,
      })
    ).toBe("no_enabled_sources");

    expect(
      classifySourceSearchError({
        total: 3,
        succeededWithResults: 0,
        succeededEmpty: 0,
        timedOut: 3,
        networkErrors: 0,
        unauthorizedErrors: 0,
        otherErrors: 0,
      })
    ).toBe("timeout");
    expect(formatSourceSearchErrorMessage("某片", "timeout")).toContain("逾時");

    expect(
      classifySourceSearchError({
        total: 2,
        succeededWithResults: 0,
        succeededEmpty: 0,
        timedOut: 0,
        networkErrors: 2,
        unauthorizedErrors: 0,
        otherErrors: 0,
      })
    ).toBe("network");
    expect(formatSourceSearchErrorMessage("某片", "network")).toContain("網路錯誤");

    expect(
      classifySourceSearchError({
        total: 2,
        succeededWithResults: 0,
        succeededEmpty: 1,
        timedOut: 0,
        networkErrors: 0,
        unauthorizedErrors: 1,
        otherErrors: 0,
      })
    ).toBe("unauthorized");
    expect(formatSourceSearchErrorMessage("某片", "unauthorized")).toContain("401");

    expect(
      classifySourceSearchError({
        total: 4,
        succeededWithResults: 0,
        succeededEmpty: 4,
        timedOut: 0,
        networkErrors: 0,
        unauthorizedErrors: 0,
        otherErrors: 0,
      })
    ).toBe("no_results");
    expect(
      formatSourceSearchErrorMessage("某片", "no_results", {
        total: 4,
        succeededWithResults: 0,
        succeededEmpty: 4,
        timedOut: 0,
        networkErrors: 0,
        unauthorizedErrors: 0,
        otherErrors: 0,
      })
    ).toContain("4 個");

    expect(
      classifySourceSearchError({
        total: 3,
        succeededWithResults: 0,
        succeededEmpty: 1,
        timedOut: 1,
        networkErrors: 1,
        unauthorizedErrors: 0,
        otherErrors: 0,
      })
    ).toBe("partial_error");
    expect(
      formatSourceSearchErrorMessage("某片", "partial_error", {
        total: 3,
        succeededWithResults: 0,
        succeededEmpty: 1,
        timedOut: 1,
        networkErrors: 1,
        unauthorizedErrors: 0,
        otherErrors: 0,
      })
    ).toContain("逾時 1");
  });

  it("sets classified errorReason when all sources fail during init()", async () => {
    (api.getResources as jest.Mock).mockResolvedValueOnce([
      { key: "s1", name: "來源1" },
      { key: "s2", name: "來源2" },
    ]);
    (api.searchVideo as jest.Mock).mockImplementation(async () => {
      const err = new Error("timed out");
      err.name = "TimeoutError";
      throw err;
    });

    await useDetailStore.getState().init("超時測試片");

    expect(useDetailStore.getState().searchResults).toHaveLength(0);
    expect(useDetailStore.getState().errorReason).toBe("timeout");
    expect(useDetailStore.getState().error).toContain("逾時");
  });

  it("caps concurrent per-source search requests to SOURCE_SEARCH_CONCURRENCY", async () => {
    const resources = Array.from({ length: 12 }, (_, i) => ({
      key: `src_${i}`,
      name: `來源 ${i}`,
    }));
    let active = 0;
    let maxActive = 0;

    (api.getResources as jest.Mock).mockResolvedValueOnce(resources);
    (api.searchVideo as jest.Mock).mockImplementation(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return { results: [] };
    });

    await useDetailStore.getState().init("並發測試");

    expect(maxActive).toBeLessThanOrEqual(SOURCE_SEARCH_CONCURRENCY);
    expect(maxActive).toBeGreaterThan(1);
    expect(useDetailStore.getState().errorReason).toBe("no_results");
  });

  it("normalizes title whitespace, fullwidth punctuation, and case for matching", () => {
    expect(normalizeTitleForMatch("  Re：從零開始！ ")).toBe("re:從零開始!");
    expect(normalizeTitleForMatch("RE:從零開始!")).toBe("re:從零開始!");
    expect(normalizeTitleForMatch("怪奇物語（第四季）")).toBe("怪奇物語(第四季)");
    expect(normalizeTitleForMatch("怪奇物語(第四季)")).toBe("怪奇物語(第四季)");
  });
});

describe("detailStore v26 expanded search", () => {
  beforeEach(() => {
    mockStorage.clear();
    _resetSourceHealthMemoryCache();
    jest.clearAllMocks();
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      videoSource: { enabledAll: true, sources: {} },
      adFilterEnabled: false,
      sourceHealthSortingEnabled: true,
    });
  });

  it("expands variants on no_results via aggregate search, stops once usable source is found, and clears error", async () => {
    (api.getResources as jest.Mock).mockResolvedValueOnce([{ key: "s1", name: "來源1" }]);
    (api.searchVideo as jest.Mock).mockResolvedValue({ results: [] });
    (api.searchVideos as jest.Mock).mockImplementation(async (query: string) => {
      if (query === "怪奇物語") {
        return {
          results: [
            {
              id: 101,
              source: "s1",
              source_name: "來源1",
              title: "怪奇物語",
              poster: "",
              year: "2022",
              episodes: ["https://example.com/ep1.m3u8"],
            },
          ],
        };
      }
      return { results: [] };
    });

    await useDetailStore.getState().init("怪奇物語 第四季");

    const state = useDetailStore.getState();
    expect(state.error).toBeNull();
    expect(state.errorReason).toBeNull();
    expect(state.expandedQuery).toBe("怪奇物語");
    expect(state.searchResults).toHaveLength(1);
    expect(state.detail?.source).toBe("s1");
    // Stopped immediately on first matching variant instead of burning remaining variants
    expect(api.searchVideos).toHaveBeenCalledTimes(1);
    expect(api.searchVideos).toHaveBeenCalledWith("怪奇物語", expect.anything());
  });

  it("expands via per-source searchVideo when aggregate returns empty, deduplicates, and sorts by health", async () => {
    const now = Date.now();
    for (let i = 0; i < 4; i++) {
      await recordSourceFailure("slowSrc", "慢源", "network", now);
      await recordSourceSuccess("fastSrc", "快源", 900, now);
    }

    (api.getResources as jest.Mock).mockResolvedValueOnce([
      { key: "slowSrc", name: "慢源" },
      { key: "fastSrc", name: "快源" },
    ]);
    (api.searchVideos as jest.Mock).mockResolvedValue({ results: [] });
    (api.searchVideo as jest.Mock).mockImplementation(async (query: string, key: string) => {
      if (query === "庆余年") {
        return {
          results: [
            {
              id: key === "slowSrc" ? 1 : 2,
              source: key,
              source_name: key === "slowSrc" ? "慢源" : "快源",
              title: "庆余年",
              poster: "",
              year: "2019",
              episodes: [`https://example.com/${key}.m3u8`],
            },
          ],
        };
      }
      return { results: [] };
    });

    await useDetailStore.getState().init("慶餘年");

    const state = useDetailStore.getState();
    expect(state.error).toBeNull();
    expect(state.expandedQuery).toBe("庆余年");
    expect(state.searchResults.map((r) => r.source)).toEqual(["fastSrc", "slowSrc"]);
    expect(state.detail?.source).toBe("fastSrc");
    // Should only call getResources once and reuse cached list for variants
    expect(api.getResources).toHaveBeenCalledTimes(1);
  });

  it("does not expand search when failure reason is unauthorized (401), timeout, or no_enabled_sources", async () => {
    // 1. 401 unauthorized
    (api.getResources as jest.Mock).mockResolvedValueOnce([{ key: "s1", name: "來源1" }]);
    (api.searchVideo as jest.Mock).mockRejectedValueOnce(new Error("UNAUTHORIZED"));
    await useDetailStore.getState().init("慶餘年 第二季");
    expect(useDetailStore.getState().errorReason).toBe("unauthorized");
    expect(api.searchVideos).not.toHaveBeenCalled();

    // 2. timeout
    jest.clearAllMocks();
    (api.getResources as jest.Mock).mockResolvedValueOnce([{ key: "s1", name: "來源1" }]);
    (api.searchVideo as jest.Mock).mockImplementationOnce(async () => {
      const err = new Error("timed out");
      err.name = "TimeoutError";
      throw err;
    });
    await useDetailStore.getState().init("慶餘年 第二季");
    expect(useDetailStore.getState().errorReason).toBe("timeout");
    expect(api.searchVideos).not.toHaveBeenCalled();

    // 3. no_enabled_sources
    jest.clearAllMocks();
    (api.getResources as jest.Mock).mockResolvedValueOnce([]);
    await useDetailStore.getState().init("慶餘年 第二季");
    expect(useDetailStore.getState().errorReason).toBe("no_enabled_sources");
    expect(api.searchVideos).not.toHaveBeenCalled();
  });

  it("aborts variant expansion immediately if a variant returns 401 unauthorized", async () => {
    (api.getResources as jest.Mock).mockResolvedValueOnce([{ key: "s1", name: "來源1" }]);
    (api.searchVideo as jest.Mock).mockResolvedValue({ results: [] });
    (api.searchVideos as jest.Mock).mockRejectedValueOnce(new Error("UNAUTHORIZED"));

    await useDetailStore.getState().init("慶餘年 第二季（精編版）");

    expect(useDetailStore.getState().errorReason).toBe("unauthorized");
    expect(useDetailStore.getState().searchResults).toHaveLength(0);
    expect(api.searchVideos).toHaveBeenCalledTimes(1);
  });

  it("keeps searching variants when earlier variant only returns empty-episode results and merges deduplicated results", async () => {
    (api.getResources as jest.Mock).mockResolvedValueOnce([{ key: "s1", name: "來源1" }]);
    (api.searchVideo as jest.Mock).mockResolvedValue({ results: [] });
    (api.searchVideos as jest.Mock).mockImplementation(async (query: string) => {
      if (query === "慶餘年") {
        return {
          results: [
            {
              id: 1,
              source: "s1",
              source_name: "來源1",
              title: "慶餘年",
              poster: "",
              year: "2024",
              episodes: [],
            },
          ],
        };
      }
      if (query === "庆余年") {
        return {
          results: [
            {
              id: 1,
              source: "s1",
              source_name: "來源1",
              title: "庆余年",
              poster: "",
              year: "2024",
              episodes: ["https://example.com/s1-ep1.m3u8"],
            },
            {
              id: 2,
              source: "s2",
              source_name: "來源2",
              title: "庆余年",
              poster: "",
              year: "2024",
              episodes: ["https://example.com/s2-ep1.m3u8"],
            },
          ],
        };
      }
      return { results: [] };
    });

    await useDetailStore.getState().init("慶餘年 第二季（精編版）");

    const state = useDetailStore.getState();
    expect(state.error).toBeNull();
    expect(state.expandedQuery).toBe("庆余年");
    expect(state.searchResults.map((r) => r.source)).toEqual(["s1", "s2"]);
    expect(state.searchResults[0].episodes).toHaveLength(1);
    expect(state.detail?.episodes).toHaveLength(1);
  });

  it("reports no_results only after all bounded variants fail, and respects expanded timeout budget", async () => {
    (api.getResources as jest.Mock).mockResolvedValueOnce([{ key: "s1", name: "來源1" }]);
    (api.searchVideo as jest.Mock).mockResolvedValue({ results: [] });
    (api.searchVideos as jest.Mock).mockResolvedValue({ results: [] });

    await useDetailStore.getState().init("慶餘年 第二季（精編版）");

    expect(useDetailStore.getState().errorReason).toBe("no_results");
    expect(useDetailStore.getState().expandedQuery).toBeNull();
    // Original query skipped, remaining calls capped at EXPANDED_SEARCH_MAX_VARIANTS - 1
    expect((api.searchVideos as jest.Mock).mock.calls.length).toBeLessThanOrEqual(
      EXPANDED_SEARCH_MAX_VARIANTS - 1
    );

    // Timeout budget stop check
    jest.clearAllMocks();
    const realNow = Date.now;
    let fakeNow = 1_000_000;
    const nowSpy = jest.spyOn(Date, "now").mockImplementation(() => fakeNow);
    try {
      (api.getResources as jest.Mock).mockResolvedValueOnce([{ key: "s1", name: "來源1" }]);
      (api.searchVideo as jest.Mock).mockResolvedValue({ results: [] });
      (api.searchVideos as jest.Mock).mockImplementation(async () => {
        fakeNow += EXPANDED_SEARCH_TIMEOUT_MS + 1;
        return { results: [] };
      });

      await useDetailStore.getState().init("慶餘年 第二季（精編版）");

      expect(useDetailStore.getState().errorReason).toBe("no_results");
      expect(api.searchVideos).toHaveBeenCalledTimes(1);
    } finally {
      nowSpy.mockRestore();
      Date.now = realNow;
    }
  });

  it("expands variants in preferredSource fallback path when aggregate and per-source return no_results", async () => {
    (api.getResources as jest.Mock).mockResolvedValueOnce([{ key: "s1", name: "來源1" }]);
    (api.searchVideo as jest.Mock).mockResolvedValue({ results: [] });
    (api.searchVideos as jest.Mock).mockImplementation(async (query: string) => {
      if (query === "进击的巨人") {
        return {
          results: [
            {
              id: 77,
              source: "s1",
              source_name: "來源1",
              title: "进击的巨人",
              poster: "",
              year: "2023",
              episodes: ["https://example.com/aot.m3u8"],
            },
          ],
        };
      }
      return { results: [] };
    });

    await useDetailStore.getState().init("進擊的巨人", "pref", "99");

    const state = useDetailStore.getState();
    expect(state.error).toBeNull();
    expect(state.expandedQuery).toBe("进击的巨人");
    expect(state.searchResults).toHaveLength(1);
    expect(state.detail?.id).toBe(77);
  });
});
