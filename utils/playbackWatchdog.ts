/**
 * Pure playback watchdog state machine & controller (zero React Native dependencies).
 *
 * Tracks a bounded "waiting to start playback" window (default 15s) per phase and per playable URL:
 *  - Starts when entering PlayScreen, switching episode/source, retrying, or when resolving
 *    yields a concrete playable URL (local filtered playlist or original URL).
 *  - Each new playable URL (including fallback from local playlist to original URL) re-arms
 *    a fresh 15s window via `start()`; resolving time does NOT eat into the URL's budget.
 *  - Disarms as soon as `status.isLoaded && (status.isPlaying || position advanced past baseline)`.
 *  - Pause deferral: when explicitly paused (`isLoaded && !isPlaying && shouldPlay === false`),
 *    the watchdog timer pauses/defers instead of firing a false stall, and re-arms a fresh window
 *    when playback resumes.
 *  - Seek baseline reset: `notifySeek(targetPositionMillis)` resets `baselinePositionMillis`
 *    and re-arms the timer so seeking while buffering never triggers a false stall or false start.
 *  - On timeout before playback starts:
 *      - resolving still running -> cancel_resolve_to_original
 *      - playing local ad-filtered playlist -> fallback_to_original
 *      - playing original URL -> show_error
 */

export const PLAYBACK_WATCHDOG_TIMEOUT_MS = 15_000;
export const MAX_AUTO_SOURCE_SWITCHES = 5;

export const WATCHDOG_TIMEOUT_ERROR_MESSAGE =
  "影片載入逾時，請嘗試換源、重試或返回上一頁";

export type WatchdogPhase = "idle" | "watching" | "playing" | "error";
export type WatchdogStage = "detail" | "resolve" | "play";

export type WatchdogAction =
  | { type: "none" }
  | { type: "cancel_resolve_to_original" }
  | { type: "fallback_to_original" }
  | { type: "show_error"; message: string; stage: WatchdogStage };

export interface WatchdogSnapshot {
  phase: WatchdogPhase;
  stage: WatchdogStage;
  attemptId: number;
  url: string | null;
  isLocalFiltered: boolean;
  isResolving: boolean;
  initialPositionMillis: number;
  hasStartedPlayback: boolean;
  baselinePositionMillis: number | null;
  jumpBaselineApplied: boolean;
  isPausedBeforeStart: boolean;
  errorMessage: string | null;
}

export interface WatchdogStartOptions {
  stage?: WatchdogStage;
  url?: string | null;
  isLocalFiltered?: boolean;
  isResolving?: boolean;
  initialPositionMillis?: number;
}

export interface WatchdogSourceUpdate {
  url: string | null;
  isLocalFiltered: boolean;
  isResolving: boolean;
}

export interface WatchdogStatusSample {
  isLoaded: boolean;
  isPlaying?: boolean;
  isBuffering?: boolean;
  positionMillis?: number;
  shouldPlay?: boolean;
  isSeeking?: boolean;
}

export const createInitialWatchdogState = (): WatchdogSnapshot => ({
  phase: "idle",
  stage: "play",
  attemptId: 0,
  url: null,
  isLocalFiltered: false,
  isResolving: false,
  initialPositionMillis: 0,
  hasStartedPlayback: false,
  baselinePositionMillis: null,
  jumpBaselineApplied: false,
  isPausedBeforeStart: false,
  errorMessage: null,
});

export function startWatchdog(
  state: WatchdogSnapshot,
  options: WatchdogStartOptions = {}
): WatchdogSnapshot {
  const isResolving = Boolean(options.isResolving);
  const stage: WatchdogStage = options.stage ?? (isResolving ? "resolve" : "play");
  return {
    phase: "watching",
    stage,
    attemptId: state.attemptId + 1,
    url: options.url ?? null,
    isLocalFiltered: Boolean(options.isLocalFiltered),
    isResolving,
    initialPositionMillis: options.initialPositionMillis ?? 0,
    hasStartedPlayback: false,
    baselinePositionMillis: null,
    jumpBaselineApplied: false,
    isPausedBeforeStart: false,
    errorMessage: null,
  };
}

/**
 * Reset position baseline when a seek jump occurs during watching so seek jumps
 * are neither mistaken for playback advancement nor immediately stalled.
 */
export function resetWatchdogBaselineOnSeek(
  state: WatchdogSnapshot,
  targetPositionMillis?: number
): WatchdogSnapshot {
  if (state.phase !== "watching") {
    return state;
  }
  const nextInitial =
    typeof targetPositionMillis === "number" &&
    Number.isFinite(targetPositionMillis) &&
    targetPositionMillis >= 0
      ? Math.floor(targetPositionMillis)
      : state.initialPositionMillis;
  return {
    ...state,
    initialPositionMillis: nextInitial,
    baselinePositionMillis: null,
    jumpBaselineApplied: false,
  };
}

/**
 * Update metadata for the same active watch attempt without resetting the timeout window.
 * Do NOT use this when resolving finishes and yields a playable URL — call `startWatchdog` /
 * `controller.start` instead so the new URL receives a full timeout budget.
 */
export function updateWatchdogSource(
  state: WatchdogSnapshot,
  update: WatchdogSourceUpdate
): WatchdogSnapshot {
  if (state.phase !== "watching") {
    return state;
  }
  return {
    ...state,
    url: update.url,
    isLocalFiltered: update.isLocalFiltered,
    isResolving: update.isResolving,
  };
}

export function evaluatePlaybackStatus(
  state: WatchdogSnapshot,
  status: WatchdogStatusSample | null | undefined
): WatchdogSnapshot {
  if (state.phase !== "watching" || !status || !status.isLoaded) {
    return state;
  }

  // Confirmed playing (unless currently buffering or seeking)
  if (status.isPlaying && !status.isBuffering && !status.isSeeking) {
    return {
      ...state,
      phase: "playing",
      hasStartedPlayback: true,
      isPausedBeforeStart: false,
      errorMessage: null,
    };
  }

  const isPausedBeforeStart = status.shouldPlay === false;
  let baselinePositionMillis = state.baselinePositionMillis;
  let jumpBaselineApplied = state.jumpBaselineApplied;

  if (typeof status.positionMillis === "number" && Number.isFinite(status.positionMillis)) {
    const pos = status.positionMillis;

    // While seeking, keep updating baseline to the seek position without claiming playback started
    if (status.isSeeking) {
      baselinePositionMillis = pos;
      jumpBaselineApplied = true;
    } else {
      // Avoid mistaking the initial resume / seek jump (e.g. 0 -> 120000ms while still buffering)
      // for actual playback advancement.
      const isInitialResumeJump =
        state.initialPositionMillis > 0 &&
        !jumpBaselineApplied &&
        baselinePositionMillis !== null &&
        pos > baselinePositionMillis &&
        Math.abs(pos - state.initialPositionMillis) <= 1500;

      if (baselinePositionMillis === null) {
        baselinePositionMillis = pos;
        if (state.initialPositionMillis > 0 && Math.abs(pos - state.initialPositionMillis) <= 1500) {
          jumpBaselineApplied = true;
        }
      } else if (isInitialResumeJump) {
        baselinePositionMillis = pos;
        jumpBaselineApplied = true;
      } else if (pos > baselinePositionMillis) {
        return {
          ...state,
          phase: "playing",
          hasStartedPlayback: true,
          isPausedBeforeStart: false,
          baselinePositionMillis: pos,
          jumpBaselineApplied,
          errorMessage: null,
        };
      }
    }
  }

  if (
    baselinePositionMillis === state.baselinePositionMillis &&
    jumpBaselineApplied === state.jumpBaselineApplied &&
    isPausedBeforeStart === state.isPausedBeforeStart
  ) {
    return state;
  }

  return {
    ...state,
    baselinePositionMillis,
    jumpBaselineApplied,
    isPausedBeforeStart,
  };
}

export function resolveWatchdogTimeout(
  state: WatchdogSnapshot,
  overrides: { isPaused?: boolean } = {}
): { state: WatchdogSnapshot; action: WatchdogAction } {
  if (state.phase !== "watching" || state.hasStartedPlayback) {
    return { state, action: { type: "none" } };
  }

  if (overrides.isPaused || state.isPausedBeforeStart) {
    return { state, action: { type: "none" } };
  }

  if (state.stage === "detail") {
    return {
      state: {
        ...state,
        phase: "error",
        errorMessage: "載入影片詳情逾時，請重試或返回上一頁",
      },
      action: {
        type: "show_error",
        stage: "detail",
        message: "載入影片詳情逾時，請重試或返回上一頁",
      },
    };
  }

  if (state.isResolving) {
    return {
      state: { ...state, isResolving: false },
      action: { type: "cancel_resolve_to_original" },
    };
  }

  if (state.isLocalFiltered) {
    return {
      state,
      action: { type: "fallback_to_original" },
    };
  }

  return {
    state: {
      ...state,
      phase: "error",
      errorMessage: WATCHDOG_TIMEOUT_ERROR_MESSAGE,
    },
    action: {
      type: "show_error",
      stage: state.stage,
      message: WATCHDOG_TIMEOUT_ERROR_MESSAGE,
    },
  };
}

/**
 * Decide whether a play-stage watchdog timeout should attempt automatic source
 * switching (respecting MAX_AUTO_SOURCE_SWITCHES) instead of immediately showing
 * the error screen.
 */
export function shouldAutoSwitchOnWatchdogTimeout(input: {
  stage: WatchdogStage;
  hasDetail: boolean;
  hasFailedUrl: boolean;
  autoSourceSwitchCount: number;
  maxAutoSourceSwitches?: number;
}): boolean {
  const max = input.maxAutoSourceSwitches ?? MAX_AUTO_SOURCE_SWITCHES;
  return (
    input.stage === "play" &&
    input.hasDetail &&
    input.hasFailedUrl &&
    input.autoSourceSwitchCount < max
  );
}

export function resetWatchdog(state: WatchdogSnapshot): WatchdogSnapshot {
  return {
    ...createInitialWatchdogState(),
    attemptId: state.attemptId + 1,
  };
}

export interface PlayBackActionInput {
  showEpisodeModal: boolean;
  showSourceModal: boolean;
  showSpeedModal: boolean;
  hasError: boolean;
  isLoading: boolean;
  isResolvingAdFilter: boolean;
  hasPlayableUrl: boolean;
  showControls: boolean;
}

export type PlayBackActionResult =
  | "close_episode_modal"
  | "close_source_modal"
  | "close_speed_modal"
  | "hide_controls"
  | "navigate_back";

/**
 * Deterministic back-button priority order for PlayScreen (v4 aligned with TVBox / TV player conventions):
 *  1. Close any open modal (episode / source / speed)
 *  2. In blocked states (error / loading / resolving / no playable URL) -> navigate back immediately
 *     so the user is never trapped on a stuck spinner or error screen
 *  3. During normal playback when controls are visible -> hide controls first
 *  4. Otherwise -> navigate back
 */
export function resolvePlayBackAction(input: PlayBackActionInput): PlayBackActionResult {
  if (input.showEpisodeModal) return "close_episode_modal";
  if (input.showSourceModal) return "close_source_modal";
  if (input.showSpeedModal) return "close_speed_modal";
  if (input.hasError || input.isLoading || input.isResolvingAdFilter || !input.hasPlayableUrl) {
    return "navigate_back";
  }
  if (input.showControls) return "hide_controls";
  return "navigate_back";
}

export interface PlaybackWatchdogControllerOptions {
  timeoutMs?: number;
  onAction: (action: WatchdogAction, snapshot: WatchdogSnapshot) => void;
  getIsPaused?: () => boolean;
}

export class PlaybackWatchdogController {
  private state: WatchdogSnapshot = createInitialWatchdogState();
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private pausedDeferred = false;
  private readonly timeoutMs: number;
  private readonly onAction: (action: WatchdogAction, snapshot: WatchdogSnapshot) => void;
  private readonly getIsPaused?: () => boolean;

  constructor(options: PlaybackWatchdogControllerOptions) {
    this.timeoutMs = options.timeoutMs ?? PLAYBACK_WATCHDOG_TIMEOUT_MS;
    this.onAction = options.onAction;
    this.getIsPaused = options.getIsPaused;
  }

  private clearTimer() {
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  }

  private armTimer(attemptId: number) {
    this.clearTimer();
    this.timerId = setTimeout(() => {
      this.timerId = null;
      if (this.state.attemptId !== attemptId || this.state.phase !== "watching") {
        return;
      }
      const isPaused =
        (this.getIsPaused ? this.getIsPaused() : false) || this.state.isPausedBeforeStart;
      if (isPaused) {
        // Defer timeout while paused: re-schedule so resuming later still has bounded stall protection
        this.pausedDeferred = true;
        this.armTimer(attemptId);
        return;
      }
      const result = resolveWatchdogTimeout(this.state, { isPaused: false });
      this.state = result.state;
      if (result.action.type !== "none") {
        this.onAction(result.action, this.state);
      }
    }, this.timeoutMs);
  }

  public getState(): WatchdogSnapshot {
    return this.state;
  }

  public start(options: WatchdogStartOptions = {}): WatchdogSnapshot {
    this.clearTimer();
    this.pausedDeferred = false;
    this.state = startWatchdog(this.state, options);
    this.armTimer(this.state.attemptId);
    return this.state;
  }

  public updateSource(update: WatchdogSourceUpdate): WatchdogSnapshot {
    this.state = updateWatchdogSource(this.state, update);
    return this.state;
  }

  public notifySeek(targetPositionMillis?: number): WatchdogSnapshot {
    this.state = resetWatchdogBaselineOnSeek(this.state, targetPositionMillis);
    if (this.state.phase === "watching" && !this.pausedDeferred && !this.state.isPausedBeforeStart) {
      this.armTimer(this.state.attemptId);
    }
    return this.state;
  }

  public onPlaybackStatus(status: WatchdogStatusSample | null | undefined): WatchdogSnapshot {
    const prevPaused = this.state.isPausedBeforeStart;
    this.state = evaluatePlaybackStatus(this.state, status);

    if (this.state.phase === "playing") {
      this.pausedDeferred = false;
      this.clearTimer();
      return this.state;
    }

    if (this.state.phase === "watching" && status?.isLoaded) {
      if (this.state.isPausedBeforeStart) {
        // Explicitly paused while waiting to start -> pause timer so stall never falsely fires
        this.pausedDeferred = true;
        this.clearTimer();
      } else if (prevPaused || this.pausedDeferred) {
        // Resumed from pause -> re-arm a fresh full timeout window
        this.pausedDeferred = false;
        this.armTimer(this.state.attemptId);
      } else if (status.isSeeking) {
        // Seeking while still waiting -> re-arm timer so seek buffering doesn't falsely stall
        this.armTimer(this.state.attemptId);
      }
    }

    return this.state;
  }

  public reset(): WatchdogSnapshot {
    this.clearTimer();
    this.pausedDeferred = false;
    this.state = resetWatchdog(this.state);
    return this.state;
  }

  public dispose() {
    this.clearTimer();
    this.pausedDeferred = false;
  }
}

export const STALL_NUDGE_THRESHOLD_MS = 10_000;
export const STALL_SWITCH_THRESHOLD_MS = 18_000;

export type StallRecoveryAction = "none" | "nudge" | "switch_source";

export interface StallCheckInput {
  nowMs: number;
  positionMillis: number | null;
  isLoaded: boolean;
  shouldPlay: boolean;
  isSeeking: boolean;
}

/**
 * Pure mid-playback stall detector for cases where BOTH audio and video freeze
 * after initial playback has already started (e.g. CDN stall, HLS discontinuity hang,
 * or ExoPlayer clock lockup).
 *
 * - Resets immediately whenever `positionMillis` advances.
 * - Suspends tracking when the user explicitly pauses (`shouldPlay === false`) or seeks.
 * - Emits `"nudge"` once after `nudgeThresholdMs` (default 10s) of no progress.
 * - Emits `"switch_source"` once after `switchThresholdMs` (default 18s) if still frozen.
 */
export class MidPlaybackStallMonitor {
  private lastPositionMillis: number | null = null;
  private lastProgressAtMs: number | null = null;
  private stage: "ok" | "nudged" | "switched" = "ok";
  private readonly nudgeThresholdMs: number;
  private readonly switchThresholdMs: number;

  constructor(
    options: { nudgeThresholdMs?: number; switchThresholdMs?: number } = {}
  ) {
    this.nudgeThresholdMs = options.nudgeThresholdMs ?? STALL_NUDGE_THRESHOLD_MS;
    this.switchThresholdMs = options.switchThresholdMs ?? STALL_SWITCH_THRESHOLD_MS;
  }

  public reset(): void {
    this.lastPositionMillis = null;
    this.lastProgressAtMs = null;
    this.stage = "ok";
  }

  public evaluate(input: StallCheckInput): StallRecoveryAction {
    const { nowMs, positionMillis, isLoaded, shouldPlay, isSeeking } = input;

    // Explicit pause, seek, or unloaded state suspends stall timer without false firing.
    if (!isLoaded || !shouldPlay || isSeeking || positionMillis === null || !Number.isFinite(positionMillis)) {
      this.lastProgressAtMs = null;
      this.stage = "ok";
      if (positionMillis !== null && Number.isFinite(positionMillis)) {
        this.lastPositionMillis = positionMillis;
      }
      return "none";
    }

    if (this.lastPositionMillis === null || this.lastProgressAtMs === null) {
      this.lastPositionMillis = positionMillis;
      this.lastProgressAtMs = nowMs;
      this.stage = "ok";
      return "none";
    }

    // Any forward position movement clears the stall state immediately.
    if (positionMillis > this.lastPositionMillis) {
      this.lastPositionMillis = positionMillis;
      this.lastProgressAtMs = nowMs;
      this.stage = "ok";
      return "none";
    }

    const stalledMs = nowMs - this.lastProgressAtMs;
    if (this.stage === "ok" && stalledMs >= this.nudgeThresholdMs) {
      this.stage = "nudged";
      return "nudge";
    }
    if (this.stage === "nudged" && stalledMs >= this.switchThresholdMs) {
      this.stage = "switched";
      return "switch_source";
    }
    return "none";
  }
}
