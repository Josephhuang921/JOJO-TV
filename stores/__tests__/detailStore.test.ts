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

jest.mock("@/services/api", () => ({
  api: {
    searchVideo: jest.fn(async () => ({ results: [] })),
    searchVideos: jest.fn(async () => ({ results: [] })),
    getResources: jest.fn(async () => []),
  },
}));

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

import { api } from "@/services/api";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  _resetSourceHealthMemoryCache,
  recordSourceFailure,
  recordSourceSuccess,
} from "@/services/sourceHealth";
import useDetailStore, {
  FAILED_SOURCE_ACTIVE_TTL_MS,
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
