import {
  clampInitialSeekPosition,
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
    });
  });
});
