/**
 * Pure playback error classification & diagnostic formatting utilities
 * (zero React Native dependencies).
 */

export type PlaybackErrorType = "ssl" | "network" | "other";

export type PlaybackErrorSubType =
  | "ssl"
  | "http_401"
  | "http_403"
  | "http_404"
  | "http_429"
  | "http_4xx"
  | "http_5xx"
  | "network"
  | "other";

export const PLAYBACK_ERROR_RAW_MAX_LENGTH = 300;
export const PLAYBACK_ERROR_DETAIL_MAX_LENGTH = 200;
export const MAX_ERROR_CAUSE_DEPTH = 8;

export const ALL_SOURCES_FAILED_MESSAGE = "所有來源都無法播放，請手動選源或返回";

const SSL_KEYWORDS = [
  "SSL_TRUST_ANCHOR",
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

/**
 * Case-insensitive list of common URL/CDN signing and credential parameter names
 * whose values must be redacted in diagnostics.
 */
export const SENSITIVE_PARAM_NAMES = [
  "token",
  "access_token",
  "refresh_token",
  "id_token",
  "auth_token",
  "sign",
  "sig",
  "signature",
  "auth",
  "auth_key",
  "authorization",
  "key",
  "api_key",
  "apikey",
  "secret",
  "secret_key",
  "password",
  "passwd",
  "pwd",
  "exp",
  "expire",
  "expires",
  "expiration",
  "policy",
  "hmac",
  "hash",
  "digest",
  "jwt",
  "session",
  "session_id",
  "sid",
  "cookie",
  "credential",
  "credentials",
  "hdnts",
  "hdnea",
  "x-amz-signature",
  "x-amz-credential",
  "x-amz-security-token",
  "x-oss-signature",
  "x-oss-security-token",
  "x-goog-signature",
  "x-goog-credential",
  "q-signature",
  "q-sign-algorithm",
  "wssecret",
  "wstime",
  "txsecret",
  "txtime",
] as const;

const SENSITIVE_PARAM_PATTERN = SENSITIVE_PARAM_NAMES.join("|");
const SENSITIVE_PARAM_PAIR_RE = new RegExp(
  `(^|[?&\\s,;('"])(${SENSITIVE_PARAM_PATTERN})=([^&\\s"'<>),;]+)`,
  "gi"
);
const AUTH_HEADER_RE = /\b(authorization|cookie|set-cookie)\s*:\s*(?:bearer\s+|basic\s+)?([^\s"'<>),;]+)/gi;

const HTTP_STATUS_TEXT_RE =
  /(?:response\s+code|http(?:\/\d(?:\.\d)?)?(?:\s+status(?:\s+code)?)?|status(?:\s*code)?|httpstatus)\s*[:=]?\s*([45]\d{2})\b/i;

export interface ClassifiedPlaybackError {
  type: PlaybackErrorType;
  subType: PlaybackErrorSubType;
  httpStatus?: number;
  rawMessage: string;
}

const extractHostFromUrl = (rawUrl: string): string | undefined => {
  const match = rawUrl.trim().match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#]+)/);
  if (!match || !match[1]) return undefined;
  const authority = match[1];
  const atIndex = authority.lastIndexOf("@");
  return (atIndex >= 0 ? authority.slice(atIndex + 1) : authority) || undefined;
};

function extractFullErrorMessageRecursive(
  error: unknown,
  depth: number,
  seen: Set<object>
): string {
  if (error === undefined || error === null || depth > MAX_ERROR_CAUSE_DEPTH) {
    return "";
  }

  if (typeof error === "string") {
    return error;
  }

  if (typeof error === "object") {
    if (seen.has(error)) {
      return "";
    }
    seen.add(error);

    const parts: string[] = [];
    const pushPart = (part: string) => {
      const cleaned = part.replace(/\s+/g, " ").trim();
      if (!cleaned) return;
      if (!parts.some((existing) => existing.includes(cleaned))) {
        parts.push(cleaned);
      }
    };

    if (error instanceof Error) {
      const name = error.name?.trim();
      const msg = error.message?.trim();
      if (name && msg && !msg.startsWith(`${name}:`) && msg !== name) {
        pushPart(`${name}: ${msg}`);
      } else {
        pushPart(msg || name || "");
      }
    }

    const errObj = error as Record<string, unknown>;

    if (!(error instanceof Error) && typeof errObj.message === "string" && errObj.message.trim()) {
      pushPart(errObj.message);
    }

    // Traverse common nested error/cause wrappers with bounded depth and cycle detection
    const nestedKeys = ["error", "cause", "nativeError", "originalError"] as const;
    for (const key of nestedKeys) {
      const nested = errObj[key];
      if (nested !== undefined && nested !== null) {
        const nestedMsg = extractFullErrorMessageRecursive(nested, depth + 1, seen);
        if (nestedMsg) {
          pushPart(nestedMsg);
        }
      }
    }

    if (parts.length > 0) {
      return parts.join("; ");
    }

    try {
      const str = String(errObj);
      if (str && str !== "[object Object]") {
        return str;
      }
      return JSON.stringify(errObj) || "";
    } catch {
      return "";
    }
  }

  try {
    return String(error);
  } catch {
    return "";
  }
}

/**
 * Extract the full, un-truncated error message (walking cause chains safely with depth cap & seen set).
 */
export function extractFullErrorMessage(error: unknown): string {
  return extractFullErrorMessageRecursive(error, 0, new Set<object>())
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Safely extract a human-readable raw error string from expo-av / native error payloads,
 * truncated to `maxLength` chars (default 300) for display/logging.
 */
export function extractRawErrorMessage(
  error: unknown,
  maxLength = PLAYBACK_ERROR_RAW_MAX_LENGTH
): string {
  return extractFullErrorMessage(error).slice(0, maxLength);
}

function extractHttpStatusRecursive(
  error: unknown,
  depth: number,
  seen: Set<object>
): number | undefined {
  if (!error || typeof error !== "object" || depth > MAX_ERROR_CAUSE_DEPTH) {
    return undefined;
  }
  if (seen.has(error)) {
    return undefined;
  }
  seen.add(error);

  const errObj = error as Record<string, unknown>;
  for (const field of ["httpStatus", "responseCode", "statusCode", "status"] as const) {
    const val = errObj[field];
    if (typeof val === "number" && Number.isInteger(val) && val >= 400 && val <= 599) {
      return val;
    }
  }

  for (const key of ["error", "cause", "nativeError", "originalError"] as const) {
    const nested = errObj[key];
    if (nested && typeof nested === "object") {
      const found = extractHttpStatusRecursive(nested, depth + 1, seen);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function extractHttpStatus(error: unknown, fullMessage: string): number | undefined {
  const fromObject = extractHttpStatusRecursive(error, 0, new Set<object>());
  if (fromObject !== undefined) {
    return fromObject;
  }
  const match = HTTP_STATUS_TEXT_RE.exec(fullMessage);
  if (match && match[1]) {
    const code = parseInt(match[1], 10);
    if (code >= 400 && code <= 599) {
      return code;
    }
  }
  return undefined;
}

function mapHttpStatusToSubType(status: number): PlaybackErrorSubType {
  if (status === 401) return "http_401";
  if (status === 403) return "http_403";
  if (status === 404) return "http_404";
  if (status === 429) return "http_429";
  if (status >= 400 && status <= 499) return "http_4xx";
  if (status >= 500 && status <= 599) return "http_5xx";
  return "network";
}

/**
 * Classify a playback error using the FULL un-truncated error message (including cause chains),
 * while returning a truncated `rawMessage` (<= 300 chars) for display/logging.
 *
 * Precedence:
 *  1. SSL patterns (before network because SSL errors often also mention IOException)
 *  2. HTTP status codes (401 / 403 / 404 / 429 / 4xx / 5xx -> type="network" + fine-grained subType)
 *  3. Network exception patterns
 *  4. Other
 */
export function classifyPlaybackError(error: unknown): ClassifiedPlaybackError {
  const fullMessage = extractFullErrorMessage(error);
  const rawMessage = fullMessage.slice(0, PLAYBACK_ERROR_RAW_MAX_LENGTH);
  const lower = fullMessage.toLowerCase();

  if (SSL_KEYWORDS.some((kw) => lower.includes(kw.toLowerCase()))) {
    return { type: "ssl", subType: "ssl", rawMessage };
  }

  const httpStatus = extractHttpStatus(error, fullMessage);
  if (httpStatus !== undefined) {
    return {
      type: "network",
      subType: mapHttpStatusToSubType(httpStatus),
      httpStatus,
      rawMessage,
    };
  }

  if (NETWORK_KEYWORDS.some((kw) => lower.includes(kw.toLowerCase()))) {
    return { type: "network", subType: "network", rawMessage };
  }

  return { type: "other", subType: "other", rawMessage };
}

/**
 * Sanitize raw error detail for diagnostics:
 * - Replace full http(s) URLs with `[host:<host>]` (strips path, query, signing params, userinfo)
 * - Mask sensitive signing/auth parameter values (case-insensitive) in stray query/key=value strings
 * - Mask Authorization/Cookie header values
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

  // Mask sensitive signing/credential parameter values (case-insensitive)
  sanitized = sanitized.replace(SENSITIVE_PARAM_PAIR_RE, "$1$2=[redacted]");

  // Mask Authorization / Cookie header values
  sanitized = sanitized.replace(AUTH_HEADER_RE, "$1: [redacted]");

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
export function getPlaybackErrorUserMessage(
  errorType: PlaybackErrorType,
  subType?: PlaybackErrorSubType
): string {
  if (subType === "http_401" || subType === "http_403") {
    return "此來源權限受限，正在自動換源";
  }
  if (subType === "http_404") {
    return "此來源資源不存在（404），正在自動換源";
  }
  if (subType === "http_429") {
    return "此來源請求過於頻繁，正在自動換源";
  }
  if (subType === "http_5xx") {
    return "此來源伺服器異常，正在自動換源";
  }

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
