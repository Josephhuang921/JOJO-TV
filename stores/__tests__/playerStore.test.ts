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
    setActivePlaybackUrl: jest.fn(),
  },
}));

jest.mock("@/services/sourceHealth", () => ({
  SOURCE_HEALTH_SUCCESS_MIN_PLAY_MS: 5000,
  recordSourceFailure: jest.fn(async () => undefined),
  recordSourceSuccess: jest.fn(async () => undefined),
  getCachedSourceHealthMap: jest.fn(() => ({})),
  getHealthBucket: jest.fn(() => 10),
  loadSourceHealth: jest.fn(async () => ({})),
  sortBySourceHealth: jest.fn((list: any[]) => list),
}));

jest.mock("@/stores/settingsStore", () => ({
  useSettingsStore: {
    getState: jest.fn(() => ({ adFilterEnabled: false })),
  },
}));

import Toast from "react-native-toast-message";
import { AVPlaybackStatusSuccess } from "expo-av";
import { PlayRecordManager, PlayerSettingsManager, LastPlaybackErrorManager } from "@/services/storage";
import { adFilterService } from "@/services/adFilterService";
import { recordSourceFailure, recordSourceSuccess } from "@/services/sourceHealth";
import { useSettingsStore } from "@/stores/settingsStore";
import { AppErrorLogManager } from "@/utils/errorLog";
import * as m3u8Module from "@/services/m3u8";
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

  describe("v18 guards: generation/attempt/URI matching, fallback position, seek snapshot, error-page switch", () => {
    it("loadVideo generation guard prevents stale async completion from overwriting newer load", async () => {
      let resolveOldRecord!: (val: any) => void;
      (PlayRecordManager.get as jest.Mock)
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveOldRecord = resolve;
            })
        )
        .mockResolvedValueOnce({ index: 2, play_time: 500, total_time: 1800 });

      // Start load #1 (ep 0) - stalls at PlayRecordManager.get
      const p1 = usePlayerStore.getState().loadVideo({
        source: "src1",
        id: "101",
        title: "測試影集",
        episodeIndex: 0,
      });

      // Start load #2 (ep 1) - completes immediately
      const p2 = usePlayerStore.getState().loadVideo({
        source: "src1",
        id: "101",
        title: "測試影集",
        episodeIndex: 1,
      });
      await p2;

      expect(usePlayerStore.getState().currentEpisodeIndex).toBe(1);
      expect(usePlayerStore.getState().initialPosition).toBe(500000);

      // Now stale load #1 resolves late -> must be ignored!
      resolveOldRecord({ index: 1, play_time: 99, total_time: 1800 });
      await p1;

      expect(usePlayerStore.getState().currentEpisodeIndex).toBe(1);
      expect(usePlayerStore.getState().initialPosition).toBe(500000);
    });

    it("clears resolvedEpisodeUrl synchronously on source switch in loadVideo and handleVideoError", async () => {
      let resolveFilter!: (val: any) => void;
      (useSettingsStore.getState as jest.Mock).mockReturnValue({ adFilterEnabled: true });
      (adFilterService.resolvePlayableUrl as jest.Mock).mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveFilter = resolve;
          })
      );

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
        resolvedEpisodeUrl: "https://old-source.example.com/stale.m3u8",
      });

      const pSwitch = usePlayerStore
        .getState()
        .handleVideoError("network", "https://old-source.example.com/stale.m3u8");

      // Wait microtask for setDetail to settle and switch to begin _resolveEpisodeUrl
      await Promise.resolve();
      await Promise.resolve();
      expect(usePlayerStore.getState().resolvedEpisodeUrl).toBeNull();

      resolveFilter({ url: "https://example.com/s2-ep1.m3u8", filtered: false });
      await pSwitch;
      expect(usePlayerStore.getState().resolvedEpisodeUrl).toBe("https://example.com/s2-ep1.m3u8");
    });

    it("handleVideoError generation guard aborts stale switch if reset() occurs during setDetail", async () => {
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
          () =>
            new Promise<void>((resolve) => {
              resolveSetDetail = resolve;
            })
        ),
      });
      usePlayerStore.setState({
        episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
        currentEpisodeIndex: 0,
      });

      const pErr = usePlayerStore.getState().handleVideoError("network", sampleDetail.episodes[0]);
      // User leaves play screen while setDetail is pending
      usePlayerStore.getState().reset();
      resolveSetDetail();
      await pErr;

      // Reset state must remain clean (no stale episodes/source switch written)
      expect(usePlayerStore.getState().episodes).toEqual([]);
      expect(usePlayerStore.getState().autoSourceSwitchCount).toBe(0);
      useDetailStore.setState({ setDetail: origSetDetail });
    });

    it("ignores stale attemptId and mismatched URI in handlePlaybackStatusUpdate and handleVideoError", async () => {
      const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
      usePlayerStore.setState({
        episodes,
        currentEpisodeIndex: 0,
        resolvedEpisodeUrl: "https://example.com/ep1.m3u8",
        playbackAttemptId: 10,
        isLoading: true,
        playbackError: null,
      });

      // Stale attemptId status update -> ignored (no sourceHealth success, stays loading)
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({ uri: "https://example.com/ep1.m3u8", isPlaying: true }),
        { attemptId: 9, expectedUri: "https://example.com/ep1.m3u8" }
      );
      expect(usePlayerStore.getState().isLoading).toBe(true);
      expect(recordSourceSuccess).not.toHaveBeenCalled();

      // Mismatched URI status update from previous episode -> ignored
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({ uri: "https://example.com/old-ep.m3u8", isPlaying: true }),
        { attemptId: 10 }
      );
      expect(usePlayerStore.getState().isLoading).toBe(true);
      expect(recordSourceSuccess).not.toHaveBeenCalled();

      // Stale handleVideoError with old attemptId -> ignored (no health failure, no error)
      await usePlayerStore.getState().handleVideoError("network", "https://example.com/old-ep.m3u8", "err", {
        attemptId: 9,
      });
      expect(recordSourceFailure).not.toHaveBeenCalled();
      expect(usePlayerStore.getState().playbackError).toBeNull();

      // Active error screen must not be dismissed or record sourceHealth by a late status update
      usePlayerStore.setState({ playbackError: "載入逾時", isLoading: false });
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({ uri: "https://example.com/ep1.m3u8", isPlaying: true }),
        { attemptId: 10 }
      );
      expect(usePlayerStore.getState().playbackError).toBe("載入逾時");
      expect(recordSourceSuccess).not.toHaveBeenCalled();
    });

    it("watchdogFallbackToOriginal preserves playback position instead of resetting to 0", () => {
      const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
      usePlayerStore.setState({
        episodes,
        currentEpisodeIndex: 0,
        resolvedEpisodeUrl: "http://127.0.0.1:12346/adfilter/1/abc.m3u8",
        status: makeLoadedStatus({ positionMillis: 87654, durationMillis: 300000 }),
        initialPosition: 0,
      });

      const ok = usePlayerStore.getState().watchdogFallbackToOriginal("error");
      expect(ok).toBe(true);
      expect(usePlayerStore.getState().initialPosition).toBe(87654);
      expect(adFilterService.setActivePlaybackUrl).toHaveBeenCalledWith(null);
    });

    it("seek debounced save snapshots current episode and aborts if episode switches before timer fires", async () => {
      const setPositionAsync = jest.fn(async () => undefined);
      usePlayerStore.setState({
        episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
        currentEpisodeIndex: 0,
        playbackAttemptId: 5,
        status: makeLoadedStatus({ positionMillis: 10000, durationMillis: 120000 }),
        videoRef: { current: { setPositionAsync } } as any,
      });

      await usePlayerStore.getState().seek(20000);
      expect(usePlayerStore.getState().seekSeq).toBeGreaterThan(0);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(30000);

      // Switch to episode 2 before 1500ms seek save timer fires
      (PlayRecordManager.save as jest.Mock).mockClear();
      await usePlayerStore.getState().playEpisode(1);
      // playEpisode saves ep1 immediately, then clears seek timer
      (PlayRecordManager.save as jest.Mock).mockClear();

      jest.advanceTimersByTime(2000);
      // Must NOT save episode 1's seeked 30s onto episode 2!
      expect(PlayRecordManager.save).not.toHaveBeenCalled();
    });

    it("error-page manual switch (skipHealthFailure) switches source without polluting sourceHealth", async () => {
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
        playbackError: "影片載入逾時",
      });

      await usePlayerStore.getState().handleVideoError("other", sampleDetail.episodes[0], undefined, {
        skipHealthFailure: true,
        isManualSwitch: true,
      });

      expect(recordSourceFailure).not.toHaveBeenCalled();
      expect(LastPlaybackErrorManager.save).not.toHaveBeenCalled();
      expect(useDetailStore.getState().detail?.source).toBe("src2");
      expect(usePlayerStore.getState().playbackError).toBeNull();
    });

    it("requires sustained playback (>= 5s) before recording sourceHealth success and clearing failedSource mark", () => {
      const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
      useDetailStore.getState().markSourceAsFailed("src1", "previous ssl error");
      expect(useDetailStore.getState().failedSources.has("src1")).toBe(true);

      usePlayerStore.setState({
        episodes,
        currentEpisodeIndex: 0,
        resolvedEpisodeUrl: "https://example.com/ep1.m3u8",
        playbackAttemptId: 42,
        isLoading: true,
        playbackError: null,
      });

      // t=0: starts playing -> NOT recorded yet (seconds-open seconds-die must not count)
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({ uri: "https://example.com/ep1.m3u8", isPlaying: true, isBuffering: false }),
        { attemptId: 42 }
      );
      expect(recordSourceSuccess).not.toHaveBeenCalled();
      expect(useDetailStore.getState().failedSources.has("src1")).toBe(true);

      // t=2000ms: played 2s -> still under 5s threshold
      jest.advanceTimersByTime(2000);
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({ uri: "https://example.com/ep1.m3u8", isPlaying: true, isBuffering: false }),
        { attemptId: 42 }
      );
      expect(recordSourceSuccess).not.toHaveBeenCalled();

      // Pause for 10s -> pause duration must NOT count toward sustained playback
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({ uri: "https://example.com/ep1.m3u8", isPlaying: false, isBuffering: false }),
        { attemptId: 42 }
      );
      jest.advanceTimersByTime(10000);
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({ uri: "https://example.com/ep1.m3u8", isPlaying: true, isBuffering: false }),
        { attemptId: 42 }
      );
      expect(recordSourceSuccess).not.toHaveBeenCalled();

      // Resume and play 3 more seconds (total sustained playing = 2s + 3s = 5s) -> records ONCE and clears failed mark
      jest.advanceTimersByTime(3000);
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({ uri: "https://example.com/ep1.m3u8", isPlaying: true, isBuffering: false }),
        { attemptId: 42 }
      );
      expect(recordSourceSuccess).toHaveBeenCalledTimes(1);
      expect(recordSourceSuccess).toHaveBeenCalledWith("src1", "來源一", undefined);
      expect(useDetailStore.getState().failedSources.has("src1")).toBe(false);

      // Subsequent playing ticks must NOT double-record
      jest.advanceTimersByTime(5000);
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({ uri: "https://example.com/ep1.m3u8", isPlaying: true, isBuffering: false }),
        { attemptId: 42 }
      );
      expect(recordSourceSuccess).toHaveBeenCalledTimes(1);
    });

    it("records sourceHealth failure once on watchdog_timeout without duplicating on repeated calls", () => {
      const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
      usePlayerStore.setState({
        episodes,
        currentEpisodeIndex: 0,
        resolvedEpisodeUrl: "https://example.com/ep1.m3u8",
        playbackAttemptId: 77,
        playbackError: null,
      });

      usePlayerStore.getState().setPlaybackError("載入逾時", "watchdog_timeout");
      expect(recordSourceFailure).toHaveBeenCalledTimes(1);
      expect(recordSourceFailure).toHaveBeenCalledWith("src1", "來源一", "network");

      // Duplicate watchdog timeout for the same attemptId must NOT double-record
      usePlayerStore.getState().setPlaybackError("載入逾時", "watchdog_timeout");
      expect(recordSourceFailure).toHaveBeenCalledTimes(1);

      // Detail-stage error is not a playback source failure
      usePlayerStore.setState({ playbackAttemptId: 78 });
      usePlayerStore.getState().setPlaybackError("找不到影片詳情", "detail");
      expect(recordSourceFailure).toHaveBeenCalledTimes(1);
    });
  });

  describe("v22: estimatedDurationMillis, seek feedback, and diagnostics metadata", () => {
    it("propagates adFilter keptDuration as estimatedDurationMillis and drives progress/seek", async () => {
      (useSettingsStore.getState as jest.Mock).mockReturnValue({ adFilterEnabled: true });
      (adFilterService.resolvePlayableUrl as jest.Mock).mockResolvedValueOnce({
        url: "http://127.0.0.1:12346/adfilter/1/est.m3u8",
        filtered: true,
        reason: "media",
        stats: {
          origBlocks: 3,
          keptBlocks: 2,
          removedBlocks: 1,
          origSegments: 100,
          keptSegments: 90,
          origDuration: 1000,
          keptDuration: 900,
          removedDuration: 100,
          hasDiscontinuity: true,
          safetyTripped: false,
          filterApplied: true,
          isLive: false,
        },
      });

      const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
      const setPositionAsync = jest.fn(async () => undefined);
      usePlayerStore.setState({
        episodes,
        currentEpisodeIndex: 0,
        videoRef: { current: { setPositionAsync } } as any,
      });

      await usePlayerStore.getState()._resolveEpisodeUrl(0, episodes);
      expect(usePlayerStore.getState().estimatedDurationMillis).toBe(900000);

      // Native status omits durationMillis -> progressPosition uses estimatedDurationMillis
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({
          uri: "http://127.0.0.1:12346/adfilter/1/est.m3u8",
          durationMillis: 0,
          positionMillis: 225000,
        })
      );
      expect(usePlayerStore.getState().progressPosition).toBeCloseTo(0.25, 3);

      // Seek computes seekPosition from estimatedDurationMillis
      await usePlayerStore.getState().seek(45000);
      expect(setPositionAsync).toHaveBeenCalledWith(270000);
      expect(usePlayerStore.getState().seekPosition).toBeCloseTo(0.3, 3);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(270000);

      // Reset clears estimatedDurationMillis
      usePlayerStore.getState().reset();
      expect(usePlayerStore.getState().estimatedDurationMillis).toBe(0);
    });

    it("shows Toast when seeking before loaded or when setPositionAsync fails without mutating seek state", async () => {
      usePlayerStore.setState({
        status: null,
        isSeeking: false,
        lastSeekTargetMs: 0,
      });
      await usePlayerStore.getState().seek(30000);
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ text1: "影片載入中，暫無法快轉/快退" })
      );

      (Toast.show as jest.Mock).mockClear();
      const setPositionAsync = jest.fn(async () => {
        throw new Error("seek unsupported");
      });
      usePlayerStore.setState({
        status: makeLoadedStatus({ positionMillis: 10000, durationMillis: 120000 }),
        videoRef: { current: { setPositionAsync } } as any,
        isSeeking: false,
        lastSeekTargetMs: 0,
        seekSeq: 0,
      });

      await usePlayerStore.getState().seek(30000);
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: "error", text1: "快轉/快退失敗" })
      );
      expect(usePlayerStore.getState().isSeeking).toBe(false);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(0);
      expect(usePlayerStore.getState().seekSeq).toBe(0);
    });

    it("shows target time Toast feedback when seeking with no real or estimated duration", async () => {
      const setPositionAsync = jest.fn(async () => undefined);
      usePlayerStore.setState({
        status: makeLoadedStatus({ positionMillis: 60000, durationMillis: 0 }),
        estimatedDurationMillis: 0,
        videoRef: { current: { setPositionAsync } } as any,
      });

      await usePlayerStore.getState().seek(30000);
      expect(setPositionAsync).toHaveBeenCalledWith(90000);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(90000);
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ text1: "快轉至 01:30" })
      );
    });

    it("records source, stage, errorType, and elapsedMs on watchdog_timeout and fallback diagnostics", async () => {
      const recordSpy = jest.spyOn(AppErrorLogManager, "record").mockResolvedValue({
        timestamp: Date.now(),
        type: "playback",
        message: "ok",
      });

      const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
      usePlayerStore.setState({
        episodes,
        currentEpisodeIndex: 0,
        resolvedEpisodeUrl: "https://vip.ffzy-online2.com/ep1.m3u8?token=SECRET",
        playbackAttemptId: 11,
      });

      usePlayerStore.getState().watchdogFallbackToOriginal("timeout");
      expect(LastPlaybackErrorManager.save).toHaveBeenCalledWith(
        expect.objectContaining({
          stage: "fallback",
          source: "src1",
          errorType: "timeout",
        })
      );
      expect(recordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          stage: "fallback",
          source: "src1",
          errorType: "timeout",
        })
      );

      recordSpy.mockClear();
      (LastPlaybackErrorManager.save as jest.Mock).mockClear();
      await usePlayerStore
        .getState()
        .handleVideoError("network", "https://vip.ffzy-online2.com/ep1.m3u8?token=SECRET", "watchdog_timeout");
      expect(LastPlaybackErrorManager.save).toHaveBeenCalledWith(
        expect.objectContaining({
          stage: "watchdog_timeout",
          source: "src1",
          errorType: "timeout",
        })
      );
      expect(recordSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          stage: "watchdog_timeout",
          source: "src1",
          errorType: "timeout",
        })
      );
      recordSpy.mockRestore();
    });
  });

  describe("v23: Android path-only status.uri matching and native status fallback", () => {
    it("unfreezes handlePlaybackStatusUpdate for Android path-only status.uri on remote and ad-filter URLs", () => {
      const episodes = [
        { url: "https://vip.ffzy-online2.com/2026/ep1.m3u8?token=abc", title: "第 1 集" },
        { url: "https://vip.ffzy-online2.com/2026/ep2.m3u8?token=def", title: "第 2 集" },
      ];
      usePlayerStore.setState({
        episodes,
        currentEpisodeIndex: 0,
        resolvedEpisodeUrl: episodes[0].url,
        playbackAttemptId: 20,
        status: null,
        isLoading: true,
        playbackError: null,
      });

      // Android expo-av PlayerData.getStatus() reports mUri.getPath() (path-only)
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({
          uri: "/2026/ep1.m3u8",
          positionMillis: 30000,
          durationMillis: 120000,
          isPlaying: true,
        }),
        { attemptId: 20, expectedUri: episodes[0].url }
      );
      expect(usePlayerStore.getState().status?.isLoaded).toBe(true);
      expect(usePlayerStore.getState().progressPosition).toBeCloseTo(0.25, 3);
      expect(usePlayerStore.getState().isLoading).toBe(false);

      // Local ad-filter proxy URL with Android path-only status.uri
      const localUrl = "http://127.0.0.1:12346/adfilter/1-ab/deadbeef.m3u8";
      usePlayerStore.setState({
        resolvedEpisodeUrl: localUrl,
        playbackAttemptId: 21,
        status: null,
        isLoading: true,
      });
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({
          uri: "/adfilter/1-ab/deadbeef.m3u8",
          positionMillis: 60000,
          durationMillis: 120000,
          isPlaying: true,
        }),
        { attemptId: 21, expectedUri: localUrl }
      );
      expect(usePlayerStore.getState().status?.isLoaded).toBe(true);
      expect(usePlayerStore.getState().progressPosition).toBeCloseTo(0.5, 3);

      // Stale path from previous episode must still be rejected
      usePlayerStore.setState({
        currentEpisodeIndex: 1,
        resolvedEpisodeUrl: episodes[1].url,
        playbackAttemptId: 22,
        status: null,
        isLoading: true,
      });
      usePlayerStore.getState().handlePlaybackStatusUpdate(
        makeLoadedStatus({
          uri: "/2026/ep1.m3u8",
          positionMillis: 90000,
          durationMillis: 120000,
          isPlaying: true,
        }),
        { attemptId: 22 }
      );
      expect(usePlayerStore.getState().status).toBeNull();
      expect(usePlayerStore.getState().isLoading).toBe(true);
    });

    it("seek queries native getStatusAsync when store status is unloaded and heals status on success", async () => {
      const episodes = sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` }));
      const setPositionAsync = jest.fn(async () => undefined);
      const getStatusAsync = jest.fn(async () =>
        makeLoadedStatus({
          uri: "/ep1.m3u8",
          positionMillis: 15000,
          durationMillis: 120000,
          isPlaying: true,
        })
      );
      usePlayerStore.setState({
        episodes,
        currentEpisodeIndex: 0,
        resolvedEpisodeUrl: "https://example.com/ep1.m3u8",
        playbackAttemptId: 30,
        status: null,
        isLoading: true,
        isSeeking: false,
        videoRef: { current: { getStatusAsync, setPositionAsync } } as any,
      });

      await usePlayerStore.getState().seek(30000);
      expect(getStatusAsync).toHaveBeenCalledTimes(1);
      expect(setPositionAsync).toHaveBeenCalledWith(45000);
      expect(Toast.show).not.toHaveBeenCalledWith(
        expect.objectContaining({ text1: "影片載入中，暫無法快轉/快退" })
      );
      expect(usePlayerStore.getState().isSeeking).toBe(true);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(45000);
      expect(usePlayerStore.getState().seekPosition).toBeCloseTo(45000 / 120000, 3);
      expect(usePlayerStore.getState().status?.isLoaded).toBe(true);
      expect(usePlayerStore.getState().isLoading).toBe(false);
    });

    it("seek allows native isPlaying or positionMillis>0 even when isLoaded=false and supports cumulative seek", async () => {
      const setPositionAsync = jest.fn(async () => undefined);
      const getStatusAsync = jest.fn(async () => ({
        isLoaded: false,
        isPlaying: true,
        positionMillis: 10000,
      }));
      usePlayerStore.setState({
        status: null,
        estimatedDurationMillis: 200000,
        isSeeking: false,
        lastSeekTargetMs: 0,
        videoRef: { current: { getStatusAsync, setPositionAsync } } as any,
      });

      await usePlayerStore.getState().seek(30000);
      expect(setPositionAsync).toHaveBeenCalledWith(40000);
      expect(usePlayerStore.getState().isSeeking).toBe(true);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(40000);
      expect(usePlayerStore.getState().seekPosition).toBeCloseTo(0.2, 3);
      // Do not fabricate status.isLoaded=true when native returned isLoaded=false
      expect(usePlayerStore.getState().status).toBeNull();

      // Rapid second seek accumulates from lastSeekTargetMs even though store status is still null
      await usePlayerStore.getState().seek(30000);
      expect(setPositionAsync).toHaveBeenLastCalledWith(70000);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(70000);
      expect(usePlayerStore.getState().seekPosition).toBeCloseTo(0.35, 3);
    });

    it("seek shows loading Toast only when both store and native status are unloaded with no position", async () => {
      const setPositionAsync = jest.fn(async () => undefined);
      const getStatusAsync = jest.fn(async () => ({ isLoaded: false }));
      usePlayerStore.setState({
        status: null,
        isSeeking: false,
        videoRef: { current: { getStatusAsync, setPositionAsync } } as any,
      });

      await usePlayerStore.getState().seek(30000);
      expect(getStatusAsync).toHaveBeenCalledTimes(1);
      expect(setPositionAsync).not.toHaveBeenCalled();
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ text1: "影片載入中，暫無法快轉/快退" })
      );
    });

    it("seek aborts if playbackAttemptId changes while awaiting getStatusAsync", async () => {
      let resolveStatus!: (val: any) => void;
      const setPositionAsync = jest.fn(async () => undefined);
      const getStatusAsync = jest.fn(
        () =>
          new Promise((resolve) => {
            resolveStatus = resolve;
          })
      );
      usePlayerStore.setState({
        status: null,
        playbackAttemptId: 40,
        isSeeking: false,
        videoRef: { current: { getStatusAsync, setPositionAsync } } as any,
      });

      const pendingSeek = usePlayerStore.getState().seek(30000);
      // Episode switches while getStatusAsync is in flight
      usePlayerStore.setState({ playbackAttemptId: 41 });
      resolveStatus(makeLoadedStatus({ positionMillis: 10000, durationMillis: 120000 }));
      await pendingSeek;

      expect(setPositionAsync).not.toHaveBeenCalled();
    });

    it("togglePlayPause pauses/plays via native getStatusAsync when store status is unloaded", async () => {
      const pauseAsync = jest.fn(async () => undefined);
      const playAsync = jest.fn(async () => undefined);
      const getStatusAsync = jest
        .fn()
        .mockResolvedValueOnce({ isLoaded: false, isPlaying: true })
        .mockResolvedValueOnce(makeLoadedStatus({ isPlaying: false }))
        .mockResolvedValueOnce({ isLoaded: false });

      usePlayerStore.setState({
        status: null,
        playbackAttemptId: 50,
        videoRef: { current: { getStatusAsync, pauseAsync, playAsync } } as any,
      });

      // Native playing despite unloaded store status -> pauses
      await usePlayerStore.getState().togglePlayPause();
      expect(pauseAsync).toHaveBeenCalledTimes(1);
      expect(playAsync).not.toHaveBeenCalled();

      // Native loaded & paused -> plays
      await usePlayerStore.getState().togglePlayPause();
      expect(playAsync).toHaveBeenCalledTimes(1);

      // Native genuinely unloaded -> no-op
      pauseAsync.mockClear();
      playAsync.mockClear();
      await usePlayerStore.getState().togglePlayPause();
      expect(pauseAsync).not.toHaveBeenCalled();
      expect(playAsync).not.toHaveBeenCalled();
    });
  });

  describe("v37: absolute seekTo and relative seek interoperability", () => {
    it("seekTo jumps directly to target position, updates seek state, clamps bounds, and debounces save", async () => {
      const setPositionAsync = jest.fn(async () => undefined);
      const getStatusAsync = jest.fn(async () =>
        makeLoadedStatus({ positionMillis: 10000, durationMillis: 120000 })
      );
      useDetailStore.setState({ detail: sampleDetail });
      usePlayerStore.setState({
        episodes: sampleDetail.episodes.map((url, i) => ({ url, title: `第 ${i + 1} 集` })),
        currentEpisodeIndex: 0,
        playbackAttemptId: 90,
        status: makeLoadedStatus({ positionMillis: 10000, durationMillis: 120000 }),
        isSeeking: false,
        seekSeq: 0,
        lastSeekTargetMs: 0,
        estimatedDurationMillis: 0,
        videoRef: { current: { getStatusAsync, setPositionAsync } } as any,
      });

      await usePlayerStore.getState().seekTo(54000);
      expect(setPositionAsync).toHaveBeenCalledWith(54000);
      expect(usePlayerStore.getState().isSeeking).toBe(true);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(54000);
      expect(usePlayerStore.getState().seekPosition).toBeCloseTo(54000 / 120000, 4);
      expect(usePlayerStore.getState().seekSeq).toBe(1);

      // Clamp above duration and below 0
      await usePlayerStore.getState().seekTo(999999);
      expect(setPositionAsync).toHaveBeenLastCalledWith(120000);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(120000);
      expect(usePlayerStore.getState().seekPosition).toBe(1);

      await usePlayerStore.getState().seekTo(-5000);
      expect(setPositionAsync).toHaveBeenLastCalledWith(0);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(0);
      expect(usePlayerStore.getState().seekPosition).toBe(0);

      // Debounced save fires with latest target (0s)
      jest.advanceTimersByTime(1500);
      expect(PlayRecordManager.save).toHaveBeenLastCalledWith(
        sampleDetail.source,
        sampleDetail.id.toString(),
        expect.objectContaining({ index: 1, play_time: 0, total_time: 120 })
      );
    });

    it("seekTo falls back to estimatedDurationMillis when real duration is 0", async () => {
      const setPositionAsync = jest.fn(async () => undefined);
      usePlayerStore.setState({
        status: makeLoadedStatus({ positionMillis: 5000, durationMillis: 0 }),
        estimatedDurationMillis: 200000,
        isSeeking: false,
        videoRef: { current: { setPositionAsync } } as any,
      });

      await usePlayerStore.getState().seekTo(250000);
      expect(setPositionAsync).toHaveBeenCalledWith(200000);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(200000);
      expect(usePlayerStore.getState().seekPosition).toBe(1);
    });

    it("seekTo ignores non-finite targets and does not pollute state on setPositionAsync failure", async () => {
      const setPositionAsync = jest.fn(async () => {
        throw new Error("seek_err");
      });
      usePlayerStore.setState({
        status: makeLoadedStatus({ positionMillis: 20000, durationMillis: 120000 }),
        isSeeking: false,
        seekPosition: 0.1,
        seekSeq: 3,
        lastSeekTargetMs: 12000,
        videoRef: { current: { setPositionAsync } } as any,
      });

      await usePlayerStore.getState().seekTo(Number.NaN);
      expect(setPositionAsync).not.toHaveBeenCalled();

      await usePlayerStore.getState().seekTo(60000);
      expect(setPositionAsync).toHaveBeenCalledWith(60000);
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ type: "error", text1: "跳轉失敗" })
      );
      expect(usePlayerStore.getState().isSeeking).toBe(false);
      expect(usePlayerStore.getState().seekPosition).toBe(0.1);
      expect(usePlayerStore.getState().seekSeq).toBe(3);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(12000);
    });

    it("seekTo overrides cumulative seek target, and subsequent relative seek accumulates from seekTo target", async () => {
      const setPositionAsync = jest.fn(async () => undefined);
      usePlayerStore.setState({
        status: makeLoadedStatus({ positionMillis: 10000, durationMillis: 200000 }),
        isSeeking: false,
        lastSeekTargetMs: 0,
        videoRef: { current: { setPositionAsync } } as any,
      });

      // Relative seek first: 10s + 30s = 40s
      await usePlayerStore.getState().seek(30000);
      expect(setPositionAsync).toHaveBeenLastCalledWith(40000);

      // Absolute seekTo overrides cumulative base (50s, not 40s + 50s)
      await usePlayerStore.getState().seekTo(50000);
      expect(setPositionAsync).toHaveBeenLastCalledWith(50000);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(50000);

      // Subsequent relative -10s accumulates from 50s -> 40s
      await usePlayerStore.getState().seek(-10000);
      expect(setPositionAsync).toHaveBeenLastCalledWith(40000);
      expect(usePlayerStore.getState().lastSeekTargetMs).toBe(40000);
    });

    it("seekTo aborts if playbackAttemptId changes while awaiting getStatusAsync", async () => {
      let resolveStatus!: (val: any) => void;
      const setPositionAsync = jest.fn(async () => undefined);
      const getStatusAsync = jest.fn(
        () =>
          new Promise((resolve) => {
            resolveStatus = resolve;
          })
      );
      usePlayerStore.setState({
        status: null,
        playbackAttemptId: 91,
        isSeeking: false,
        videoRef: { current: { getStatusAsync, setPositionAsync } } as any,
      });

      const pending = usePlayerStore.getState().seekTo(40000);
      usePlayerStore.setState({ playbackAttemptId: 92 });
      resolveStatus(makeLoadedStatus({ positionMillis: 10000, durationMillis: 120000 }));
      await pending;

      expect(setPositionAsync).not.toHaveBeenCalled();
    });
  });

  describe("v34 playback catch diagnostics", () => {
    it("records duration_estimate error to AppErrorLogManager when getDurationFromM3U8 rejects without altering playback URL", async () => {
      const durationSpy = jest
        .spyOn(m3u8Module, "getDurationFromM3U8")
        .mockRejectedValueOnce(new Error("m3u8 duration failed https://cdn.example.com/ep1.m3u8?token=SECRET"));
      const recordSpy = jest.spyOn(AppErrorLogManager, "record").mockResolvedValueOnce({
        timestamp: 1,
        type: "playback",
        message: "m3u8 duration failed [host:cdn.example.com]",
      });

      try {
        usePlayerStore.setState({ playbackAttemptId: 77, resolvedEpisodeUrl: null, playbackError: null });
        await usePlayerStore.getState()._resolveEpisodeUrl(0, [
          { url: "https://cdn.example.com/ep1.m3u8?token=SECRET", title: "第 1 集" },
        ]);
        // Flush rejected promise microtask
        await Promise.resolve();
        await Promise.resolve();

        expect(usePlayerStore.getState().resolvedEpisodeUrl).toBe(
          "https://cdn.example.com/ep1.m3u8?token=SECRET"
        );
        expect(usePlayerStore.getState().playbackError).toBeNull();
        expect(recordSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            type: "playback",
            page: "play",
            stage: "duration_estimate",
            errorType: "duration_estimate",
            rawUrl: "https://cdn.example.com/ep1.m3u8?token=SECRET",
          })
        );
      } finally {
        durationSpy.mockRestore();
        recordSpy.mockRestore();
      }
    });
  });
});
