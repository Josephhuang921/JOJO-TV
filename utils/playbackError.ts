/**
 * Pure playback error classification & diagnostic formatting utilities
 * (zero React Native dependencies).
 */

export type PlaybackErrorType = "ssl" | "network" | "other";

export const PLAYBACK_ERROR_RAW_MAX_LENGTH = 300;
export const PLAYBACK_ERROR_DETAIL_MAX_LENGTH = 200;

export const ALL_SOURCES_FAILED_MESSAGE = "所有來源都無法播放，請手動選源或返回";

const SSL_KEYWORDS = [
  "SSLHandshakeException",
  "CertPathValidatorException",
  "Trust anchor",
  "SSLPeerUnverifiedException",
  "CertificateException",
  "SSLException",
];

const NETWORK_KEYWORDS = [
  "UnknownHostException",
  "HttpDataSourceException",
  "SocketTimeoutException",
  "ConnectException",
  "IOException",
  "ERR_NAME_NOT_RESOLVED",
  "ERR_CONNECTION",
  "ERR_TIMED_OUT",
];

export interface ClassifiedPlaybackError {
  type: PlaybackErrorType;
  rawMessage: string;
}

const extractHostFromUrl = (rawUrl: string): string | undefined => {
  const match = rawUrl.trim().match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#]+)/);
  if (!match || !match[1]) return undefined;
  const authority = match[1];
  const atIndex = authority.lastIndexOf("@");
  return (atIndex >= 0 ? authority.slice(atIndex + 1) : authority) || undefined;
};

/**
 * Safely extract a human-readable raw error string from expo-av / native error payloads,
 * truncated to 300 chars.
 */
export function extractRawErrorMessage(
  error: unknown,
  maxLength = PLAYBACK_ERROR_RAW_MAX_LENGTH
): string {
  let raw = "";

  if (typeof error === "string") {
    raw = error;
  } else if (error instanceof Error) {
    const name = error.name?.trim();
    const msg = error.message?.trim();
    if (name && msg && !msg.startsWith(`${name}:`) && msg !== name) {
      raw = `${name}: ${msg}`;
    } else {
      raw = msg || name || "";
    }
  } else if (error && typeof error === "object") {
    const errObj = error as Record<string, unknown>;
    if (errObj.error !== undefined && errObj.error !== null) {
      raw = extractRawErrorMessage(errObj.error, maxLength);
    } else if (typeof errObj.message === "string" && errObj.message.trim()) {
      raw = errObj.message;
    } else {
      try {
        const str = String(errObj);
        if (str && str !== "[object Object]") {
          raw = str;
        } else {
          raw = JSON.stringify(errObj) || "";
        }
      } catch {
        raw = "";
      }
    }
  } else if (error !== undefined && error !== null) {
    try {
      raw = String(error);
    } catch {
      raw = "";
    }
  }

  return raw.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

/**
 * Classify a playback error into ssl / network / other and return truncated raw message.
 * SSL patterns are checked before network patterns because some SSL errors also mention IOException.
 */
export function classifyPlaybackError(error: unknown): ClassifiedPlaybackError {
  const rawMessage = extractRawErrorMessage(error, PLAYBACK_ERROR_RAW_MAX_LENGTH);
  const lower = rawMessage.toLowerCase();

  if (SSL_KEYWORDS.some((kw) => lower.includes(kw.toLowerCase()))) {
    return { type: "ssl", rawMessage };
  }

  if (NETWORK_KEYWORDS.some((kw) => lower.includes(kw.toLowerCase()))) {
    return { type: "network", rawMessage };
  }

  return { type: "other", rawMessage };
}

/**
 * Sanitize raw error detail for diagnostics:
 * - Replace full http(s) URLs with `[host:<host>]` (strips path, query, token, userinfo)
 * - Redact sensitive query/token pairs
 * - Truncate to 200 chars
 */
export function sanitizePlaybackErrorDetail(
  rawMessage?: string | null,
  maxLength = PLAYBACK_ERROR_DETAIL_MAX_LENGTH
): string | undefined {
  if (!rawMessage || typeof rawMessage !== "string") {
    return undefined;
  }

  let sanitized = rawMessage.replace(/https?:\/\/[^\s"'<>)]+/gi, (match) => {
    const host = extractHostFromUrl(match);
    return host ? `[host:${host}]` : "[url]";
  });

  // Strip stray query strings after host/path-like fragments
  sanitized = sanitized.replace(/\?[^\s"'<>)]+/g, (query) => {
    if (/(token|key|secret|password|auth|sig|signature|access_token|api_key|exp|expires)=/i.test(query)) {
      return "?[redacted]";
    }
    return query;
  });

  sanitized = sanitized.replace(
    /\b(token|key|secret|password|auth|sig|signature|access_token|api_key)=[^&\s"'<>)]+/gi,
    "$1=[redacted]"
  );

  sanitized = sanitized.replace(/\s+/g, " ").trim();
  if (!sanitized) {
    return undefined;
  }
  return sanitized.slice(0, maxLength);
}

/**
 * Assemble diagnostic message containing errorType and sanitized raw error summary (<= 200 chars of detail).
 */
export function formatPlaybackDiagnosticMessage(
  errorType: PlaybackErrorType,
  rawMessage?: string | null
): string {
  const detail = sanitizePlaybackErrorDetail(rawMessage, PLAYBACK_ERROR_DETAIL_MAX_LENGTH);
  const prefix = `${errorType} 播放錯誤`;
  if (!detail) {
    return prefix;
  }
  return `${prefix}：${detail}`;
}

/**
 * Human-readable auto-switch notice shown to the user when a source fails.
 */
export function getPlaybackErrorUserMessage(errorType: PlaybackErrorType): string {
  switch (errorType) {
    case "ssl":
      return "此來源憑證異常，正在自動換源";
    case "network":
      return "此來源連線失敗，正在自動換源";
    case "other":
    default:
      return "此來源播放失敗，正在自動換源";
  }
}
