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
  if (!trimmed) return null;
  let normalized = trimmed;
  try {
    normalized = decodeURIComponent(trimmed);
  } catch {
    // keep raw on malformed escapes
  }
  // Local ad-filter proxy URLs may gain/lose query tokens between resolve and
  // native status events; compare path only so status updates are not frozen.
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(normalized)) {
    normalized = normalized.split(/[?#]/)[0];
  }
  return normalized;
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Extract the decoded pathname (without scheme, host, port, query, or hash) from a URL or path.
 */
function extractUriPath(uri: string): string | null {
  const withoutFragmentOrQuery = uri.split(/[?#]/)[0];
  if (!withoutFragmentOrQuery) return null;
  if (withoutFragmentOrQuery.startsWith("/")) {
    return safeDecodeUri(withoutFragmentOrQuery);
  }
  const fileMatch = withoutFragmentOrQuery.match(/^file:\/\/(\/.*)$/i);
  if (fileMatch) {
    return safeDecodeUri(fileMatch[1]);
  }
  const schemeMatch = withoutFragmentOrQuery.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]+(\/.*)?$/);
  if (schemeMatch) {
    return safeDecodeUri(schemeMatch[1] || "/");
  }
  return null;
}

/**
 * Compare a native AVPlaybackStatus `uri` against the active playable URL.
 *
 * On Android, expo-av's PlayerData.getStatus() populates `status.uri` with `mUri.getPath()`
 * (path-only, decoded, without scheme/host/port/query), whereas iOS populates the full URL.
 * Comparing full URLs strictly rejects every status update on Android and freezes store.status.
 *
 * Rules:
 * - Exact normalized match (also handles local proxy query differences): match.
 * - Path-only `statusUri` (starts with `/`, Android expo-av format): compare decoded path
 *   against `expectedUrl`'s decoded path so stale episodes/playlists are still rejected.
 * - Full URL `statusUri` (iOS / custom): match when origin (case-insensitive) + decoded path
 *   match (ignoring query/fragment and encoding differences).
 */
export function isPlaybackStatusUriMatch(
  statusUri: string | undefined | null,
  expectedUrl: string | undefined | null
): boolean {
  if (typeof statusUri !== "string" || typeof expectedUrl !== "string") return false;
  const trimmedStatus = statusUri.trim();
  const trimmedExpected = expectedUrl.trim();
  if (!trimmedStatus || !trimmedExpected) return false;

  const normStatus = normalizePlayableUri(trimmedStatus);
  const normExpected = normalizePlayableUri(trimmedExpected);
  if (normStatus && normExpected && normStatus === normExpected) {
    return true;
  }

  // Android expo-av PlayerData.getStatus() reports mUri.getPath() (path-only)
  if (trimmedStatus.startsWith("/")) {
    const statusPath = extractUriPath(trimmedStatus);
    const expectedPath = extractUriPath(trimmedExpected);
    if (!statusPath || !expectedPath) return false;
    return statusPath === expectedPath;
  }

  const statusBase = trimmedStatus.split(/[?#]/)[0];
  const expectedBase = trimmedExpected.split(/[?#]/)[0];
  const statusSchemeMatch = statusBase.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]+)(\/.*)?$/);
  const expectedSchemeMatch = expectedBase.match(/^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/]+)(\/.*)?$/);
  if (statusSchemeMatch && expectedSchemeMatch) {
    const sameOrigin =
      statusSchemeMatch[1].toLowerCase() === expectedSchemeMatch[1].toLowerCase();
    const samePath =
      safeDecodeUri(statusSchemeMatch[2] || "/") ===
      safeDecodeUri(expectedSchemeMatch[2] || "/");
    return sameOrigin && samePath;
  }

  return false;
}

/**
 * Identity key for PlayScreen's loadVideo effect.
 * Intentionally excludes `title` because `title` is display-only and changing it
 * (e.g. when detail metadata loads or switches sources) must NOT reset playback/watchdog.
 */
export function buildPlayLoadEffectKey(params: {
  source?: string;
  id?: string;
  episodeIndex: number;
  position?: number;
}): string {
  return `${params.source ?? ""}|${params.id ?? ""}|${params.episodeIndex}|${params.position ?? ""}`;
}

export const LIVE_MAX_RECONNECT_ATTEMPTS = 3;
export const LIVE_RECONNECT_BASE_DELAY_MS = 1000;
export const LIVE_RECONNECT_MAX_DELAY_MS = 8000;

/**
 * Resolve the effective playback duration in milliseconds, preferring the native
 * player's reported durationMillis and falling back to an estimated playlist duration.
 */
export function resolveEffectiveDurationMillis(
  durationMillis?: number | null,
  estimatedDurationMillis?: number | null
): { millis: number; isEstimated: boolean } {
  if (typeof durationMillis === "number" && Number.isFinite(durationMillis) && durationMillis > 0) {
    return { millis: durationMillis, isEstimated: false };
  }
  if (
    typeof estimatedDurationMillis === "number" &&
    Number.isFinite(estimatedDurationMillis) &&
    estimatedDurationMillis > 0
  ) {
    return { millis: estimatedDurationMillis, isEstimated: true };
  }
  return { millis: 0, isEstimated: false };
}

/**
 * Bounded exponential backoff delay for live-stream automatic reconnect attempts.
 */
export function getLiveReconnectDelayMs(attempt: number): number {
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(
    LIVE_RECONNECT_MAX_DELAY_MS,
    LIVE_RECONNECT_BASE_DELAY_MS * Math.pow(2, safeAttempt)
  );
}
