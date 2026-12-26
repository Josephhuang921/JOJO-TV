const mockListeners = new Map<string, (payload: unknown) => void>();

jest.mock("react-native", () => ({
  Platform: { OS: "android" },
  NativeModules: {},
  NativeEventEmitter: jest.fn().mockImplementation(() => ({
    addListener: jest.fn((eventName: string, handler: (payload: unknown) => void) => {
      mockListeners.set(eventName, handler);
      return {
        remove: jest.fn(() => {
          mockListeners.delete(eventName);
        }),
      };
    }),
  })),
}));

import { NativeModules, Platform } from "react-native";
import { classifyPlaybackError } from "../../utils/playbackError";
import {
  DEFAULT_PLAYBACK_ENGINE,
  IDLE_NATIVE_PLAYER_STATUS,
  NATIVE_PLAYER_EVENT_AUDIO_SESSION,
  NATIVE_PLAYER_EVENT_ENDED,
  NATIVE_PLAYER_EVENT_ERROR,
  NATIVE_PLAYER_EVENT_STATUS,
  NATIVE_PLAYER_MODULE_NAME,
  createNativePlayerVideoHandle,
  isNativePlayerAvailable,
  mapNativeStatusToAVStatus,
  nativePlayer,
  normalizeNativePlayerError,
  normalizeNativePlayerStatus,
  normalizePlaybackEngine,
} from "../nativePlayer";

const mockNativeModule: Record<string, jest.Mock> = {
  load: jest.fn(async () => undefined),
  play: jest.fn(async () => true),
  pause: jest.fn(async () => true),
  seekTo: jest.fn(async () => true),
  setRate: jest.fn(async () => true),
  getStatus: jest.fn(async () => ({
    state: "playing",
    positionMs: 12345,
    durationMs: 60000,
    isBuffering: false,
    isPlaying: true,
  })),
  release: jest.fn(async () => undefined),
  addListener: jest.fn(),
  removeListeners: jest.fn(),
};

describe("nativePlayer adapter", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (Platform as { OS: string }).OS = "android";
    delete (NativeModules as Record<string, unknown>)[NATIVE_PLAYER_MODULE_NAME];
    mockListeners.clear();
  });

  it("normalizes playbackEngine safely with legacy default", () => {
    expect(DEFAULT_PLAYBACK_ENGINE).toBe("legacy");
    expect(normalizePlaybackEngine(undefined)).toBe("legacy");
    expect(normalizePlaybackEngine(null)).toBe("legacy");
    expect(normalizePlaybackEngine("unknown")).toBe("legacy");
    expect(normalizePlaybackEngine("legacy")).toBe("legacy");
    expect(normalizePlaybackEngine("native")).toBe("native");
  });

  it("falls back safely without crashing when native module is missing", async () => {
    expect(isNativePlayerAvailable()).toBe(false);
    await expect(nativePlayer.load("https://example.com/a.m3u8")).rejects.toThrow(
      "NATIVE_PLAYER_UNAVAILABLE"
    );
    expect(await nativePlayer.play()).toBe(false);
    expect(await nativePlayer.pause()).toBe(false);
    expect(await nativePlayer.seekTo(5000)).toBe(false);
    expect(await nativePlayer.setRate(1.5)).toBe(false);
    expect(await nativePlayer.getStatus()).toEqual(IDLE_NATIVE_PLAYER_STATUS);
    await expect(nativePlayer.release()).resolves.toBeUndefined();

    const statusSub = nativePlayer.onStatus(() => {});
    const errorSub = nativePlayer.onError(() => {});
    const endedSub = nativePlayer.onEnded(() => {});
    const sessionSub = nativePlayer.onAudioSessionChanged(() => {});
    expect(() => statusSub.remove()).not.toThrow();
    expect(() => errorSub.remove()).not.toThrow();
    expect(() => endedSub.remove()).not.toThrow();
    expect(() => sessionSub.remove()).not.toThrow();
  });

  it("reports unavailable on non-Android platforms even if module exists", () => {
    (Platform as { OS: string }).OS = "ios";
    (NativeModules as Record<string, unknown>)[NATIVE_PLAYER_MODULE_NAME] = mockNativeModule;
    expect(isNativePlayerAvailable()).toBe(false);
  });

  it("normalizes native status and preserves -1 for unknown duration", () => {
    expect(normalizeNativePlayerStatus(null)).toEqual(IDLE_NATIVE_PLAYER_STATUS);
    expect(
      normalizeNativePlayerStatus({
        state: "bogus",
        positionMs: -100,
        durationMs: 0,
        isBuffering: 1,
        isPlaying: 0,
      })
    ).toEqual({
      state: "idle",
      positionMs: 0,
      durationMs: -1,
      isBuffering: true,
      isPlaying: false,
    });
    expect(
      normalizeNativePlayerStatus({
        state: "playing",
        positionMs: 1234.9,
        durationMs: 90000.4,
        isBuffering: false,
        isPlaying: true,
      })
    ).toEqual({
      state: "playing",
      positionMs: 1234,
      durationMs: 90000,
      isBuffering: false,
      isPlaying: true,
    });
  });

  it("strips scheme, path, query, userinfo, and port from error host", () => {
    expect(
      normalizeNativePlayerError({
        code: "ERROR_CODE_IO_BAD_HTTP_STATUS",
        message: "HTTP response code 404",
        host: "https://user:pass@cdn.example.com:8443/live/seg.m3u8?token=secret123",
      })
    ).toEqual({
      code: "ERROR_CODE_IO_BAD_HTTP_STATUS",
      message: "HTTP response code 404",
      host: "cdn.example.com",
    });

    expect(normalizeNativePlayerError(undefined)).toEqual({
      code: "UNKNOWN",
      message: "Unknown native player error",
      host: "",
    });
  });

  it("preserves SSL_TRUST_ANCHOR code and sanitizes leaked URL/token from error message and host", () => {
    const normalized = normalizeNativePlayerError({
      code: "SSL_TRUST_ANCHOR",
      message:
        "SSLHandshakeException on https://user:pw@vip.ffzy-online2.com:443/2026/index.m3u8?token=SECRET_TOK&sig=XYZ",
      host: "https://user:pw@vip.ffzy-online2.com:443/2026/index.m3u8?token=SECRET_TOK",
    });

    expect(normalized.code).toBe("SSL_TRUST_ANCHOR");
    expect(normalized.host).toBe("vip.ffzy-online2.com");
    expect(normalized.message).toContain("[host:vip.ffzy-online2.com:443]");
    expect(normalized.message).not.toContain("SECRET_TOK");
    expect(normalized.message).not.toContain("XYZ");
    expect(normalized.message).not.toContain("/2026/index.m3u8");
    expect(normalized.message).not.toContain("user:pw");

    expect(classifyPlaybackError(`${normalized.code}: ${normalized.message}`)).toMatchObject({
      type: "ssl",
      subType: "ssl",
    });
  });

  it("passes custom request headers unchanged to native load bridge", async () => {
    (NativeModules as Record<string, unknown>)[NATIVE_PLAYER_MODULE_NAME] = mockNativeModule;
    const headers = {
      Referer: "https://vip.ffzy-online2.com/",
      "User-Agent": "Mozilla/5.0 (Linux; Android 11) JOJO-TV",
      "X-Custom-Header": "value-123",
    };

    await nativePlayer.load("https://vip.ffzy-online2.com/2026/index.m3u8", {
      headers,
      startPositionMs: 0,
      autoplay: true,
    });

    expect(mockNativeModule.load).toHaveBeenCalledWith(
      "https://vip.ffzy-online2.com/2026/index.m3u8",
      {
        headers,
        autoplay: true,
      }
    );
  });

  it("maps native status to expo-av AVPlaybackStatus shape using real duration only", () => {
    const url = "https://cdn.example.com/ep1.m3u8";

    expect(mapNativeStatusToAVStatus(IDLE_NATIVE_PLAYER_STATUS, url)).toEqual({
      isLoaded: false,
    });

    expect(
      mapNativeStatusToAVStatus(
        { state: "error", positionMs: 0, durationMs: -1, isBuffering: false, isPlaying: false },
        url
      )
    ).toEqual({
      isLoaded: false,
      error: "native_player_error",
    });

    const playing = mapNativeStatusToAVStatus(
      { state: "playing", positionMs: 5000, durationMs: 120000, isBuffering: false, isPlaying: true },
      url,
      1.25
    );
    expect(playing.isLoaded).toBe(true);
    if (playing.isLoaded) {
      expect(playing.uri).toBe(url);
      expect(playing.positionMillis).toBe(5000);
      expect(playing.durationMillis).toBe(120000);
      expect(playing.isPlaying).toBe(true);
      expect(playing.shouldPlay).toBe(true);
      expect(playing.didJustFinish).toBe(false);
      expect(playing.rate).toBe(1.25);
    }

    const unknownDur = mapNativeStatusToAVStatus(
      { state: "buffering", positionMs: 1000, durationMs: -1, isBuffering: true, isPlaying: false },
      url
    );
    expect(unknownDur.isLoaded).toBe(true);
    if (unknownDur.isLoaded) {
      expect(unknownDur.durationMillis).toBeUndefined();
      expect(unknownDur.isBuffering).toBe(true);
    }

    const paused = mapNativeStatusToAVStatus(
      { state: "paused", positionMs: 7000, durationMs: 120000, isBuffering: false, isPlaying: false },
      url
    );
    expect(paused.isLoaded).toBe(true);
    if (paused.isLoaded) {
      expect(paused.shouldPlay).toBe(false);
      expect(paused.isPlaying).toBe(false);
    }

    const ended = mapNativeStatusToAVStatus(
      { state: "ended", positionMs: 120000, durationMs: 120000, isBuffering: false, isPlaying: false },
      url
    );
    expect(ended.isLoaded).toBe(true);
    if (ended.isLoaded) {
      expect(ended.didJustFinish).toBe(true);
    }
  });

  it("bridges module methods, events, and video handle adapter when native module is present", async () => {
    (NativeModules as Record<string, unknown>)[NATIVE_PLAYER_MODULE_NAME] = mockNativeModule;
    expect(isNativePlayerAvailable()).toBe(true);

    await nativePlayer.load("https://cdn.example.com/ep1.m3u8", {
      startPositionMs: 15000.8,
      headers: { Referer: "https://ref.example.com" },
      rate: 1.5,
      autoplay: true,
    });
    expect(mockNativeModule.load).toHaveBeenCalledWith("https://cdn.example.com/ep1.m3u8", {
      startPositionMs: 15000,
      headers: { Referer: "https://ref.example.com" },
      rate: 1.5,
      autoplay: true,
    });

    const onStatus = jest.fn();
    const onError = jest.fn();
    const onEnded = jest.fn();
    const onSession = jest.fn();
    const sub1 = nativePlayer.onStatus(onStatus);
    const sub2 = nativePlayer.onError(onError);
    const sub3 = nativePlayer.onEnded(onEnded);
    const sub4 = nativePlayer.onAudioSessionChanged(onSession);

    mockListeners.get(NATIVE_PLAYER_EVENT_STATUS)?.({
      state: "playing",
      positionMs: 2000,
      durationMs: 60000,
      isBuffering: false,
      isPlaying: true,
    });
    mockListeners.get(NATIVE_PLAYER_EVENT_ERROR)?.({
      code: "ERR_NET",
      message: "SocketTimeoutException",
      host: "https://cdn.example.com/ep1.m3u8?token=abc",
    });
    mockListeners.get(NATIVE_PLAYER_EVENT_ENDED)?.({});
    mockListeners.get(NATIVE_PLAYER_EVENT_AUDIO_SESSION)?.({ audioSessionId: 0 });
    mockListeners.get(NATIVE_PLAYER_EVENT_AUDIO_SESSION)?.({ audioSessionId: -5 });
    mockListeners.get(NATIVE_PLAYER_EVENT_AUDIO_SESSION)?.({ audioSessionId: "bad" });
    mockListeners.get(NATIVE_PLAYER_EVENT_AUDIO_SESSION)?.({ audioSessionId: 42.7 });

    expect(onStatus).toHaveBeenCalledWith({
      state: "playing",
      positionMs: 2000,
      durationMs: 60000,
      isBuffering: false,
      isPlaying: true,
    });
    expect(onError).toHaveBeenCalledWith({
      code: "ERR_NET",
      message: "SocketTimeoutException",
      host: "cdn.example.com",
    });
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect(onSession).toHaveBeenCalledTimes(1);
    expect(onSession).toHaveBeenCalledWith(42);

    const handle = createNativePlayerVideoHandle(() => ({
      url: "https://cdn.example.com/ep1.m3u8",
      rate: 1.25,
    }));
    await handle.playAsync();
    await handle.pauseAsync();
    await handle.setPositionAsync(30000);
    await handle.setRateAsync(2.0);
    const status = await handle.getStatusAsync();
    await handle.replayAsync();

    expect(mockNativeModule.play).toHaveBeenCalled();
    expect(mockNativeModule.pause).toHaveBeenCalled();
    expect(mockNativeModule.seekTo).toHaveBeenCalledWith(30000);
    expect(mockNativeModule.setRate).toHaveBeenCalledWith(2.0);
    expect(mockNativeModule.seekTo).toHaveBeenCalledWith(0);
    expect(status.isLoaded).toBe(true);
    if (status.isLoaded) {
      expect(status.durationMillis).toBe(60000);
      expect(status.positionMillis).toBe(12345);
      expect(status.uri).toBe("https://cdn.example.com/ep1.m3u8");
    }

    sub1.remove();
    sub2.remove();
    sub3.remove();
    sub4.remove();
  });
});
