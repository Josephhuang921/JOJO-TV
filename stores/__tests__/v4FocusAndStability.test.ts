import fs from "fs";
import path from "path";

jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

jest.mock("react-native-toast-message", () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

jest.mock("@/services/adFilterService", () => ({
  adFilterService: {
    resolvePlayableUrl: jest.fn(async (url: string) => ({ url, filtered: false })),
    isLocalFilteredUrl: jest.fn(() => false),
  },
}));

jest.mock("@/stores/settingsStore", () => ({
  useSettingsStore: {
    getState: jest.fn(() => ({ adFilterEnabled: false })),
  },
}));

import usePlayerStore, {
  selectCurrentEpisode,
  selectPlayableEpisodeUrl,
} from "../playerStore";
import { API } from "@/services/api";

const readRepoFile = (relPath: string) =>
  fs.readFileSync(path.resolve(__dirname, "../..", relPath), "utf8");

describe("JOJO v4 focus, playback stability, and crash-guard checks", () => {
  beforeEach(() => {
    usePlayerStore.getState().reset();
  });

  it("selectCurrentEpisode returns a stable object reference (prevents Zustand v5 infinite loop)", () => {
    usePlayerStore.setState({
      episodes: [
        { url: "https://example.com/ep1.m3u8", title: "第 1 集" },
        { url: "https://example.com/ep2.m3u8", title: "第 2 集" },
      ],
      currentEpisodeIndex: 0,
      resolvedEpisodeUrl: "https://example.com/ep1-resolved.m3u8",
      isResolvingAdFilter: false,
    });

    const state = usePlayerStore.getState();
    const first = selectCurrentEpisode(state);
    const second = selectCurrentEpisode(state);
    expect(Object.is(first, second)).toBe(true);

    // Primitive URL selector is also strictly stable and reflects resolvedEpisodeUrl
    expect(selectPlayableEpisodeUrl(state)).toBe("https://example.com/ep1-resolved.m3u8");
    expect(
      selectPlayableEpisodeUrl({ ...state, isResolvingAdFilter: true })
    ).toBeUndefined();
  });

  it("handlePlaybackStatusUpdate clears isLoading once playback is actively playing", () => {
    usePlayerStore.setState({
      episodes: [{ url: "https://example.com/ep1.m3u8", title: "第 1 集" }],
      currentEpisodeIndex: 0,
      isLoading: true,
      isResolvingAdFilter: false,
    });

    usePlayerStore.getState().handlePlaybackStatusUpdate({
      isLoaded: true,
      uri: "https://example.com/ep1.m3u8",
      progressUpdateIntervalMillis: 500,
      durationMillis: 100000,
      positionMillis: 500,
      shouldPlay: true,
      isPlaying: true,
      isBuffering: false,
      rate: 1,
      shouldCorrectPitch: true,
      volume: 1,
      isMuted: false,
      isLooping: false,
      didJustFinish: false,
      audioPan: 0,
    });

    expect(usePlayerStore.getState().isLoading).toBe(false);
  });

  it("api.searchVideo safely returns empty array when response.results is missing or invalid", async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: null }),
    })) as any;

    try {
      const api = new API("https://api.example.com");
      const res = await api.searchVideo("測試", "src1");
      expect(res.results).toEqual([]);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it("TvTopNav has all 5 routes, function style Pressables, explicit nextFocus chain, and no autoFocus wrapper", () => {
    const src = readRepoFile("components/TvTopNav.tsx");
    for (const label of ["首頁", "直播", "收藏", "搜尋", "設定"]) {
      expect(src).toContain(`label: "${label}"`);
    }
    expect(src).toContain("focusable={true}");
    expect(src).toContain("style={({ focused }) =>");
    expect(src).toContain("nextFocusLeft={nextFocusLeft}");
    expect(src).toContain("nextFocusRight={nextFocusRight}");
    expect(src).toContain("nextFocusUp={selfHandle}");
    expect(src).toContain("nextFocusDown={downTargetHandle}");
    expect(src).not.toContain("<TvFocusGuide");
  });

  it("non-modal pages have no trapFocusUp and no autoFocus TVFocusGuide wrappers", () => {
    for (const file of [
      "app/index.tsx",
      "app/live.tsx",
      "app/favorites.tsx",
      "app/search.tsx",
      "app/settings.tsx",
    ]) {
      const src = readRepoFile(file);
      expect(src).not.toContain("trapFocusUp");
      expect(src).not.toContain("<TvFocusGuide");
    }
  });

  it("live screen uses single-column vertical channel list and removes multi-column TV grid", () => {
    const src = readRepoFile("app/live.tsx");
    expect(src).toContain("LiveChannelRow");
    expect(src).not.toContain("TV_LIVE_GRID_COLUMNS");
    expect(src).toContain("setIsChannelListVisible(false)");
  });

  it("RemoteInputSection does not double-toggle via useTVEventHandler select", () => {
    const src = readRepoFile("components/settings/RemoteInputSection.tsx");
    expect(src).not.toContain("useTVEventHandler");
  });

  it("settings version banners display JOJO TV 改版 v27（基於 1.3.14）", () => {
    expect(readRepoFile("app/settings.tsx")).toContain("JOJO TV 改版 v27（基於 1.3.14）");
    expect(readRepoFile("components/settings/UpdateSection.tsx")).toContain(
      "JOJO TV 改版 v27（基於 1.3.14）"
    );
  });

  it("TVBox player & detail conventions: OK reveals controls without pausing, gradient bars, edge drawers, and resume badge", () => {
    const remoteSrc = readRepoFile("hooks/useTVRemoteHandler.ts");
    expect(remoteSrc).toContain("case \"select\":");
    expect(remoteSrc).not.toMatch(/case "select":\s*togglePlayPause\(\)/);

    const controlsSrc = readRepoFile("components/PlayerControls.tsx");
    expect(controlsSrc).toContain("LinearGradient");

    const epModalSrc = readRepoFile("components/EpisodeSelectionModal.tsx");
    expect(epModalSrc).toContain("justifyContent: \"flex-end\"");
    const srcModalSrc = readRepoFile("components/SourceSelectionModal.tsx");
    expect(srcModalSrc).toContain("alignItems: \"flex-end\"");

    const detailSrc = readRepoFile("app/detail.tsx");
    expect(detailSrc).toContain("PlayRecordManager.get");
    expect(detailSrc).toContain("續播第");
    expect(detailSrc).toContain("AppErrorBoundary");
  });
});
