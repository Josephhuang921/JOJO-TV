import {
  MAX_AUTO_SOURCE_SWITCHES,
  MidPlaybackStallMonitor,
  PLAYBACK_WATCHDOG_TIMEOUT_MS,
  PlaybackWatchdogController,
  STALL_NUDGE_THRESHOLD_MS,
  STALL_SWITCH_THRESHOLD_MS,
  WATCHDOG_TIMEOUT_ERROR_MESSAGE,
  createInitialWatchdogState,
  evaluatePlaybackStatus,
  resetWatchdogBaselineOnSeek,
  resolvePlayBackAction,
  resolveWatchdogTimeout,
  shouldAutoSwitchOnWatchdogTimeout,
  startWatchdog,
  updateWatchdogSource,
} from "../playbackWatchdog";

describe("playbackWatchdog", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("cancels resolving back to original URL if resolving hangs past timeout", () => {
    const onAction = jest.fn();
    const controller = new PlaybackWatchdogController({
      timeoutMs: PLAYBACK_WATCHDOG_TIMEOUT_MS,
      onAction,
    });

    controller.start({ url: null, isLocalFiltered: false, isResolving: true });
    jest.advanceTimersByTime(PLAYBACK_WATCHDOG_TIMEOUT_MS - 1);
    expect(onAction).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0]).toEqual({ type: "cancel_resolve_to_original" });
  });

  it("uses 15s default timeout so 12s ad-filter resolving is not cancelled prematurely", () => {
    expect(PLAYBACK_WATCHDOG_TIMEOUT_MS).toBe(15_000);
  });

  it("re-arms a full 15s for original URL after resolving times out at 12s", () => {
    const onAction = jest.fn();
    const controller = new PlaybackWatchdogController({
      timeoutMs: PLAYBACK_WATCHDOG_TIMEOUT_MS,
      onAction,
    });

    controller.start({ url: null, isLocalFiltered: false, isResolving: true });
    jest.advanceTimersByTime(12_000);
    expect(onAction).not.toHaveBeenCalled();

    // Resolving finished after 12s and fell back to original URL -> re-arm full 15s
    controller.start({
      url: "https://cdn.example.com/raw.m3u8",
      isLocalFiltered: false,
      isResolving: false,
    });

    jest.advanceTimersByTime(PLAYBACK_WATCHDOG_TIMEOUT_MS - 1_000);
    expect(onAction).not.toHaveBeenCalled();

    jest.advanceTimersByTime(999);
    expect(onAction).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0]).toEqual({
      type: "show_error",
      stage: "play",
      message: WATCHDOG_TIMEOUT_ERROR_MESSAGE,
    });
    expect(controller.getState().phase).toBe("error");
  });

  it("re-arms a full 15s for local filtered playlist after resolving finishes and again on fallback to original URL", () => {
    const onAction = jest.fn();
    const controller = new PlaybackWatchdogController({
      timeoutMs: PLAYBACK_WATCHDOG_TIMEOUT_MS,
      onAction,
    });

    controller.start({ url: null, isLocalFiltered: false, isResolving: true });
    jest.advanceTimersByTime(7_000);
    expect(onAction).not.toHaveBeenCalled();

    // Resolving finished after 7s with a local filtered playlist -> re-arm full 15s
    controller.start({
      url: "http://127.0.0.1:12346/adfilter/1/abc.m3u8",
      isLocalFiltered: true,
      isResolving: false,
    });

    jest.advanceTimersByTime(PLAYBACK_WATCHDOG_TIMEOUT_MS - 1_000);
    expect(onAction).not.toHaveBeenCalled();

    jest.advanceTimersByTime(999);
    expect(onAction).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0]).toEqual({ type: "fallback_to_original" });

    // Local playlist fallback re-arms a full 15s for the original URL
    controller.start({
      url: "https://cdn.example.com/raw.m3u8",
      isLocalFiltered: false,
      isResolving: false,
    });

    jest.advanceTimersByTime(PLAYBACK_WATCHDOG_TIMEOUT_MS - 1_000);
    expect(onAction).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(999);
    expect(onAction).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1);
    expect(onAction).toHaveBeenCalledTimes(2);
    expect(onAction.mock.calls[1][0]).toEqual({
      type: "show_error",
      stage: "play",
      message: WATCHDOG_TIMEOUT_ERROR_MESSAGE,
    });
  });

  it("re-arms a full 15s for original URL after cancel_resolve_to_original fires at 15s", () => {
    const onAction = jest.fn();
    const controller = new PlaybackWatchdogController({
      timeoutMs: PLAYBACK_WATCHDOG_TIMEOUT_MS,
      onAction: (action, snapshot) => {
        onAction(action, snapshot);
        if (action.type === "cancel_resolve_to_original") {
          controller.start({
            url: "https://cdn.example.com/raw.m3u8",
            isLocalFiltered: false,
            isResolving: false,
          });
        }
      },
    });

    controller.start({ url: null, isLocalFiltered: false, isResolving: true });
    jest.advanceTimersByTime(PLAYBACK_WATCHDOG_TIMEOUT_MS);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0]).toEqual({ type: "cancel_resolve_to_original" });

    jest.advanceTimersByTime(PLAYBACK_WATCHDOG_TIMEOUT_MS - 1_000);
    expect(onAction).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1_000);
    expect(onAction).toHaveBeenCalledTimes(2);
    expect(onAction.mock.calls[1][0]).toEqual({
      type: "show_error",
      stage: "play",
      message: WATCHDOG_TIMEOUT_ERROR_MESSAGE,
    });
  });

  it("transitions original URL timeout to error UI state", () => {
    const onAction = jest.fn();
    const controller = new PlaybackWatchdogController({
      timeoutMs: 10_000,
      onAction,
    });

    controller.start({
      url: "https://cdn.example.com/raw.m3u8",
      isLocalFiltered: false,
      isResolving: false,
    });

    jest.advanceTimersByTime(10_000);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0]).toEqual({
      type: "show_error",
      stage: "play",
      message: WATCHDOG_TIMEOUT_ERROR_MESSAGE,
    });
    expect(controller.getState().phase).toBe("error");
    expect(controller.getState().errorMessage).toBe(WATCHDOG_TIMEOUT_ERROR_MESSAGE);
  });

  it("disarms immediately when playback starts (isLoaded && isPlaying) and never triggers", () => {
    const onAction = jest.fn();
    const controller = new PlaybackWatchdogController({
      timeoutMs: 10_000,
      onAction,
    });

    controller.start({
      url: "https://cdn.example.com/raw.m3u8",
      isLocalFiltered: false,
      isResolving: false,
    });

    jest.advanceTimersByTime(3_000);
    controller.onPlaybackStatus({ isLoaded: true, isPlaying: true, positionMillis: 0 });
    expect(controller.getState().phase).toBe("playing");

    // Subsequent buffering dip after playback already started must NOT trigger error UI
    controller.onPlaybackStatus({ isLoaded: true, isPlaying: false, positionMillis: 1200 });
    jest.advanceTimersByTime(60_000);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("disarms when position advances past baseline even if isPlaying flag lags", () => {
    const onAction = jest.fn();
    const controller = new PlaybackWatchdogController({
      timeoutMs: 10_000,
      onAction,
    });

    controller.start({
      url: "https://cdn.example.com/raw.m3u8",
      isLocalFiltered: false,
      isResolving: false,
    });

    controller.onPlaybackStatus({ isLoaded: true, isPlaying: false, positionMillis: 0 });
    controller.onPlaybackStatus({ isLoaded: true, isPlaying: false, positionMillis: 450 });
    expect(controller.getState().phase).toBe("playing");

    jest.advanceTimersByTime(20_000);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("does not mistake initial resume jump for playback advancement while still buffering", () => {
    let state = startWatchdog(createInitialWatchdogState(), {
      url: "https://cdn.example.com/raw.m3u8",
      isLocalFiltered: false,
      isResolving: false,
      initialPositionMillis: 120_000,
    });

    state = evaluatePlaybackStatus(state, { isLoaded: true, isPlaying: false, positionMillis: 0 });
    state = evaluatePlaybackStatus(state, { isLoaded: true, isPlaying: false, positionMillis: 120_000 });
    expect(state.phase).toBe("watching");

    // Advancing past resume position confirms playback started
    state = evaluatePlaybackStatus(state, { isLoaded: true, isPlaying: false, positionMillis: 120_600 });
    expect(state.phase).toBe("playing");
  });

  it("does not trigger error timeout when explicitly paused", () => {
    const onAction = jest.fn();
    const controller = new PlaybackWatchdogController({
      timeoutMs: 10_000,
      onAction,
      getIsPaused: () => true,
    });

    controller.start({
      url: "https://cdn.example.com/raw.m3u8",
      isLocalFiltered: false,
      isResolving: false,
    });

    jest.advanceTimersByTime(15_000);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("resets timer on episode switch (re-start) and stops on reset()", () => {
    const onAction = jest.fn();
    const controller = new PlaybackWatchdogController({
      timeoutMs: 10_000,
      onAction,
    });

    controller.start({ url: "https://cdn.example.com/ep1.m3u8", isLocalFiltered: false });
    jest.advanceTimersByTime(8_000);

    // Switch to episode 2 resets timer to a full 10s
    controller.start({ url: "https://cdn.example.com/ep2.m3u8", isLocalFiltered: false });
    jest.advanceTimersByTime(8_000);
    expect(onAction).not.toHaveBeenCalled();

    // Reset (leave page) prevents firing
    controller.reset();
    jest.advanceTimersByTime(20_000);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("updateWatchdogSource ignores updates when not watching", () => {
    const idle = createInitialWatchdogState();
    expect(updateWatchdogSource(idle, { url: "x", isLocalFiltered: true, isResolving: false })).toBe(idle);

    const timedOut = resolveWatchdogTimeout(idle);
    expect(timedOut.action).toEqual({ type: "none" });
  });

  describe("resolvePlayBackAction priority", () => {
    const base = {
      showEpisodeModal: false,
      showSourceModal: false,
      showSpeedModal: false,
      hasError: false,
      isLoading: false,
      isResolvingAdFilter: false,
      hasPlayableUrl: true,
      showControls: false,
    };

    it("prioritizes closing modals first", () => {
      expect(resolvePlayBackAction({ ...base, showEpisodeModal: true, hasError: true })).toBe("close_episode_modal");
      expect(resolvePlayBackAction({ ...base, showSourceModal: true, isLoading: true })).toBe("close_source_modal");
      expect(resolvePlayBackAction({ ...base, showSpeedModal: true, showControls: true })).toBe("close_speed_modal");
    });

    it("navigates back immediately on error or loading/resolving even if showControls is true", () => {
      expect(resolvePlayBackAction({ ...base, hasError: true, showControls: true })).toBe("navigate_back");
      expect(resolvePlayBackAction({ ...base, isLoading: true, showControls: true })).toBe("navigate_back");
      expect(resolvePlayBackAction({ ...base, isResolvingAdFilter: true, showControls: true })).toBe("navigate_back");
      expect(resolvePlayBackAction({ ...base, hasPlayableUrl: false, showControls: true })).toBe("navigate_back");
    });

    it("hides controls first during normal playback when showControls is true", () => {
      expect(resolvePlayBackAction({ ...base, showControls: true })).toBe("hide_controls");
      expect(resolvePlayBackAction(base)).toBe("navigate_back");
    });

    it("times out detail phase even when no detail or URL is available", () => {
      const onAction = jest.fn();
      const controller = new PlaybackWatchdogController({
        timeoutMs: PLAYBACK_WATCHDOG_TIMEOUT_MS,
        onAction,
      });

      controller.start({ stage: "detail", url: null, isLocalFiltered: false, isResolving: false });
      jest.advanceTimersByTime(PLAYBACK_WATCHDOG_TIMEOUT_MS - 1);
      expect(onAction).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(onAction).toHaveBeenCalledTimes(1);
      expect(onAction.mock.calls[0][0]).toEqual({
        type: "show_error",
        stage: "detail",
        message: "載入影片詳情逾時，請重試或返回上一頁",
      });
    });
  });

  describe("v18 hardening: pause deferral & resume re-arm, seek baseline reset", () => {
    it("defers timeout while paused and re-arms a fresh full window after resume", () => {
      const onAction = jest.fn();
      const controller = new PlaybackWatchdogController({
        timeoutMs: 10_000,
        onAction,
      });

      controller.start({
        url: "https://cdn.example.com/raw.m3u8",
        isLocalFiltered: false,
        isResolving: false,
      });

      // Wait 8s, then user pauses before playback starts
      jest.advanceTimersByTime(8_000);
      controller.onPlaybackStatus({
        isLoaded: true,
        isPlaying: false,
        shouldPlay: false,
        positionMillis: 0,
      });

      // Stay paused for 30s -> must NEVER falsely trigger stall
      jest.advanceTimersByTime(30_000);
      expect(onAction).not.toHaveBeenCalled();

      // Resume -> gets a fresh full 10s budget (not 2s leftover!)
      controller.onPlaybackStatus({
        isLoaded: true,
        isPlaying: false,
        shouldPlay: true,
        positionMillis: 0,
      });
      jest.advanceTimersByTime(9_999);
      expect(onAction).not.toHaveBeenCalled();

      // Only after a full 10s of genuine stall after resume does it fire
      jest.advanceTimersByTime(1);
      expect(onAction).toHaveBeenCalledTimes(1);
      expect(onAction.mock.calls[0][0]).toEqual({
        type: "show_error",
        stage: "play",
        message: WATCHDOG_TIMEOUT_ERROR_MESSAGE,
      });
    });

    it("resets position baseline and re-arms timer on seek so seek does not cause false stall or false start", () => {
      const onAction = jest.fn();
      const controller = new PlaybackWatchdogController({
        timeoutMs: 10_000,
        onAction,
      });

      controller.start({
        url: "https://cdn.example.com/raw.m3u8",
        isLocalFiltered: false,
        isResolving: false,
      });

      // Initial loaded baseline at 0ms, wait 8s
      controller.onPlaybackStatus({ isLoaded: true, isPlaying: false, positionMillis: 0 });
      jest.advanceTimersByTime(8_000);

      // User seeks to 60s -> resets baseline and re-arms fresh 10s window
      const afterSeek = controller.notifySeek(60_000);
      expect(afterSeek.baselinePositionMillis).toBeNull();
      expect(afterSeek.initialPositionMillis).toBe(60_000);

      // Arrival at seeked position 60_000ms while still buffering must NOT prematurely mark playing
      controller.onPlaybackStatus({ isLoaded: true, isPlaying: false, positionMillis: 60_000 });
      expect(controller.getState().phase).toBe("watching");

      // 8s after seek (16s total since start) -> still inside fresh 10s post-seek window!
      jest.advanceTimersByTime(8_000);
      expect(onAction).not.toHaveBeenCalled();

      // Actual playback advances past 60_000ms -> disarms cleanly
      controller.onPlaybackStatus({ isLoaded: true, isPlaying: false, positionMillis: 60_500 });
      expect(controller.getState().phase).toBe("playing");
      jest.advanceTimersByTime(20_000);
      expect(onAction).not.toHaveBeenCalled();
    });

    it("evaluatePlaybackStatus ignores position jumps while isSeeking is true", () => {
      let state = startWatchdog(createInitialWatchdogState(), {
        url: "https://cdn.example.com/raw.m3u8",
      });
      state = evaluatePlaybackStatus(state, { isLoaded: true, isPlaying: false, positionMillis: 1000 });
      state = evaluatePlaybackStatus(state, {
        isLoaded: true,
        isPlaying: true,
        positionMillis: 45_000,
        isSeeking: true,
      });
      expect(state.phase).toBe("watching");
      expect(state.baselinePositionMillis).toBe(45_000);

      // resetWatchdogBaselineOnSeek is a no-op when not watching
      const idle = createInitialWatchdogState();
      expect(resetWatchdogBaselineOnSeek(idle, 5000)).toBe(idle);
    });
  });

  describe("v22 buffering guard & auto source switch policy", () => {
    it("does not disarm watchdog while isPlaying=true but isBuffering=true at startup", () => {
      const onAction = jest.fn();
      const controller = new PlaybackWatchdogController({
        timeoutMs: 10_000,
        onAction,
      });

      controller.start({
        url: "https://cdn.example.com/raw.m3u8",
        isLocalFiltered: false,
        isResolving: false,
      });

      // Stuck buffering even though player reports isPlaying=true
      controller.onPlaybackStatus({
        isLoaded: true,
        isPlaying: true,
        isBuffering: true,
        positionMillis: 0,
      });
      expect(controller.getState().phase).toBe("watching");

      jest.advanceTimersByTime(10_000);
      expect(onAction).toHaveBeenCalledTimes(1);
      expect(onAction.mock.calls[0][0]).toEqual({
        type: "show_error",
        stage: "play",
        message: WATCHDOG_TIMEOUT_ERROR_MESSAGE,
      });
    });

    it("shouldAutoSwitchOnWatchdogTimeout honors stage, detail, url, and MAX_AUTO_SOURCE_SWITCHES", () => {
      expect(
        shouldAutoSwitchOnWatchdogTimeout({
          stage: "play",
          hasDetail: true,
          hasFailedUrl: true,
          autoSourceSwitchCount: 0,
        })
      ).toBe(true);
      expect(
        shouldAutoSwitchOnWatchdogTimeout({
          stage: "play",
          hasDetail: true,
          hasFailedUrl: true,
          autoSourceSwitchCount: MAX_AUTO_SOURCE_SWITCHES - 1,
        })
      ).toBe(true);
      expect(
        shouldAutoSwitchOnWatchdogTimeout({
          stage: "play",
          hasDetail: true,
          hasFailedUrl: true,
          autoSourceSwitchCount: MAX_AUTO_SOURCE_SWITCHES,
        })
      ).toBe(false);
      expect(
        shouldAutoSwitchOnWatchdogTimeout({
          stage: "detail",
          hasDetail: true,
          hasFailedUrl: true,
          autoSourceSwitchCount: 0,
        })
      ).toBe(false);
      expect(
        shouldAutoSwitchOnWatchdogTimeout({
          stage: "play",
          hasDetail: false,
          hasFailedUrl: true,
          autoSourceSwitchCount: 0,
        })
      ).toBe(false);
      expect(
        shouldAutoSwitchOnWatchdogTimeout({
          stage: "play",
          hasDetail: true,
          hasFailedUrl: false,
          autoSourceSwitchCount: 0,
        })
      ).toBe(false);
    });
  });

  describe("MidPlaybackStallMonitor", () => {
    it("emits nudge once at 10s stall and switch_source once at 18s stall", () => {
      const monitor = new MidPlaybackStallMonitor();
      expect(
        monitor.evaluate({ nowMs: 1_000, positionMillis: 30_000, isLoaded: true, shouldPlay: true, isSeeking: false })
      ).toBe("none");
      expect(
        monitor.evaluate({ nowMs: 1_000 + STALL_NUDGE_THRESHOLD_MS - 1, positionMillis: 30_000, isLoaded: true, shouldPlay: true, isSeeking: false })
      ).toBe("none");
      expect(
        monitor.evaluate({ nowMs: 1_000 + STALL_NUDGE_THRESHOLD_MS, positionMillis: 30_000, isLoaded: true, shouldPlay: true, isSeeking: false })
      ).toBe("nudge");
      // Does not spam nudge again
      expect(
        monitor.evaluate({ nowMs: 1_000 + STALL_NUDGE_THRESHOLD_MS + 2_000, positionMillis: 30_000, isLoaded: true, shouldPlay: true, isSeeking: false })
      ).toBe("none");
      expect(
        monitor.evaluate({ nowMs: 1_000 + STALL_SWITCH_THRESHOLD_MS, positionMillis: 30_000, isLoaded: true, shouldPlay: true, isSeeking: false })
      ).toBe("switch_source");
      // Does not spam switch_source again
      expect(
        monitor.evaluate({ nowMs: 1_000 + STALL_SWITCH_THRESHOLD_MS + 5_000, positionMillis: 30_000, isLoaded: true, shouldPlay: true, isSeeking: false })
      ).toBe("none");
    });

    it("resets immediately when position advances or user pauses/seeks", () => {
      const monitor = new MidPlaybackStallMonitor();
      monitor.evaluate({ nowMs: 0, positionMillis: 10_000, isLoaded: true, shouldPlay: true, isSeeking: false });
      expect(
        monitor.evaluate({ nowMs: STALL_NUDGE_THRESHOLD_MS, positionMillis: 10_000, isLoaded: true, shouldPlay: true, isSeeking: false })
      ).toBe("nudge");

      // Playback advances -> clears stall state
      expect(
        monitor.evaluate({ nowMs: STALL_NUDGE_THRESHOLD_MS + 500, positionMillis: 10_500, isLoaded: true, shouldPlay: true, isSeeking: false })
      ).toBe("none");

      // User pauses for a long time -> never triggers stall
      expect(
        monitor.evaluate({ nowMs: 100_000, positionMillis: 10_500, isLoaded: true, shouldPlay: false, isSeeking: false })
      ).toBe("none");
      expect(
        monitor.evaluate({ nowMs: 101_000, positionMillis: 10_500, isLoaded: true, shouldPlay: true, isSeeking: false })
      ).toBe("none");
      expect(
        monitor.evaluate({ nowMs: 101_000 + STALL_NUDGE_THRESHOLD_MS, positionMillis: 10_500, isLoaded: true, shouldPlay: true, isSeeking: true })
      ).toBe("none");
    });
  });
});
