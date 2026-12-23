/**
 * Pure playback safety helpers (zero React Native dependencies).
 */

const SEEK_END_MARGIN_MS = 1000;

/**
 * Clamp an initial resume seek position so abnormal/NaN/negative/over-duration values
 * never stall or jump ExoPlayer past the end of the stream.
 * Returns 0 when no seek should be executed.
 */
export function clampInitialSeekPosition(
  rawPositionMs: number | undefined | null,
  durationMs?: number | null
): number {
  if (typeof rawPositionMs !== "number" || !Number.isFinite(rawPositionMs) || rawPositionMs <= 0) {
    return 0;
  }

  if (typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0) {
    const maxAllowed = durationMs - SEEK_END_MARGIN_MS;
    if (maxAllowed <= 0) return 0;
    if (rawPositionMs >= maxAllowed) return 0;
  }

  return Math.floor(rawPositionMs);
}

/**
 * Safely parse non-negative integer route params (e.g. episodeIndex, position).
 */
export function parseSafeNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const parsed = parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

/**
 * Determine whether the full-screen loading overlay should be mounted over <Video>.
 * Once playback has started (isPlaying or first frame rendered via onReadyForDisplay),
 * the overlay must unmount so it can never leave a dark veil over live video frames.
 */
export function shouldShowVideoLoadingOverlay(params: {
  hasPlayableUrl: boolean;
  isLoading: boolean;
  hasStartedPlayback: boolean;
  playbackError: string | null;
}): boolean {
  if (params.playbackError) return false;
  if (!params.hasPlayableUrl) return false;
  if (params.hasStartedPlayback) return false;
  return params.isLoading;
}

/**
 * Build a stable Video source object value check helper.
 */
export function normalizePlayableUri(url: string | undefined | null): string | null {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  return trimmed.length > 0 ? trimmed : null;
}
