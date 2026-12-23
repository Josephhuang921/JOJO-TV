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

jest.mock("@/services/storage", () => ({
  PlayRecordManager: {
    get: jest.fn(),
    save: jest.fn(),
  },
  PlayerSettingsManager: {
    get: jest.fn(),
    save: jest.fn(),
  },
  FavoriteManager: {
    isFavorited: jest.fn(async () => false),
    toggle: jest.fn(async () => true),
  },
  LastPlaybackErrorManager: {
    get: jest.fn(async () => null),
    save: jest.fn(async (e: any) => e),
    clear: jest.fn(async () => undefined),
  },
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

import { AVPlaybackStatusSuccess } from "expo-av";
import { PlayRecordManager, PlayerSettingsManager, LastPlaybackErrorManager } from "@/services/storage";
import { adFilterService } from "@/services/adFilterService";
import { useSettingsStore } from "@/stores/settingsStore";
import { MAX_AUTO_SOURCE_SWITCHES } from "@/utils/playbackWatchdog";
import { ALL_SOURCES_FAILED_MESSAGE } from "@/utils/playbackError";
import useDetailStore from "../detailStore";
import usePlayerStore from "../playerStore";

const sampleDetail = {
  id: 101,
  title: "測試影集",
  poster: "https://example.com/poster.jpg",
  source: "src1",
  source_name: "來源一",
  year: "2026",
  episodes: [
    "https://example.com/ep1.m3u8",
    "https://example.com/ep2.m3u8",
    "https://example.com/ep3.m3u8",
  ],
};

const makeLoadedStatus = (overrides: Partial<AVPlaybackStatusSuccess> = {}): AVPlaybackStatusSuccess => ({
  isLoaded: true,
  uri: "https://example.com/ep1.m3u8",
  progressUpdateIntervalMillis: 500,
  durationMillis: 100000,
  positionMillis: 30000,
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
  ...overrides,
});

describe("playerStore A1 & A2", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    (useSettingsStore.getState as jest.Mock).mockReturnValue({ adFilterEnabled: false });
    useDetailStore.setState({
      detail: sampleDetail,
      searchResults: [sampleDetail],
      sources: [{ source: "src1", source_name: "來源一", resolution: "1080p" }],
      failedSources: new Set(),
      loading: false,
      error: null,
    });
    usePlayerStore.getState().reset();
    usePlayerStore.setState({ _isRecordSaveThrottled: false });
    (PlayerSettingsManager.get as jest.Mock).mockResolvedValue(null);
  });

  afterEach(() => {
    usePlayerStore.getState().reset();
    jest.useRealTimers();
  });

  it("applies play_time only when playRecord.index matches episodeIndex + 1", async () => {
    (PlayRecordManager.get as jest.Mock).mockResolvedValue({
      index: 3,
      play_time: 720,
      total_time: 1800,
    });

    // Different episode (episode 1 = index 0) must NOT jump to episode 3's 720s
    await usePlayerStore.getState().loadVideo({
      source: "src1",
      id: "101",
      title: "測試影集",
      episodeIndex: 0,
    });
    expect(usePlayerStore.getState().initialPosition).toBe(0);

    // Matching episode (episode 3 = index 2) SHOULD apply 720s
    await usePlayerStore.getState().loadVideo({
      source: "src1",
      id: "101",
      title: "測試影集",
      episodeIndex: 2,
    });
    expect(usePlayerStore.getState().initialPosition).toBe(720000);
  });

  it("respects explicit position=0 instead of falling back to play_time", async () => {
    (PlayRecordManager.get as jest.Mock).mockResolvedValue({
      index: 2,
      play_time: 300,
      total_time: 1800,
    });

    await usePlayerStore.getState().loadVideo({
      source: "src1",
      id: "101",
      title: "測試影集",
      episodeIndex: 1,
      position: 0,
    });
    expect(usePlayerStore.getState().initialPosition).toBe(0);
  });

  it("saves previous episode progress immediately before switching in playEpisode", async () => {
    usePlayerStore.setState({
      episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
      currentEpisodeIndex: 0,
      status: makeLoadedStatus({ positionMillis: 45000, durationMillis: 120000 }),
      _isRecordSaveThrottled: true, // ensure immediate bypasses throttle
    });

    await usePlayerStore.getState().playEpisode(1);

    expect(PlayRecordManager.save).toHaveBeenCalledWith(
      "src1",
      "101",
      expect.objectContaining({
        index: 1,
        play_time: 45,
        total_time: 120,
      })
    );
    expect(usePlayerStore.getState().currentEpisodeIndex).toBe(1);
  });

  it("debounces saving progress after seek and clears timers on reset()", async () => {
    const setPositionAsync = jest.fn(async () => undefined);
    usePlayerStore.setState({
      episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
      currentEpisodeIndex: 0,
      status: makeLoadedStatus({ positionMillis: 10000, durationMillis: 120000 }),
      videoRef: { current: { setPositionAsync } } as any,
    });

    await usePlayerStore.getState().seek(20000);
    expect(setPositionAsync).toHaveBeenCalledWith(30000);
    expect(usePlayerStore.getState()._seekTimeout).toBeDefined();
    expect(usePlayerStore.getState()._seekSaveTimeout).toBeDefined();

    // Advance 1500ms: debounced save fires with seeked position
    jest.advanceTimersByTime(1500);
    expect(PlayRecordManager.save).toHaveBeenCalledWith(
      "src1",
      "101",
      expect.objectContaining({ play_time: 30 })
    );

    // Seek again, then reset before timers fire: both timers cleared, no extra save
    (PlayRecordManager.save as jest.Mock).mockClear();
    await usePlayerStore.getState().seek(20000);
    usePlayerStore.getState().reset();
    expect(usePlayerStore.getState()._seekTimeout).toBeUndefined();
    expect(usePlayerStore.getState()._seekSaveTimeout).toBeUndefined();
    expect(usePlayerStore.getState().isSeeking).toBe(false);

    jest.advanceTimersByTime(5000);
    expect(PlayRecordManager.save).not.toHaveBeenCalled();
  });

  it("prevents re-entrant double-skipping in playEpisode and handlePlaybackStatusUpdate", async () => {
    let resolveAdFilter!: (val: { url: string; filtered: boolean }) => void;
    (useSettingsStore.getState as jest.Mock).mockReturnValue({ adFilterEnabled: true });
    (adFilterService.resolvePlayableUrl as jest.Mock).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveAdFilter = resolve;
        })
    );

    usePlayerStore.setState({
      episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
      currentEpisodeIndex: 0,
      outroStartTime: 10000,
      status: makeLoadedStatus({ positionMillis: 95000, durationMillis: 100000 }),
    });

    // Two overlapping status updates past outroStartTime
    usePlayerStore.getState().handlePlaybackStatusUpdate(
      makeLoadedStatus({ positionMillis: 95000, durationMillis: 100000 })
    );
    usePlayerStore.getState().handlePlaybackStatusUpdate(
      makeLoadedStatus({ positionMillis: 96000, durationMillis: 100000 })
    );
    // Direct re-entrant playEpisode call while switching
    usePlayerStore.getState().playEpisode(2);

    expect(usePlayerStore.getState().currentEpisodeIndex).toBe(1);
    expect(usePlayerStore.getState()._isSwitchingEpisode).toBe(true);

    resolveAdFilter({ url: "https://example.com/ep2.m3u8", filtered: false });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(usePlayerStore.getState().currentEpisodeIndex).toBe(1);
    expect(usePlayerStore.getState()._isSwitchingEpisode).toBe(false);
  });

  it("clears isResolvingAdFilter in finally when resolvePlayableUrl rejects", async () => {
    (useSettingsStore.getState as jest.Mock).mockReturnValue({ adFilterEnabled: true });
    (adFilterService.resolvePlayableUrl as jest.Mock).mockRejectedValueOnce(new Error("boom"));

    const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
    usePlayerStore.setState({ episodes, currentEpisodeIndex: 0 });

    await usePlayerStore.getState()._resolveEpisodeUrl(0, episodes);

    expect(usePlayerStore.getState().isResolvingAdFilter).toBe(false);
    expect(usePlayerStore.getState().resolvedEpisodeUrl).toBe(sampleDetail.episodes[0]);
  });

  it("watchdogFallbackToOriginal switches back to raw episode URL once, resets status, and bumps playbackAttemptId", () => {
    const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
    usePlayerStore.setState({
      episodes,
      currentEpisodeIndex: 0,
      resolvedEpisodeUrl: "http://127.0.0.1:12346/adfilter/1/abc.m3u8",
      isResolvingAdFilter: false,
      isLoading: false,
      status: makeLoadedStatus({ isPlaying: false, isBuffering: true, positionMillis: 0 }),
      playbackAttemptId: 1,
    });

    const ok = usePlayerStore.getState().watchdogFallbackToOriginal("timeout");
    expect(ok).toBe(true);
    expect(usePlayerStore.getState().isResolvingAdFilter).toBe(false);
    expect(usePlayerStore.getState().resolvedEpisodeUrl).toBe(sampleDetail.episodes[0]);
    expect(usePlayerStore.getState().fallbackUsedForCurrentEpisode).toBe(true);
    expect(usePlayerStore.getState().status).toBeNull();
    expect(usePlayerStore.getState().playbackAttemptId).toBe(2);
    expect(usePlayerStore.getState().isLoading).toBe(true);
  });

  it("watchdogFallbackToOriginal on resolve_timeout cancels resolving, invalidates requestId, and bumps playbackAttemptId", () => {
    const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
    usePlayerStore.setState({
      episodes,
      currentEpisodeIndex: 0,
      resolvedEpisodeUrl: null,
      isResolvingAdFilter: true,
      _adFilterRequestId: 5,
      isLoading: false,
      status: null,
      playbackAttemptId: 3,
    });

    const ok = usePlayerStore.getState().watchdogFallbackToOriginal("resolve_timeout");
    expect(ok).toBe(true);
    expect(usePlayerStore.getState()._adFilterRequestId).toBe(6);
    expect(usePlayerStore.getState().isResolvingAdFilter).toBe(false);
    expect(usePlayerStore.getState().resolvedEpisodeUrl).toBe(sampleDetail.episodes[0]);
    expect(usePlayerStore.getState().fallbackUsedForCurrentEpisode).toBe(true);
    expect(usePlayerStore.getState().status).toBeNull();
    expect(usePlayerStore.getState().playbackAttemptId).toBe(4);
    expect(usePlayerStore.getState().isLoading).toBe(true);
  });

  it("never calls adFilterService when adFilterEnabled is false (equivalent to upstream playback path)", async () => {
    (useSettingsStore.getState as jest.Mock).mockReturnValue({ adFilterEnabled: false });
    const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
    usePlayerStore.setState({ episodes, currentEpisodeIndex: 0 });

    await usePlayerStore.getState()._resolveEpisodeUrl(0, episodes);
    expect(adFilterService.resolvePlayableUrl).not.toHaveBeenCalled();
    expect(adFilterService.isLocalFilteredUrl).not.toHaveBeenCalled();
    expect(usePlayerStore.getState().isResolvingAdFilter).toBe(false);
    expect(usePlayerStore.getState().resolvedEpisodeUrl).toBe(sampleDetail.episodes[0]);

    // Also verify handleVideoError skips adFilterService check when adFilterEnabled=false
    await usePlayerStore.getState().handleVideoError("network", "https://cdn.example.com/raw.m3u8?token=secret");
    expect(adFilterService.isLocalFilteredUrl).not.toHaveBeenCalled();
  });

  it("handleVideoError caps auto source switching at MAX=5, opens source modal, and sets friendly message", async () => {
    expect(MAX_AUTO_SOURCE_SWITCHES).toBe(5);

    const altSource = {
      ...sampleDetail,
      source: "src2",
      source_name: "來源二",
      episodes: ["https://example.com/s2-ep1.m3u8"],
    };
    useDetailStore.setState({
      detail: sampleDetail,
      searchResults: [sampleDetail, altSource],
      sources: [
        { source: "src1", source_name: "來源一", resolution: "1080p" },
        { source: "src2", source_name: "來源二", resolution: "720p" },
      ],
      failedSources: new Set(),
    });
    usePlayerStore.setState({
      episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
      currentEpisodeIndex: 0,
      autoSourceSwitchCount: MAX_AUTO_SOURCE_SWITCHES,
    });

    await usePlayerStore.getState().handleVideoError(
      "network",
      sampleDetail.episodes[0],
      "UnknownHostException: p.bvvvvvv7f.com"
    );
    expect(usePlayerStore.getState().playbackError).toBe(ALL_SOURCES_FAILED_MESSAGE);
    expect(usePlayerStore.getState().showSourceModal).toBe(true);
    expect(usePlayerStore.getState().isLoading).toBe(false);
    expect(LastPlaybackErrorManager.save).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: "video_error",
        message: expect.stringContaining("network 播放錯誤：UnknownHostException: p.bvvvvvv7f.com"),
        detail: "UnknownHostException: p.bvvvvvv7f.com",
      })
    );
  });

  it("handleVideoError preserves position > 5s on same-episode switch, ignores <= 5s, and playEpisode clears it", async () => {
    const altSource = {
      ...sampleDetail,
      source: "src2",
      source_name: "來源二",
      episodes: ["https://example.com/s2-ep1.m3u8", "https://example.com/s2-ep2.m3u8"],
    };
    useDetailStore.setState({
      detail: sampleDetail,
      searchResults: [sampleDetail, altSource],
      sources: [
        { source: "src1", source_name: "來源一", resolution: "1080p" },
        { source: "src2", source_name: "來源二", resolution: "720p" },
      ],
      failedSources: new Set(),
    });

    // Playing at 65s -> should preserve 65000ms
    usePlayerStore.setState({
      episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
      currentEpisodeIndex: 0,
      initialPosition: 0,
      status: makeLoadedStatus({ positionMillis: 65432, durationMillis: 300000 }),
      autoSourceSwitchCount: 0,
    });
    await usePlayerStore.getState().handleVideoError("ssl", sampleDetail.episodes[0], "SSLHandshakeException");
    expect(usePlayerStore.getState().initialPosition).toBe(65432);
    expect(usePlayerStore.getState().autoSourceSwitchCount).toBe(1);

    // Switching episode clears initialPosition back to 0
    await usePlayerStore.getState().playEpisode(1);
    expect(usePlayerStore.getState().initialPosition).toBe(0);

    // Fresh episode error at 3s (<= 5s) -> does not preserve
    const altSource3 = {
      ...sampleDetail,
      source: "src3",
      source_name: "來源三",
      episodes: ["https://example.com/s3-ep1.m3u8", "https://example.com/s3-ep2.m3u8"],
    };
    useDetailStore.setState({
      detail: altSource,
      searchResults: [sampleDetail, altSource, altSource3],
      failedSources: new Set(["src1"]),
    });
    usePlayerStore.setState({
      status: makeLoadedStatus({ positionMillis: 3000, durationMillis: 300000 }),
    });
    await usePlayerStore.getState().handleVideoError("network", altSource.episodes[1]);
    expect(usePlayerStore.getState().initialPosition).toBe(0);
  });

  it("handleVideoError keeps existing resume initialPosition (> 5s) when error occurs before 5s", async () => {
    const altSource = {
      ...sampleDetail,
      source: "src2",
      source_name: "來源二",
      episodes: ["https://example.com/s2-ep1.m3u8"],
    };
    useDetailStore.setState({
      detail: sampleDetail,
      searchResults: [sampleDetail, altSource],
      failedSources: new Set(),
    });
    usePlayerStore.setState({
      episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
      currentEpisodeIndex: 0,
      initialPosition: 120000,
      status: makeLoadedStatus({ positionMillis: 0, durationMillis: 300000 }),
      autoSourceSwitchCount: 0,
    });

    await usePlayerStore.getState().handleVideoError("ssl", sampleDetail.episodes[0]);
    expect(usePlayerStore.getState().initialPosition).toBe(120000);
  });

  it("handleVideoError in-flight guard prevents duplicate onError bursts from burning switch count", async () => {
    let resolveSetDetail!: () => void;
    const origSetDetail = useDetailStore.getState().setDetail;
    const altSource = {
      ...sampleDetail,
      source: "src2",
      source_name: "來源二",
      episodes: ["https://example.com/s2-ep1.m3u8"],
    };
    useDetailStore.setState({
      detail: sampleDetail,
      searchResults: [sampleDetail, altSource],
      failedSources: new Set(),
      setDetail: jest.fn(
        (d) =>
          new Promise<void>((resolve) => {
            resolveSetDetail = () => {
              useDetailStore.setState({ detail: d });
              resolve();
            };
          })
      ),
    });

    usePlayerStore.setState({
      episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
      currentEpisodeIndex: 0,
      autoSourceSwitchCount: 0,
    });

    const p1 = usePlayerStore.getState().handleVideoError("ssl", sampleDetail.episodes[0], "SSLException");
    const p2 = usePlayerStore.getState().handleVideoError("ssl", sampleDetail.episodes[0], "SSLException");
    expect(useDetailStore.getState().setDetail).toHaveBeenCalledTimes(1);

    resolveSetDetail();
    await Promise.all([p1, p2]);

    expect(usePlayerStore.getState().autoSourceSwitchCount).toBe(1);
    expect(usePlayerStore.getState()._handlingErrorKey).toBeNull();
    useDetailStore.setState({ setDetail: origSetDetail });
  });

  it("handleVideoError sanitizes token/query from rawMessage in diagnostics and does not auto-switch loop", async () => {
    useDetailStore.setState({
      detail: sampleDetail,
      searchResults: [sampleDetail], // no fallback source
      failedSources: new Set(),
    });
    usePlayerStore.setState({
      episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
      currentEpisodeIndex: 0,
      autoSourceSwitchCount: 0,
    });

    await usePlayerStore
      .getState()
      .handleVideoError(
        "ssl",
        "https://vip.ffzy-online2.com/2026/ep1.m3u8?token=TOP_SECRET",
        "SSLHandshakeException at https://vip.ffzy-online2.com/2026/seg.ts?token=INNER_SECRET"
      );

    const savedArg = (LastPlaybackErrorManager.save as jest.Mock).mock.calls[0][0];
    expect(savedArg.message).toContain("ssl 播放錯誤：SSLHandshakeException");
    expect(savedArg.message).toContain("[host:vip.ffzy-online2.com]");
    expect(savedArg.message).not.toContain("INNER_SECRET");
    expect(savedArg.message).not.toContain("TOP_SECRET");
    expect(savedArg.detail).not.toContain("INNER_SECRET");
    expect(usePlayerStore.getState().playbackError).toBe(ALL_SOURCES_FAILED_MESSAGE);
    expect(usePlayerStore.getState().showSourceModal).toBe(true);
  });

  it("records adFilterStatus when resolving with ad filter enabled and resets on switch/reset", async () => {
    (useSettingsStore.getState as jest.Mock).mockReturnValue({ adFilterEnabled: true });
    (adFilterService.resolvePlayableUrl as jest.Mock).mockResolvedValueOnce({
      url: "http://127.0.0.1:12346/adfilter/1/abc.m3u8",
      filtered: true,
      reason: "master",
      stats: {
        origBlocks: 5,
        keptBlocks: 3,
        removedBlocks: 2,
        origSegments: 100,
        keptSegments: 86,
        origDuration: 1000,
        keptDuration: 948.4,
        removedDuration: 51.6,
        hasDiscontinuity: true,
        safetyTripped: false,
        filterApplied: true,
        isLive: false,
      },
    });

    const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
    usePlayerStore.setState({ episodes, currentEpisodeIndex: 0 });

    await usePlayerStore.getState()._resolveEpisodeUrl(0, episodes);
    expect(usePlayerStore.getState().adFilterStatus).toEqual({
      filtered: true,
      removedBlocks: 2,
      reason: "master",
      episodeIndex: 0,
    });

    usePlayerStore.getState().reset();
    expect(usePlayerStore.getState().adFilterStatus).toBeNull();
  });
});
