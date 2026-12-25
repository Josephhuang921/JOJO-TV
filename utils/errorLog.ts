import AsyncStorage from "@react-native-async-storage/async-storage";
import Logger from "@/utils/Logger";
import { extractHostSafe } from "@/services/storage";

const logger = Logger.withTag("ErrorLog");

export const APP_ERROR_LOG_STORAGE_KEY = "mytv_app_error_log";
export const MAX_ERROR_LOG_ENTRIES = 10;

export type AppErrorType = "js" | "promise" | "native" | "playback";

export interface AppErrorEntry {
  timestamp: number;
  type: AppErrorType;
  message: string;
  page?: string;
  stage?: string;
  host?: string;
  source?: string;
  elapsedMs?: number;
  errorType?: string;
}

/**
 * Redact full URLs (keeping only scheme-less host) and sensitive query/token values
 * so persisted diagnostics never leak tokens or full stream URLs.
 */
export const sanitizeErrorMessage = (raw: unknown, maxLen = 280): string => {
  let msg: string;
  if (raw instanceof Error) {
    msg = raw.message || raw.name || "未知錯誤";
  } else if (typeof raw === "string") {
    msg = raw;
  } else {
    try {
      msg = String(raw ?? "未知錯誤");
    } catch {
      msg = "未知錯誤";
    }
  }

  // Replace any http(s)://... URLs with just their host
  msg = msg.replace(/https?:\/\/[^\s"'<>)]+/gi, (match) => {
    const host = extractHostSafe(match);
    return host ? `[host:${host}]` : "[url]";
  });

  // Redact common token/key/password query pairs if present without scheme
  msg = msg.replace(/(token|key|secret|password|auth|sig|signature)=[^&\s"']+/gi, "$1=[redacted]");

  const trimmed = msg.trim();
  if (!trimmed) return "未知錯誤";
  return trimmed.slice(0, maxLen);
};

export const buildAppErrorEntry = (
  entry: Omit<AppErrorEntry, "timestamp" | "message"> & {
    message: unknown;
    timestamp?: number;
    rawUrl?: string;
  }
): AppErrorEntry => {
  const host = entry.host ?? (entry.rawUrl ? extractHostSafe(entry.rawUrl) : undefined);
  const elapsedMs =
    typeof entry.elapsedMs === "number" && Number.isFinite(entry.elapsedMs) && entry.elapsedMs >= 0
      ? Math.round(entry.elapsedMs)
      : undefined;
  const errorType =
    typeof entry.errorType === "string" && entry.errorType.trim()
      ? entry.errorType.trim().slice(0, 64)
      : undefined;
  const source =
    typeof entry.source === "string" && entry.source.trim()
      ? entry.source.trim().slice(0, 64)
      : undefined;
  return {
    timestamp: entry.timestamp ?? Date.now(),
    type: entry.type,
    message: sanitizeErrorMessage(entry.message),
    ...(entry.page ? { page: String(entry.page).slice(0, 64) } : {}),
    ...(entry.stage ? { stage: String(entry.stage).slice(0, 64) } : {}),
    ...(source ? { source } : {}),
    ...(errorType ? { errorType } : {}),
    ...(elapsedMs !== undefined ? { elapsedMs } : {}),
    ...(host ? { host } : {}),
  };
};

export class AppErrorLogManager {
  static async getAll(): Promise<AppErrorEntry[]> {
    try {
      const data = await AsyncStorage.getItem(APP_ERROR_LOG_STORAGE_KEY);
      if (!data) return [];
      const parsed = JSON.parse(data);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item): item is AppErrorEntry =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof item.timestamp === "number" &&
          typeof item.message === "string" &&
          typeof item.type === "string"
      );
    } catch (error) {
      logger.debug("Failed to read app error log:", error);
      return [];
    }
  }

  static async getLatest(): Promise<AppErrorEntry | null> {
    const all = await this.getAll();
    return all.length > 0 ? all[0] : null;
  }

  static async record(
    entry: Omit<AppErrorEntry, "timestamp" | "message"> & {
      message: unknown;
      timestamp?: number;
      rawUrl?: string;
    }
  ): Promise<AppErrorEntry> {
    const sanitized = buildAppErrorEntry(entry);
    try {
      const existing = await this.getAll();
      const next = [sanitized, ...existing].slice(0, MAX_ERROR_LOG_ENTRIES);
      await AsyncStorage.setItem(APP_ERROR_LOG_STORAGE_KEY, JSON.stringify(next));
    } catch (error) {
      logger.debug("Failed to save app error log:", error);
    }
    return sanitized;
  }

  static async clear(): Promise<void> {
    try {
      await AsyncStorage.removeItem(APP_ERROR_LOG_STORAGE_KEY);
    } catch (error) {
      logger.debug("Failed to clear app error log:", error);
    }
  }
}

let globalHandlersInstalled = false;

/**
 * Install global JS error and unhandled promise rejection recorders.
 * Records sanitized diagnostics without swallowing fatal errors (delegates back to the previous handler).
 */
export function installGlobalErrorHandlers(): void {
  if (globalHandlersInstalled) return;
  globalHandlersInstalled = true;

  const errorUtils = (globalThis as any)?.ErrorUtils;
  if (errorUtils && typeof errorUtils.getGlobalHandler === "function" && typeof errorUtils.setGlobalHandler === "function") {
    const previousHandler = errorUtils.getGlobalHandler();
    errorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      try {
        // Fire-and-forget async persistence before forwarding to default handler
        AppErrorLogManager.record({
          type: "js",
          message: error,
          stage: isFatal ? "fatal_js" : "uncaught_js",
        }).catch(() => {});
      } catch {
        // Never throw inside global error handler
      }
      if (typeof previousHandler === "function") {
        previousHandler(error, isFatal);
      }
    });
  }

  // Record unhandled promise rejections when runtime emits the event (Hermes / web / RN polyfill)
  const rejectionEventTarget = globalThis as any;
  if (typeof rejectionEventTarget?.addEventListener === "function") {
    try {
      rejectionEventTarget.addEventListener("unhandledrejection", (event: any) => {
        try {
          AppErrorLogManager.record({
            type: "promise",
            message: event?.reason ?? "Unhandled promise rejection",
            stage: "unhandled_rejection",
          }).catch(() => {});
        } catch {
          // Ignore recorder errors
        }
      });
    } catch {
      // Ignore if environment does not support unhandledrejection listener
    }
  }
}
