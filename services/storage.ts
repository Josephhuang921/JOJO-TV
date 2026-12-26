import AsyncStorage from "@react-native-async-storage/async-storage";
import { api, PlayRecord as ApiPlayRecord, Favorite as ApiFavorite } from "./api";
import { storageConfig } from "./storageConfig";
import {
  AudioVolumeMode,
  DEFAULT_AUDIO_VOLUME_MODE,
  normalizeAudioVolumeMode,
} from "./audioVolume";
import {
  DEFAULT_PLAYBACK_ENGINE,
  PlaybackEngine,
  normalizePlaybackEngine,
} from "./nativePlayer";
import {
  PLAYBACK_ERROR_DETAIL_MAX_LENGTH,
  sanitizePlaybackErrorDetail,
} from "@/utils/playbackError";
import Logger from '@/utils/Logger';

const logger = Logger.withTag('Storage');

// --- Storage Keys ---
const STORAGE_KEYS = {
  SETTINGS: "mytv_settings",
  PLAYER_SETTINGS: "mytv_player_settings",
  FAVORITES: "mytv_favorites",
  PLAY_RECORDS: "mytv_play_records",
  SEARCH_HISTORY: "mytv_search_history",
  LOGIN_CREDENTIALS: "mytv_login_credentials",
  LAST_PLAYBACK_ERROR: "mytv_last_playback_error",
} as const;

// --- Type Definitions (aligned with api.ts) ---
// Re-exporting for consistency, though they are now primarily API types
export type PlayRecord = ApiPlayRecord & {
  introEndTime?: number;
  outroStartTime?: number;
};
export type Favorite = ApiFavorite;

export interface PlayerSettings {
  introEndTime?: number;
  outroStartTime?: number;
  playbackRate?: number;
}

export interface AppSettings {
  apiBaseUrl: string;
  remoteInputEnabled: boolean;
  adFilterEnabled: boolean;
  /** v3 一次性遷移旗標：使用者在 v3 手動開啟廣告過濾後才為 true，否則一律關閉。 */
  adFilterV3OptIn?: boolean;
  sourceHealthSortingEnabled?: boolean;
  /** @deprecated v19 已移除電影天堂實驗模式（ExoPlayer 卡頓），強制恆為 false，保留欄位僅供舊設定遷移回寫關閉。 */
  movieHeavenStripEnabled?: boolean;
  audioVolumeMode?: AudioVolumeMode;
  playbackEngine?: PlaybackEngine;
  videoSource: {
    enabledAll: boolean;
    sources: {
      [key: string]: boolean;
    };
  };
  m3uUrl: string;
}

export type PlaybackErrorStage =
  | "detail"
  | "resolve"
  | "watchdog_timeout"
  | "video_error"
  | "fallback";

export interface LastPlaybackError {
  timestamp: number;
  stage: PlaybackErrorStage;
  message: string;
  detail?: string;
  source?: string;
  episodeIndex?: number; // 1-based for display
  host?: string;
  elapsedMs?: number;
  errorType?: string;
}

/**
 * Safely extract only the URL host (scheme-less) so tokens/paths/queries are never persisted.
 */
export const extractHostSafe = (rawUrl?: string | null): string | undefined => {
  if (!rawUrl || typeof rawUrl !== "string") return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;
  const match = trimmed.match(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/([^/?#]+)/);
  if (!match || !match[1]) return undefined;
  // Strip any userinfo@ if present
  const authority = match[1];
  const atIndex = authority.lastIndexOf("@");
  return (atIndex >= 0 ? authority.slice(atIndex + 1) : authority) || undefined;
};

export interface LoginCredentials {
  username: string;
  password: string;
}

// --- Helper ---
const generateKey = (source: string, id: string) => `${source}+${id}`;

// --- PlayerSettingsManager (Uses AsyncStorage) ---
export class PlayerSettingsManager {
  static async getAll(): Promise<Record<string, PlayerSettings>> {
    try {
      const data = await AsyncStorage.getItem(STORAGE_KEYS.PLAYER_SETTINGS);
      return data ? JSON.parse(data) : {};
    } catch (error) {
      logger.info("Failed to get all player settings:", error);
      return {};
    }
  }

  static async get(source: string, id: string): Promise<PlayerSettings | null> {
    const perfStart = performance.now();
    logger.info(`[PERF] PlayerSettingsManager.get START - source: ${source}, id: ${id}`);
    
    const allSettings = await this.getAll();
    const result = allSettings[generateKey(source, id)] || null;
    
    const perfEnd = performance.now();
    logger.info(`[PERF] PlayerSettingsManager.get END - took ${(perfEnd - perfStart).toFixed(2)}ms, found: ${!!result}`);
    
    return result;
  }

  static async save(source: string, id: string, settings: PlayerSettings): Promise<void> {
    const allSettings = await this.getAll();
    const key = generateKey(source, id);
    // Only save if there are actual values to save
    if (settings.introEndTime !== undefined || settings.outroStartTime !== undefined || settings.playbackRate !== undefined) {
      allSettings[key] = { ...allSettings[key], ...settings };
    } else {
      // If all are undefined, remove the key
      delete allSettings[key];
    }
    await AsyncStorage.setItem(STORAGE_KEYS.PLAYER_SETTINGS, JSON.stringify(allSettings));
  }

  static async remove(source: string, id: string): Promise<void> {
    const allSettings = await this.getAll();
    delete allSettings[generateKey(source, id)];
    await AsyncStorage.setItem(STORAGE_KEYS.PLAYER_SETTINGS, JSON.stringify(allSettings));
  }

  static async clearAll(): Promise<void> {
    await AsyncStorage.removeItem(STORAGE_KEYS.PLAYER_SETTINGS);
  }
}

// --- FavoriteManager (Dynamic: API or LocalStorage) ---
export class FavoriteManager {
  private static getStorageType() {
    return storageConfig.getStorageType();
  }

  static async getAll(): Promise<Record<string, Favorite>> {
    if (this.getStorageType() === "localstorage") {
      try {
        const data = await AsyncStorage.getItem(STORAGE_KEYS.FAVORITES);
        return data ? JSON.parse(data) : {};
      } catch (error) {
        logger.info("Failed to get all local favorites:", error);
        return {};
      }
    }
    return (await api.getFavorites()) as Record<string, Favorite>;
  }

  static async save(source: string, id: string, item: Favorite): Promise<void> {
    const key = generateKey(source, id);
    if (this.getStorageType() === "localstorage") {
      const allFavorites = await this.getAll();
      allFavorites[key] = { ...item, save_time: Date.now() };
      await AsyncStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(allFavorites));
      return;
    }
    await api.addFavorite(key, item);
  }

  static async remove(source: string, id: string): Promise<void> {
    const key = generateKey(source, id);
    if (this.getStorageType() === "localstorage") {
      const allFavorites = await this.getAll();
      delete allFavorites[key];
      await AsyncStorage.setItem(STORAGE_KEYS.FAVORITES, JSON.stringify(allFavorites));
      return;
    }
    await api.deleteFavorite(key);
  }

  static async isFavorited(source: string, id: string): Promise<boolean> {
    const key = generateKey(source, id);
    if (this.getStorageType() === "localstorage") {
      const allFavorites = await this.getAll();
      return !!allFavorites[key];
    }
    const favorite = await api.getFavorites(key);
    return favorite !== null;
  }

  static async toggle(source: string, id: string, item: Favorite): Promise<boolean> {
    const isFav = await this.isFavorited(source, id);
    if (isFav) {
      await this.remove(source, id);
      return false;
    } else {
      await this.save(source, id, item);
      return true;
    }
  }

  static async clearAll(): Promise<void> {
    if (this.getStorageType() === "localstorage") {
      await AsyncStorage.removeItem(STORAGE_KEYS.FAVORITES);
      return;
    }
    await api.deleteFavorite();
  }
}

// --- PlayRecordManager (Dynamic: API or LocalStorage) ---
export class PlayRecordManager {
  private static getStorageType() {
    return storageConfig.getStorageType();
  }

  static async getAll(): Promise<Record<string, PlayRecord>> {
    const perfStart = performance.now();
    const storageType = this.getStorageType();
    logger.info(`[PERF] PlayRecordManager.getAll START - storageType: ${storageType}`);
    
    let apiRecords: Record<string, PlayRecord> = {};
    if (storageType === "localstorage") {
      try {
        const data = await AsyncStorage.getItem(STORAGE_KEYS.PLAY_RECORDS);
        apiRecords = data ? JSON.parse(data) : {};
      } catch (error) {
        logger.info("Failed to get all local play records:", error);
        return {};
      }
    } else {
      const apiStart = performance.now();
      logger.info(`[PERF] API getPlayRecords START`);
      
      apiRecords = await api.getPlayRecords();
      
      const apiEnd = performance.now();
      logger.info(`[PERF] API getPlayRecords END - took ${(apiEnd - apiStart).toFixed(2)}ms, records: ${Object.keys(apiRecords).length}`);
    }

    const localSettings = await PlayerSettingsManager.getAll();
    const mergedRecords: Record<string, PlayRecord> = {};
    for (const key in apiRecords) {
      mergedRecords[key] = {
        ...apiRecords[key],
        ...localSettings[key],
      };
    }
    
    const perfEnd = performance.now();
    logger.info(`[PERF] PlayRecordManager.getAll END - took ${(perfEnd - perfStart).toFixed(2)}ms, total records: ${Object.keys(mergedRecords).length}`);
    
    return mergedRecords;
  }

  static async save(source: string, id: string, record: Omit<PlayRecord, "save_time">): Promise<void> {
    const key = generateKey(source, id);
    const { introEndTime, outroStartTime, ...apiRecord } = record;

    // Player settings are always saved locally
    await PlayerSettingsManager.save(source, id, { introEndTime, outroStartTime });

    if (this.getStorageType() === "localstorage") {
      const allRecords = await this.getAll();
      const fullRecord = { ...apiRecord, save_time: Date.now() };
      allRecords[key] = { ...allRecords[key], ...fullRecord };
      await AsyncStorage.setItem(STORAGE_KEYS.PLAY_RECORDS, JSON.stringify(allRecords));
    } else {
      await api.savePlayRecord(key, apiRecord);
    }
  }

  static async get(source: string, id: string): Promise<PlayRecord | null> {
    const perfStart = performance.now();
    const key = generateKey(source, id);
    const storageType = this.getStorageType();
    logger.info(`[PERF] PlayRecordManager.get START - source: ${source}, id: ${id}, storageType: ${storageType}`);
    
    const records = await this.getAll();
    const result = records[key] || null;
    
    const perfEnd = performance.now();
    logger.info(`[PERF] PlayRecordManager.get END - took ${(perfEnd - perfStart).toFixed(2)}ms, found: ${!!result}`);
    
    return result;
  }

  static async remove(source: string, id: string): Promise<void> {
    const key = generateKey(source, id);
    await PlayerSettingsManager.remove(source, id); // Always remove local settings

    if (this.getStorageType() === "localstorage") {
      const allRecords = await this.getAll();
      delete allRecords[key];
      await AsyncStorage.setItem(STORAGE_KEYS.PLAY_RECORDS, JSON.stringify(allRecords));
    } else {
      await api.deletePlayRecord(key);
    }
  }

  static async clearAll(): Promise<void> {
    await PlayerSettingsManager.clearAll(); // Always clear local settings

    if (this.getStorageType() === "localstorage") {
      await AsyncStorage.removeItem(STORAGE_KEYS.PLAY_RECORDS);
    } else {
      await api.deletePlayRecord();
    }
  }
}

// --- SearchHistoryManager (Dynamic: API or LocalStorage) ---
export class SearchHistoryManager {
  private static getStorageType() {
    return storageConfig.getStorageType();
  }

  static async get(): Promise<string[]> {
    if (this.getStorageType() === "localstorage") {
      try {
        const data = await AsyncStorage.getItem(STORAGE_KEYS.SEARCH_HISTORY);
        return data ? JSON.parse(data) : [];
      } catch (error) {
        logger.info("Failed to get local search history:", error);
        return [];
      }
    }
    return api.getSearchHistory();
  }

  static async add(keyword: string): Promise<void> {
    const trimmed = keyword.trim();
    if (!trimmed) return;

    if (this.getStorageType() === "localstorage") {
      let history = await this.get();
      history = [trimmed, ...history.filter((k) => k !== trimmed)].slice(0, 20); // Keep latest 20
      await AsyncStorage.setItem(STORAGE_KEYS.SEARCH_HISTORY, JSON.stringify(history));
      return;
    }
    await api.addSearchHistory(trimmed);
  }

  static async clear(): Promise<void> {
    if (this.getStorageType() === "localstorage") {
      await AsyncStorage.removeItem(STORAGE_KEYS.SEARCH_HISTORY);
      return;
    }
    await api.deleteSearchHistory();
  }
}

// --- SettingsManager (Uses AsyncStorage) ---
export class SettingsManager {
  private static isWriting = false;
  private static writeWaiters: (() => void)[] = [];

  private static createDefaultSettings(): AppSettings {
    return {
      apiBaseUrl: "",
      remoteInputEnabled: false,
      adFilterEnabled: false,
      adFilterV3OptIn: false,
      sourceHealthSortingEnabled: true,
      movieHeavenStripEnabled: false,
      audioVolumeMode: DEFAULT_AUDIO_VOLUME_MODE,
      playbackEngine: DEFAULT_PLAYBACK_ENGINE,
      videoSource: {
        enabledAll: true,
        sources: {},
      },
      m3uUrl: "",
    };
  }

  private static parseSettingsDataStrict(data: string | null | undefined): {
    settings: AppSettings;
    needsAdFilterMigration: boolean;
    needsMovieHeavenMigration: boolean;
  } {
    const defaultSettings = this.createDefaultSettings();
    if (data === null || data === undefined) {
      return {
        settings: defaultSettings,
        needsAdFilterMigration: false,
        needsMovieHeavenMigration: false,
      };
    }
    const parsed = JSON.parse(data);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid settings payload in storage");
    }
    const optedIn = parsed.adFilterV3OptIn === true;
    const effectiveAdFilterEnabled = optedIn ? parsed.adFilterEnabled === true : false;
    const needsAdFilterMigration = !optedIn && parsed.adFilterEnabled === true;
    const needsMovieHeavenMigration = Boolean(parsed.movieHeavenStripEnabled);
    const result: AppSettings = {
      ...defaultSettings,
      ...parsed,
      remoteInputEnabled: parsed.remoteInputEnabled === true,
      adFilterEnabled: effectiveAdFilterEnabled,
      adFilterV3OptIn: optedIn,
      sourceHealthSortingEnabled: parsed.sourceHealthSortingEnabled !== false,
      movieHeavenStripEnabled: false,
      audioVolumeMode: normalizeAudioVolumeMode(parsed.audioVolumeMode),
      playbackEngine: normalizePlaybackEngine(parsed.playbackEngine),
    };
    return {
      settings: result,
      needsAdFilterMigration,
      needsMovieHeavenMigration,
    };
  }

  static async get(): Promise<AppSettings> {
    try {
      const data = await AsyncStorage.getItem(STORAGE_KEYS.SETTINGS);
      const { settings, needsAdFilterMigration, needsMovieHeavenMigration } =
        this.parseSettingsDataStrict(data);
      // 一次性遷移：
      // 1) 舊版 v1/v2 曾存 adFilterEnabled=true 但尚未 opt-in，回寫關閉以免重複判定
      // 2) 舊版 v17/v18 曾開 movieHeavenStripEnabled=true，升級 v19 後強制回寫關閉（保留 adFilterEnabled）
      const migrationPatch: Partial<AppSettings> = {};
      if (needsAdFilterMigration) {
        migrationPatch.adFilterEnabled = false;
        migrationPatch.adFilterV3OptIn = false;
      }
      if (needsMovieHeavenMigration) {
        migrationPatch.movieHeavenStripEnabled = false;
      }
      if (Object.keys(migrationPatch).length > 0) {
        try {
          await this.save(migrationPatch);
        } catch (saveError) {
          logger.info("Failed to persist migrated settings:", saveError);
        }
      }
      return settings;
    } catch (error) {
      logger.info("Failed to get settings:", error);
      return this.createDefaultSettings();
    }
  }

  static async save(settings: Partial<AppSettings>): Promise<void> {
    if (this.isWriting) {
      await new Promise<void>((resolve) => {
        this.writeWaiters.push(resolve);
      });
    }
    this.isWriting = true;
    try {
      // 嚴格讀取舊設定：若底層讀取或解析失敗，直接中止不寫入，避免將既有設定洗成預設值
      const data = await AsyncStorage.getItem(STORAGE_KEYS.SETTINGS);
      const { settings: currentSettings } = this.parseSettingsDataStrict(data);
      const updatedSettings: AppSettings = {
        ...currentSettings,
        ...settings,
        movieHeavenStripEnabled: false,
      };
      await AsyncStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(updatedSettings));
    } finally {
      const next = this.writeWaiters.shift();
      if (next) {
        next();
      } else {
        this.isWriting = false;
      }
    }
  }

  static async reset(): Promise<void> {
    if (this.isWriting) {
      await new Promise<void>((resolve) => {
        this.writeWaiters.push(resolve);
      });
    }
    this.isWriting = true;
    try {
      await AsyncStorage.removeItem(STORAGE_KEYS.SETTINGS);
    } finally {
      const next = this.writeWaiters.shift();
      if (next) {
        next();
      } else {
        this.isWriting = false;
      }
    }
  }
}

// --- LastPlaybackErrorManager (Uses AsyncStorage) ---
export class LastPlaybackErrorManager {
  static async get(): Promise<LastPlaybackError | null> {
    try {
      const data = await AsyncStorage.getItem(STORAGE_KEYS.LAST_PLAYBACK_ERROR);
      if (!data) return null;
      const parsed = JSON.parse(data);
      if (!parsed || typeof parsed.message !== "string" || typeof parsed.timestamp !== "number") {
        return null;
      }
      return parsed as LastPlaybackError;
    } catch (error) {
      logger.debug("Failed to read last playback error:", error);
      return null;
    }
  }

  static async save(entry: Omit<LastPlaybackError, "timestamp"> & { timestamp?: number; rawUrl?: string }): Promise<LastPlaybackError> {
    const sanitizedDetail = sanitizePlaybackErrorDetail(
      entry.detail,
      PLAYBACK_ERROR_DETAIL_MAX_LENGTH
    );
    const sanitizedElapsedMs =
      typeof entry.elapsedMs === "number" &&
      Number.isFinite(entry.elapsedMs) &&
      entry.elapsedMs >= 0
        ? Math.round(entry.elapsedMs)
        : undefined;
    const sanitizedErrorType =
      typeof entry.errorType === "string" && entry.errorType.trim()
        ? entry.errorType.trim().slice(0, 64)
        : undefined;
    const sanitized: LastPlaybackError = {
      timestamp: entry.timestamp ?? Date.now(),
      stage: entry.stage,
      message: String(entry.message || "未知錯誤").slice(0, 300),
      ...(sanitizedDetail ? { detail: sanitizedDetail } : {}),
      ...(entry.source ? { source: entry.source } : {}),
      ...(entry.episodeIndex !== undefined ? { episodeIndex: entry.episodeIndex } : {}),
      ...(sanitizedElapsedMs !== undefined ? { elapsedMs: sanitizedElapsedMs } : {}),
      ...(sanitizedErrorType ? { errorType: sanitizedErrorType } : {}),
      ...(entry.host
        ? { host: entry.host }
        : entry.rawUrl
        ? { host: extractHostSafe(entry.rawUrl) }
        : {}),
    };
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.LAST_PLAYBACK_ERROR, JSON.stringify(sanitized));
    } catch (error) {
      logger.debug("Failed to save last playback error:", error);
    }
    return sanitized;
  }

  static async clear(): Promise<void> {
    try {
      await AsyncStorage.removeItem(STORAGE_KEYS.LAST_PLAYBACK_ERROR);
    } catch (error) {
      logger.debug("Failed to clear last playback error:", error);
    }
  }
}

// --- LoginCredentialsManager (Uses AsyncStorage) ---
export class LoginCredentialsManager {
  static async get(): Promise<LoginCredentials | null> {
    try {
      const data = await AsyncStorage.getItem(STORAGE_KEYS.LOGIN_CREDENTIALS);
      return data ? JSON.parse(data) : null;
    } catch (error) {
      logger.info("Failed to get login credentials:", error);
      return null;
    }
  }

  static async save(credentials: LoginCredentials): Promise<void> {
    try {
      await AsyncStorage.setItem(STORAGE_KEYS.LOGIN_CREDENTIALS, JSON.stringify(credentials));
    } catch (error) {
      logger.error("Failed to save login credentials:", error);
    }
  }

  static async clear(): Promise<void> {
    try {
      await AsyncStorage.removeItem(STORAGE_KEYS.LOGIN_CREDENTIALS);
    } catch (error) {
      logger.error("Failed to clear login credentials:", error);
    }
  }
}
