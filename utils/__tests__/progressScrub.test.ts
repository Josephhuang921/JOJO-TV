import {
  clampProgressRatio,
  computeScrubTarget,
  locationXToProgressRatio,
  progressRatioToPositionMs,
  resolveClampedSeekTargetMs,
} from "../progressScrub";

describe("utils/progressScrub", () => {
  describe("clampProgressRatio", () => {
    it("clamps out-of-range and non-finite values to [0, 1]", () => {
      expect(clampProgressRatio(-0.5)).toBe(0);
      expect(clampProgressRatio(0)).toBe(0);
      expect(clampProgressRatio(0.42)).toBe(0.42);
      expect(clampProgressRatio(1)).toBe(1);
      expect(clampProgressRatio(2.3)).toBe(1);
      expect(clampProgressRatio(Number.NaN)).toBe(0);
      expect(clampProgressRatio(Number.POSITIVE_INFINITY)).toBe(0);
      expect(clampProgressRatio(Number.NEGATIVE_INFINITY)).toBe(0);
    });
  });

  describe("locationXToProgressRatio", () => {
    it("maps coordinates to clamped ratio and guards invalid widths", () => {
      expect(locationXToProgressRatio(0, 300)).toBe(0);
      expect(locationXToProgressRatio(150, 300)).toBe(0.5);
      expect(locationXToProgressRatio(300, 300)).toBe(1);
      expect(locationXToProgressRatio(-40, 300)).toBe(0);
      expect(locationXToProgressRatio(450, 300)).toBe(1);

      expect(locationXToProgressRatio(100, 0)).toBe(0);
      expect(locationXToProgressRatio(100, -100)).toBe(0);
      expect(locationXToProgressRatio(Number.NaN, 300)).toBe(0);
      expect(locationXToProgressRatio(100, Number.NaN)).toBe(0);
    });
  });

  describe("progressRatioToPositionMs", () => {
    it("converts ratio to bounded integer milliseconds", () => {
      expect(progressRatioToPositionMs(0, 120000)).toBe(0);
      expect(progressRatioToPositionMs(0.25, 120000)).toBe(30000);
      expect(progressRatioToPositionMs(1, 120000)).toBe(120000);
      expect(progressRatioToPositionMs(1.5, 120000)).toBe(120000);
      expect(progressRatioToPositionMs(-0.2, 120000)).toBe(0);
      expect(progressRatioToPositionMs(0.999999, 1000.8)).toBe(1000);

      expect(progressRatioToPositionMs(0.5, 0)).toBe(0);
      expect(progressRatioToPositionMs(0.5, -5000)).toBe(0);
      expect(progressRatioToPositionMs(0.5, Number.NaN)).toBe(0);
    });
  });

  describe("computeScrubTarget", () => {
    it("returns both clamped ratio and positionMs, or zeros when duration/width invalid", () => {
      expect(computeScrubTarget(75, 300, 120000)).toEqual({
        ratio: 0.25,
        targetMs: 30000,
      });
      expect(computeScrubTarget(999, 300, 120000)).toEqual({
        ratio: 1,
        targetMs: 120000,
      });
      expect(computeScrubTarget(150, 300, 0)).toEqual({
        ratio: 0,
        targetMs: 0,
      });
      expect(computeScrubTarget(150, 0, 120000)).toEqual({
        ratio: 0,
        targetMs: 0,
      });
      expect(computeScrubTarget(Number.NaN, 300, 120000)).toEqual({
        ratio: 0,
        targetMs: 0,
      });
    });
  });

  describe("resolveClampedSeekTargetMs", () => {
    it("clamps absolute targets against effective duration and rejects non-finite values", () => {
      expect(resolveClampedSeekTargetMs(45000.9, 120000)).toBe(45000);
      expect(resolveClampedSeekTargetMs(-1000, 120000)).toBe(0);
      expect(resolveClampedSeekTargetMs(200000, 120000)).toBe(120000);
      expect(resolveClampedSeekTargetMs(95000, 0)).toBe(95000);
      expect(resolveClampedSeekTargetMs(-500, 0)).toBe(0);
      expect(resolveClampedSeekTargetMs(Number.NaN, 120000)).toBeNull();
      expect(resolveClampedSeekTargetMs(Number.POSITIVE_INFINITY, 120000)).toBeNull();
    });
  });
});
