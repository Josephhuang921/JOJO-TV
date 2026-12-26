/**
 * Pure coordinate/time conversion helpers for progress bar touch scrubbing.
 * No React Native dependencies so they are deterministic and unit-testable.
 */

export function clampProgressRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) {
    return 0;
  }
  if (ratio < 0) return 0;
  if (ratio > 1) return 1;
  return ratio;
}

export function locationXToProgressRatio(locationX: number, trackWidth: number): number {
  if (!Number.isFinite(locationX) || !Number.isFinite(trackWidth) || trackWidth <= 0) {
    return 0;
  }
  return clampProgressRatio(locationX / trackWidth);
}

export function progressRatioToPositionMs(ratio: number, durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return 0;
  }
  const safeDuration = Math.floor(durationMs);
  const clampedRatio = clampProgressRatio(ratio);
  return Math.min(safeDuration, Math.max(0, Math.round(clampedRatio * safeDuration)));
}

export function computeScrubTarget(
  locationX: number,
  trackWidth: number,
  durationMs: number
): { ratio: number; targetMs: number } {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return { ratio: 0, targetMs: 0 };
  }
  const ratio = locationXToProgressRatio(locationX, trackWidth);
  const targetMs = progressRatioToPositionMs(ratio, durationMs);
  return { ratio, targetMs };
}

export function resolveClampedSeekTargetMs(
  targetMs: number,
  durationMs: number
): number | null {
  if (!Number.isFinite(targetMs)) {
    return null;
  }
  const flooredTarget = Math.floor(targetMs);
  if (Number.isFinite(durationMs) && durationMs > 0) {
    return Math.min(Math.floor(durationMs), Math.max(0, flooredTarget));
  }
  return Math.max(0, flooredTarget);
}
