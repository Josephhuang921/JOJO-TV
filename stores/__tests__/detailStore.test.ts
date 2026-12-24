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
import useDetailStore from "../detailStore";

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
});
