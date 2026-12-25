import {
  LIVE_MAX_RECONNECT_ATTEMPTS,
  LIVE_RECONNECT_BASE_DELAY_MS,
  LIVE_RECONNECT_MAX_DELAY_MS,
  buildPlayLoadEffectKey,
  clampInitialSeekPosition,
  getLiveReconnectDelayMs,
  isPlaybackStatusUriMatch,
  normalizePlayableUri,
  parseSafeNonNegativeInt,
  shouldShowVideoLoadingOverlay,
} from "../playbackHelpers";

describe("playbackHelpers", () => {
  describe("clampInitialSeekPosition", () => {
    it("returns 0 for undefined, null, NaN, zero, or negative values", () => {
      expect(clampInitialSeekPosition(undefined, 120000)).toBe(0);
      expect(clampInitialSeekPosition(null, 120000)).toBe(0);
      expect(clampInitialSeekPosition(Number.NaN, 120000)).toBe(0);
      expect(clampInitialSeekPosition(0, 120000)).toBe(0);
      expect(clampInitialSeekPosition(-5000, 120000)).toBe(0);
    });

    it("returns floored position when strictly within duration margin", () => {
      expect(clampInitialSeekPosition(45234.9, 120000)).toBe(45234);
      expect(clampInitialSeekPosition(30000)).toBe(30000);
    });

    it("returns 0 when position is within 1s of end or past duration", () => {
      expect(clampInitialSeekPosition(119000, 120000)).toBe(0);
      expect(clampInitialSeekPosition(125000, 120000)).toBe(0);
      expect(clampInitialSeekPosition(500, 800)).toBe(0);
    });
  });

  describe("parseSafeNonNegativeInt", () => {
    it("parses valid non-negative integers and falls back on invalid inputs", () => {
      expect(parseSafeNonNegativeInt("0", 5)).toBe(0);
      expect(parseSafeNonNegativeInt("12", 0)).toBe(12);
      expect(parseSafeNonNegativeInt("-3", 0)).toBe(0);
      expect(parseSafeNonNegativeInt("abc", 2)).toBe(2);
      expect(parseSafeNonNegativeInt("", 1)).toBe(1);
      expect(parseSafeNonNegativeInt(undefined, 0)).toBe(0);
    });
  });

  describe("shouldShowVideoLoadingOverlay", () => {
    it("shows only while loading before playback starts with a valid URL and no error", () => {
      expect(
        shouldShowVideoLoadingOverlay({
          hasPlayableUrl: true,
          isLoading: true,
          hasStartedPlayback: false,
          playbackError: null,
        })
      ).toBe(true);

      expect(
        shouldShowVideoLoadingOverlay({
          hasPlayableUrl: true,
          isLoading: true,
          hasStartedPlayback: true,
          playbackError: null,
        })
      ).toBe(false);

      expect(
        shouldShowVideoLoadingOverlay({
          hasPlayableUrl: true,
          isLoading: true,
          hasStartedPlayback: false,
          playbackError: "載入逾時",
        })
      ).toBe(false);

      expect(
        shouldShowVideoLoadingOverlay({
          hasPlayableUrl: false,
          isLoading: true,
          hasStartedPlayback: false,
          playbackError: null,
        })
      ).toBe(false);

      expect(
        shouldShowVideoLoadingOverlay({
          hasPlayableUrl: true,
          isLoading: false,
          hasStartedPlayback: false,
          playbackError: null,
        })
      ).toBe(false);
    });
  });

  describe("normalizePlayableUri", () => {
    it("trims valid strings and rejects empty or non-string values", () => {
      expect(normalizePlayableUri("  https://example.com/a.m3u8  ")).toBe("https://example.com/a.m3u8");
      expect(normalizePlayableUri("   ")).toBeNull();
      expect(normalizePlayableUri(undefined)).toBeNull();
      expect(normalizePlayableUri(null)).toBeNull();
      // v19 local proxy: query token differences must not freeze status updates
      expect(normalizePlayableUri("http://127.0.0.1:12346/adfilter/1/a.m3u8?token=x")).toBe(
        normalizePlayableUri("http://127.0.0.1:12346/adfilter/1/a.m3u8")
      );
    });
  });

  describe("isPlaybackStatusUriMatch", () => {
    it("matches Android expo-av path-only status.uri against remote and local proxy URLs", () => {
      expect(
        isPlaybackStatusUriMatch("/2026/ep1.m3u8", "https://vip.ffzy-online2.com/2026/ep1.m3u8?token=abc")
      ).toBe(true);
      expect(
        isPlaybackStatusUriMatch(
          "/adfilter/1-ab/deadbeef.m3u8",
          "http://127.0.0.1:12346/adfilter/1-ab/deadbeef.m3u8"
        )
      ).toBe(true);
      expect(
        isPlaybackStatusUriMatch("/2026/ep 1.m3u8", "https://example.com/2026/ep%201.m3u8")
      ).toBe(true);
      expect(
        isPlaybackStatusUriMatch(
          "HTTPS://EXAMPLE.COM/2026/ep1.m3u8?t=2",
          "https://example.com/2026/ep1.m3u8?t=1"
        )
      ).toBe(true);
    });

    it("rejects mismatched paths, mismatched hosts, and empty values", () => {
      expect(isPlaybackStatusUriMatch("/2026/ep1.m3u8", "https://example.com/2026/ep2.m3u8")).toBe(false);
      expect(
        isPlaybackStatusUriMatch(
          "/adfilter/1/old.m3u8",
          "http://127.0.0.1:12346/adfilter/2/new.m3u8"
        )
      ).toBe(false);
      expect(
        isPlaybackStatusUriMatch(
          "https://old-source.example.com/index.m3u8",
          "https://new-source.example.com/index.m3u8"
        )
      ).toBe(false);
      expect(
        isPlaybackStatusUriMatch(
          "https://example.com/old-ep.m3u8",
          "https://example.com/ep1.m3u8"
        )
      ).toBe(false);
      expect(isPlaybackStatusUriMatch("", "https://example.com/ep1.m3u8")).toBe(false);
      expect(isPlaybackStatusUriMatch(null, "https://example.com/ep1.m3u8")).toBe(false);
      expect(isPlaybackStatusUriMatch("/ep1.m3u8", undefined)).toBe(false);
    });
  });

  describe("buildPlayLoadEffectKey", () => {
    it("stays identical regardless of title and changes only on playback identity fields", () => {
      const k1 = buildPlayLoadEffectKey({ source: "lzi", id: "42", episodeIndex: 0, position: 1000 });
      const k2 = buildPlayLoadEffectKey({ source: "lzi", id: "42", episodeIndex: 0, position: 1000 });
      expect(k1).toBe(k2);

      // Changing source, id, episodeIndex, or position updates key
      expect(buildPlayLoadEffectKey({ source: "ffzy", id: "42", episodeIndex: 0, position: 1000 })).not.toBe(k1);
      expect(buildPlayLoadEffectKey({ source: "lzi", id: "43", episodeIndex: 0, position: 1000 })).not.toBe(k1);
      expect(buildPlayLoadEffectKey({ source: "lzi", id: "42", episodeIndex: 1, position: 1000 })).not.toBe(k1);
      expect(buildPlayLoadEffectKey({ source: "lzi", id: "42", episodeIndex: 0, position: 2000 })).not.toBe(k1);
    });
  });

  describe("LivePlayer reconnect backoff helpers", () => {
    it("computes bounded exponential backoff delays with finite max attempts", () => {
      expect(LIVE_MAX_RECONNECT_ATTEMPTS).toBe(3);
      expect(getLiveReconnectDelayMs(0)).toBe(LIVE_RECONNECT_BASE_DELAY_MS);
      expect(getLiveReconnectDelayMs(1)).toBe(2000);
      expect(getLiveReconnectDelayMs(2)).toBe(4000);
      expect(getLiveReconnectDelayMs(3)).toBe(LIVE_RECONNECT_MAX_DELAY_MS);
      expect(getLiveReconnectDelayMs(10)).toBe(LIVE_RECONNECT_MAX_DELAY_MS);
      expect(getLiveReconnectDelayMs(-1)).toBe(LIVE_RECONNECT_BASE_DELAY_MS);
    });
  });
});
