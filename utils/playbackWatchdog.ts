/**
 * Pure playback watchdog state machine & controller (zero React Native dependencies).
 *
 * Tracks a bounded "waiting to start playback" window (default 15s) per phase and per playable URL:
 *  - Starts when entering PlayScreen, switching episode/source, retrying, or when resolving
 *    yields a concrete playable URL (local filtered playlist or original URL).
 *  - Each new playable URL (including fallback from local playlist to original URL) re-arms
 *    a fresh 15s window via `start()`; resolving time does NOT eat into the URL's budget.
 *  - Disarms as soon as `status.isLoaded && (status.isPlaying || position advanced past baseline)`.
 *  - Does NOT trigger error UI when the user explicitly paused (`isLoaded && !isPlaying && shouldPlay === false`)
 *    or after playback has already started (short buffering dips are ignored).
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
  positionMillis?: number;
  shouldPlay?: boolean;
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

  // Confirmed playing
  if (status.isPlaying) {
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

    // Avoid mistaking the initial resume seek jump (e.g. 0 -> 120000ms while still buffering)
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

  public getState(): WatchdogSnapshot {
    return this.state;
  }

  public start(options: WatchdogStartOptions = {}): WatchdogSnapshot {
    this.clearTimer();
    this.state = startWatchdog(this.state, options);
    const attemptId = this.state.attemptId;

    this.timerId = setTimeout(() => {
      this.timerId = null;
      if (this.state.attemptId !== attemptId) {
        return;
      }
      const isPaused = this.getIsPaused ? this.getIsPaused() : false;
      const result = resolveWatchdogTimeout(this.state, { isPaused });
      this.state = result.state;
      if (result.action.type !== "none") {
        this.onAction(result.action, this.state);
      }
    }, this.timeoutMs);

    return this.state;
  }

  public updateSource(update: WatchdogSourceUpdate): WatchdogSnapshot {
    this.state = updateWatchdogSource(this.state, update);
    return this.state;
  }

  public onPlaybackStatus(status: WatchdogStatusSample | null | undefined): WatchdogSnapshot {
    this.state = evaluatePlaybackStatus(this.state, status);
    if (this.state.phase === "playing") {
      this.clearTimer();
    }
    return this.state;
  }

  public reset(): WatchdogSnapshot {
    this.clearTimer();
    this.state = resetWatchdog(this.state);
    return this.state;
  }

  public dispose() {
    this.clearTimer();
  }
}
