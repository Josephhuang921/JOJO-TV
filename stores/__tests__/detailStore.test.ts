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

import { useSettingsStore } from "@/stores/settingsStore";
import useDetailStore from "../detailStore";

describe("detailStore A2", () => {
  beforeEach(() => {
    (useSettingsStore.getState as jest.Mock).mockReturnValue({
      videoSource: { enabledAll: true, sources: {} },
      adFilterEnabled: false,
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
});
