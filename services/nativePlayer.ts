import { NativeEventEmitter, NativeModules, Platform } from "react-native";
import type { AVPlaybackStatus } from "expo-av";
import { sanitizePlaybackErrorDetail } from "../utils/playbackError";

export type PlaybackEngine = "legacy" | "native";

export const DEFAULT_PLAYBACK_ENGINE: PlaybackEngine = "legacy";

export function normalizePlaybackEngine(value: unknown): PlaybackEngine {
  return value === "native" ? "native" : DEFAULT_PLAYBACK_ENGINE;
}

export type NativePlayerState =
  | "idle"
  | "loading"
  | "buffering"
  | "ready"
  | "playing"
  | "paused"
  | "ended"
  | "error";

export interface NativePlayerStatus {
  state: NativePlayerState;
  positionMs: number;
  /** Real media duration in milliseconds, or -1 when unknown. */
  durationMs: number;
  isBuffering: boolean;
  isPlaying: boolean;
}

export interface NativePlayerError {
  code: string;
  message: string;
  /** Hostname only (never full URL or signing token). */
  host: string;
}

export interface NativePlayerLoadOptions {
  startPositionMs?: number;
  headers?: Record<string, string>;
  rate?: number;
  autoplay?: boolean;
}

export interface NativePlayerSubscription {
  remove: () => void;
}

interface NativePlayerBridge {
  load: (url: string, options?: NativePlayerLoadOptions | null) => Promise<void>;
  play: () => Promise<boolean>;
  pause: () => Promise<boolean>;
  seekTo: (positionMs: number) => Promise<boolean>;
  setRate: (rate: number) => Promise<boolean>;
  getStatus: () => Promise<NativePlayerStatus>;
  release: () => Promise<void>;
  addListener?: (eventName: string) => void;
  removeListeners?: (count: number) => void;
}

export const NATIVE_PLAYER_MODULE_NAME = "OrionNativePlayer";
export const NATIVE_PLAYER_EVENT_STATUS = "OrionNativePlayerStatus";
export const NATIVE_PLAYER_EVENT_ERROR = "OrionNativePlayerError";
export const NATIVE_PLAYER_EVENT_ENDED = "OrionNativePlayerEnded";
export const NATIVE_PLAYER_EVENT_AUDIO_SESSION = "OrionNativePlayerAudioSession";

export const IDLE_NATIVE_PLAYER_STATUS: NativePlayerStatus = {
  state: "idle",
  positionMs: 0,
  durationMs: -1,
  isBuffering: false,
  isPlaying: false,
};

const VALID_STATES: ReadonlySet<string> = new Set<NativePlayerState>([
  "idle",
  "loading",
  "buffering",
  "ready",
  "playing",
  "paused",
  "ended",
  "error",
]);

function getBridge(): NativePlayerBridge | null {
  if (Platform.OS !== "android") {
    return null;
  }
  const mod = (NativeModules as Record<string, unknown> | undefined)?.[
    NATIVE_PLAYER_MODULE_NAME
  ] as Partial<NativePlayerBridge> | undefined;
  if (
    !mod ||
    typeof mod.load !== "function" ||
    typeof mod.play !== "function" ||
    typeof mod.pause !== "function" ||
    typeof mod.seekTo !== "function" ||
    typeof mod.setRate !== "function" ||
    typeof mod.getStatus !== "function" ||
    typeof mod.release !== "function"
  ) {
    return null;
  }
  return mod as NativePlayerBridge;
}

let cachedEmitter: NativeEventEmitter | null = null;
let cachedEmitterBridge: NativePlayerBridge | null = null;

function getEmitter(): NativeEventEmitter | null {
  const bridge = getBridge();
  if (!bridge) {
    cachedEmitter = null;
    cachedEmitterBridge = null;
    return null;
  }
  if (!cachedEmitter || cachedEmitterBridge !== bridge) {
    cachedEmitter = new NativeEventEmitter(bridge as any);
    cachedEmitterBridge = bridge;
  }
  return cachedEmitter;
}

export function isNativePlayerAvailable(): boolean {
  return getBridge() !== null;
}

/**
 * Normalize raw native status payloads safely so malformed values never propagate NaN/undefined.
 */
export function normalizeNativePlayerStatus(raw: unknown): NativePlayerStatus {
  if (!raw || typeof raw !== "object") {
    return { ...IDLE_NATIVE_PLAYER_STATUS };
  }
  const obj = raw as Record<string, unknown>;
  const rawState = typeof obj.state === "string" ? obj.state : "idle";
  const state: NativePlayerState = VALID_STATES.has(rawState)
    ? (rawState as NativePlayerState)
    : "idle";
  const positionMs =
    typeof obj.positionMs === "number" && Number.isFinite(obj.positionMs) && obj.positionMs >= 0
      ? Math.floor(obj.positionMs)
      : 0;
  const durationMs =
    typeof obj.durationMs === "number" && Number.isFinite(obj.durationMs) && obj.durationMs > 0
      ? Math.floor(obj.durationMs)
      : -1;
  return {
    state,
    positionMs,
    durationMs,
    isBuffering: Boolean(obj.isBuffering),
    isPlaying: Boolean(obj.isPlaying),
  };
}

/**
 * Normalize raw native error payloads, ensuring `host` never leaks a full URL or token.
 */
export function normalizeNativePlayerError(raw: unknown): NativePlayerError {
  if (!raw || typeof raw !== "object") {
    return { code: "UNKNOWN", message: "Unknown native player error", host: "" };
  }
  const obj = raw as Record<string, unknown>;
  const code = typeof obj.code === "string" && obj.code.trim() ? obj.code.trim() : "UNKNOWN";
  const rawMessage = typeof obj.message === "string" ? obj.message.trim() : "";
  const message =
    (rawMessage ? sanitizePlaybackErrorDetail(rawMessage, 300) : undefined) ||
    "Unknown native player error";
  const rawHost = typeof obj.host === "string" ? obj.host.trim() : "";
  // Strip any accidental scheme/path/query/userinfo so only hostname survives
  const hostMatch = rawHost.match(/^(?:[a-zA-Z][a-zA-Z0-9+.-]*:\/\/)?(?:[^@/]*@)?([^/?#:]+)/);
  const host = hostMatch?.[1] || "";
  return { code, message, host };
}

/**
 * Map a native Media3 status event into the expo-av AVPlaybackStatus shape consumed
 * by playerStore, PlayerControls, SeekingBar, PlaybackWatchdogController, and StallMonitor.
 *
 * Uses Media3's real durationMs directly (never fabricates/estimates duration).
 * When Media3 reports durationMs <= 0 / -1, `durationMillis` is left `undefined`.
 */
export function mapNativeStatusToAVStatus(
  rawStatus: NativePlayerStatus,
  activeUrl: string,
  rate = 1.0
): AVPlaybackStatus {
  const status = normalizeNativePlayerStatus(rawStatus);

  if (status.state === "error") {
    return {
      isLoaded: false,
      error: "native_player_error",
    };
  }

  if (status.state === "idle") {
    return {
      isLoaded: false,
    };
  }

  return {
    isLoaded: true,
    uri: activeUrl,
    progressUpdateIntervalMillis: 500,
    durationMillis: status.durationMs > 0 ? status.durationMs : undefined,
    positionMillis: status.positionMs,
    shouldPlay: status.state !== "paused",
    isPlaying: status.isPlaying,
    isBuffering: status.isBuffering,
    rate: Number.isFinite(rate) && rate > 0 ? rate : 1.0,
    shouldCorrectPitch: true,
    volume: 1.0,
    isMuted: false,
    isLooping: false,
    didJustFinish: status.state === "ended",
    audioPan: 0,
  };
}

export const nativePlayer = {
  isAvailable: isNativePlayerAvailable,

  async load(url: string, options?: NativePlayerLoadOptions): Promise<void> {
    const bridge = getBridge();
    if (!bridge) {
      throw new Error("NATIVE_PLAYER_UNAVAILABLE");
    }
    const cleanOptions: NativePlayerLoadOptions = {
      ...(options?.startPositionMs !== undefined &&
      Number.isFinite(options.startPositionMs) &&
      options.startPositionMs > 0
        ? { startPositionMs: Math.floor(options.startPositionMs) }
        : {}),
      ...(options?.headers ? { headers: options.headers } : {}),
      ...(options?.rate !== undefined && Number.isFinite(options.rate)
        ? { rate: options.rate }
        : {}),
      ...(options?.autoplay !== undefined ? { autoplay: options.autoplay } : {}),
    };
    await bridge.load(url, cleanOptions);
  },

  async play(): Promise<boolean> {
    const bridge = getBridge();
    if (!bridge) return false;
    return bridge.play();
  },

  async pause(): Promise<boolean> {
    const bridge = getBridge();
    if (!bridge) return false;
    return bridge.pause();
  },

  async seekTo(positionMs: number): Promise<boolean> {
    const bridge = getBridge();
    if (!bridge) return false;
    const safeMs = Number.isFinite(positionMs) && positionMs >= 0 ? Math.floor(positionMs) : 0;
    return bridge.seekTo(safeMs);
  },

  async setRate(rate: number): Promise<boolean> {
    const bridge = getBridge();
    if (!bridge) return false;
    const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1.0;
    return bridge.setRate(safeRate);
  },

  async getStatus(): Promise<NativePlayerStatus> {
    const bridge = getBridge();
    if (!bridge) {
      return { ...IDLE_NATIVE_PLAYER_STATUS };
    }
    const raw = await bridge.getStatus();
    return normalizeNativePlayerStatus(raw);
  },

  async release(): Promise<void> {
    const bridge = getBridge();
    if (!bridge) return;
    await bridge.release();
  },

  onStatus(listener: (status: NativePlayerStatus) => void): NativePlayerSubscription {
    const emitter = getEmitter();
    if (!emitter) return { remove: () => {} };
    const sub = emitter.addListener(NATIVE_PLAYER_EVENT_STATUS, (payload: unknown) => {
      listener(normalizeNativePlayerStatus(payload));
    });
    return { remove: () => sub.remove() };
  },

  onError(listener: (error: NativePlayerError) => void): NativePlayerSubscription {
    const emitter = getEmitter();
    if (!emitter) return { remove: () => {} };
    const sub = emitter.addListener(NATIVE_PLAYER_EVENT_ERROR, (payload: unknown) => {
      listener(normalizeNativePlayerError(payload));
    });
    return { remove: () => sub.remove() };
  },

  onEnded(listener: () => void): NativePlayerSubscription {
    const emitter = getEmitter();
    if (!emitter) return { remove: () => {} };
    const sub = emitter.addListener(NATIVE_PLAYER_EVENT_ENDED, () => {
      listener();
    });
    return { remove: () => sub.remove() };
  },

  onAudioSessionChanged(
    listener: (audioSessionId: number) => void
  ): NativePlayerSubscription {
    const emitter = getEmitter();
    if (!emitter) return { remove: () => {} };
    const sub = emitter.addListener(NATIVE_PLAYER_EVENT_AUDIO_SESSION, (payload: unknown) => {
      if (!payload || typeof payload !== "object") return;
      const rawId = (payload as Record<string, unknown>).audioSessionId;
      if (typeof rawId === "number" && Number.isFinite(rawId) && rawId > 0) {
        listener(Math.floor(rawId));
      }
    });
    return { remove: () => sub.remove() };
  },
};

/**
 * Adapter that lets playerStore (seek / togglePlayPause / setPlaybackRate / replay)
 * and PlayScreen (AppState pause / StallMonitor nudge) drive the native Media3 engine
 * through the same method surface as expo-av's Video ref.
 */
export function createNativePlayerVideoHandle(
  getContext: () => { url: string | undefined; rate: number }
) {
  return {
    playAsync: async () => {
      await nativePlayer.play();
    },
    pauseAsync: async () => {
      await nativePlayer.pause();
    },
    setPositionAsync: async (positionMs: number) => {
      const ok = await nativePlayer.seekTo(positionMs);
      if (!ok) {
        throw new Error("NATIVE_PLAYER_SEEK_FAILED");
      }
    },
    setRateAsync: async (rate: number) => {
      const ok = await nativePlayer.setRate(rate);
      if (!ok) {
        throw new Error("NATIVE_PLAYER_RATE_FAILED");
      }
    },
    getStatusAsync: async (): Promise<AVPlaybackStatus> => {
      const raw = await nativePlayer.getStatus();
      const { url, rate } = getContext();
      return mapNativeStatusToAVStatus(raw, url || "", rate);
    },
    replayAsync: async () => {
      await nativePlayer.seekTo(0);
      await nativePlayer.play();
    },
  };
}
