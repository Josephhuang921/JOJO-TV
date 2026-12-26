import { create } from "zustand";
import { SettingsManager } from "@/services/storage";
import { api, ServerConfig } from "@/services/api";
import { storageConfig } from "@/services/storageConfig";
import {
  AudioVolumeMode,
  DEFAULT_AUDIO_VOLUME_MODE,
  normalizeAudioVolumeMode,
} from "@/services/audioVolume";
import {
  DEFAULT_PLAYBACK_ENGINE,
  PlaybackEngine,
  normalizePlaybackEngine,
} from "@/services/nativePlayer";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Logger from "@/utils/Logger";

const logger = Logger.withTag('SettingsStore');

// 模块级引用：当前正在进行的 fetchServerConfig Promise 与 generation 守卫。
// 供 authStore.checkLoginStatus 直接 await，避免用固定超时轮询导致冷启动误判；
// generation 守卫防止较旧的慢请求晚到时覆盖较新的服务器配置。
let serverConfigPromise: Promise<void> | null = null;
let serverConfigGeneration = 0;

/**
 * 获取当前正在进行的 fetchServerConfig Promise（若没有则返回 null）。
 * 调用方可 await 它以确保 serverConfig 已就绪，而不是用固定超时轮询。
 */
export function getServerConfigPromise(): Promise<void> | null {
  return serverConfigPromise;
}

const formatServerConfigError = (error: unknown): string => {
  let errorMessage = '服务器连接失败';
  if (error instanceof Error) {
    switch (error.message) {
      case 'API_URL_NOT_SET':
        errorMessage = 'API地址未设置';
        break;
      case 'UNAUTHORIZED':
        errorMessage = '服务器认证失败';
        break;
      default:
        if (error.message.includes('Network')) {
          errorMessage = '网络连接失败，请检查网络或服务器地址';
        } else if (error.message.includes('timeout')) {
          errorMessage = '连接超时，请检查服务器地址';
        } else if (error.message.includes('404')) {
          errorMessage = '服务器地址无效，请检查API路径';
        } else if (error.message.includes('500')) {
          errorMessage = '服务器内部错误';
        }
        break;
    }
  }
  return errorMessage;
};

interface SettingsState {
  apiBaseUrl: string;
  m3uUrl: string;
  remoteInputEnabled: boolean;
  adFilterEnabled: boolean;
  adFilterV3OptIn: boolean;
  sourceHealthSortingEnabled: boolean;
  /** @deprecated v19 已移除電影天堂實驗模式（ExoPlayer 卡頓），強制恆為 false，供平行批次清理前過渡相容。 */
  movieHeavenStripEnabled: boolean;
  audioVolumeMode: AudioVolumeMode;
  audioVolumeEffectStatus: string | null;
  playbackEngine: PlaybackEngine;
  videoSource: {
    enabledAll: boolean;
    sources: {
      [key: string]: boolean;
    };
  };
  isModalVisible: boolean;
  serverConfig: ServerConfig | null;
  serverConfigError: string | null;
  serverConfigUrl: string | null;
  isLoadingServerConfig: boolean;
  loadSettings: () => Promise<void>;
  fetchServerConfig: () => Promise<void>;
  setApiBaseUrl: (url: string) => void;
  setM3uUrl: (url: string) => void;
  setRemoteInputEnabled: (enabled: boolean) => void;
  setAdFilterEnabled: (enabled: boolean) => void;
  setSourceHealthSortingEnabled: (enabled: boolean) => void;
  setAudioVolumeMode: (mode: AudioVolumeMode) => void;
  setAudioVolumeEffectStatus: (status: string | null) => void;
  setPlaybackEngine: (engine: PlaybackEngine) => void;
  saveSettings: () => Promise<void>;
  setVideoSource: (config: { enabledAll: boolean; sources: { [key: string]: boolean } }) => void;
  showModal: () => void;
  hideModal: () => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  apiBaseUrl: "",
  m3uUrl: "",
  liveStreamSources: [],
  remoteInputEnabled: false,
  adFilterEnabled: false,
  adFilterV3OptIn: false,
  sourceHealthSortingEnabled: true,
  movieHeavenStripEnabled: false,
  audioVolumeMode: DEFAULT_AUDIO_VOLUME_MODE,
  audioVolumeEffectStatus: null,
  playbackEngine: DEFAULT_PLAYBACK_ENGINE,
  isModalVisible: false,
  serverConfig: null,
  serverConfigError: null,
  serverConfigUrl: null,
  isLoadingServerConfig: false,
  videoSource: {
    enabledAll: true,
    sources: {},
  },
  loadSettings: async () => {
    const settings = await SettingsManager.get();
    if (settings.movieHeavenStripEnabled === true) {
      SettingsManager.save({ movieHeavenStripEnabled: false }).catch((error) =>
        logger.info("Failed to reset legacy movieHeavenStripEnabled:", error)
      );
    }
    set({
      apiBaseUrl: settings.apiBaseUrl,
      m3uUrl: settings.m3uUrl,
      remoteInputEnabled: settings.remoteInputEnabled || false,
      adFilterEnabled: settings.adFilterV3OptIn === true && settings.adFilterEnabled === true,
      adFilterV3OptIn: settings.adFilterV3OptIn === true,
      sourceHealthSortingEnabled: settings.sourceHealthSortingEnabled !== false,
      movieHeavenStripEnabled: false,
      audioVolumeMode: normalizeAudioVolumeMode(settings.audioVolumeMode),
      playbackEngine: normalizePlaybackEngine(settings.playbackEngine),
      videoSource: settings.videoSource || {
        enabledAll: true,
        sources: {},
      },
    });
    if (settings.apiBaseUrl) {
      api.setBaseUrl(settings.apiBaseUrl);
      await get().fetchServerConfig();
    } else {
      serverConfigGeneration += 1;
      serverConfigPromise = null;
      api.setBaseUrl("");
      set({
        serverConfig: null,
        serverConfigError: null,
        serverConfigUrl: null,
        isLoadingServerConfig: false,
      });
    }
  },
  fetchServerConfig: () => {
    const gen = ++serverConfigGeneration;
    const requestedUrl = (api.baseURL || get().apiBaseUrl || "").trim() || null;
    let p: Promise<void> | null = null;
    p = (async () => {
      set({
        isLoadingServerConfig: true,
        serverConfigError: null,
        serverConfigUrl: requestedUrl,
      });
      try {
        const config = await api.getServerConfig();
        if (gen !== serverConfigGeneration) {
          return;
        }
        if (config) {
          storageConfig.setStorageType(config.StorageType);
          set({
            serverConfig: config,
            serverConfigError: null,
            serverConfigUrl: requestedUrl,
          });
        } else {
          set({
            serverConfig: null,
            serverConfigError: "无法获取服务器配置",
            serverConfigUrl: requestedUrl,
          });
        }
      } catch (error) {
        if (gen !== serverConfigGeneration) {
          return;
        }
        set({
          serverConfig: null,
          serverConfigError: formatServerConfigError(error),
          serverConfigUrl: requestedUrl,
        });
        logger.error("Failed to fetch server config:", error);
      } finally {
        if (gen === serverConfigGeneration) {
          set({ isLoadingServerConfig: false });
        }
        if (serverConfigPromise === p) {
          serverConfigPromise = null;
        }
      }
    })();
    serverConfigPromise = p;
    return p;
  },
  setApiBaseUrl: (url) => set({ apiBaseUrl: url }),
  setM3uUrl: (url) => set({ m3uUrl: url }),
  setRemoteInputEnabled: (enabled) => set({ remoteInputEnabled: enabled }),
  setAdFilterEnabled: (enabled) => {
    set({ adFilterEnabled: enabled, adFilterV3OptIn: enabled });
    // 廣告過濾開關點擊即持久化，不依賴設定頁「儲存設定」按鈕
    SettingsManager.save({ adFilterEnabled: enabled, adFilterV3OptIn: enabled }).catch((error) =>
      logger.info("Failed to persist adFilterEnabled:", error)
    );
  },
  setSourceHealthSortingEnabled: (enabled) => {
    set({ sourceHealthSortingEnabled: enabled });
    // 來源健康排序開關點擊即持久化，不依賴設定頁「儲存設定」按鈕
    SettingsManager.save({ sourceHealthSortingEnabled: enabled }).catch((error) =>
      logger.info("Failed to persist sourceHealthSortingEnabled:", error)
    );
  },
  setAudioVolumeMode: (mode) => {
    const normalized = normalizeAudioVolumeMode(mode);
    set({ audioVolumeMode: normalized });
    // 音量檔位點擊即持久化，不依賴設定頁「儲存設定」按鈕
    SettingsManager.save({ audioVolumeMode: normalized }).catch((error) =>
      logger.info("Failed to persist audioVolumeMode:", error)
    );
  },
  setAudioVolumeEffectStatus: (status) => set({ audioVolumeEffectStatus: status }),
  setPlaybackEngine: (engine) => {
    const normalized = normalizePlaybackEngine(engine);
    set({ playbackEngine: normalized });
    // 播放引擎切換點擊即持久化，不依賴設定頁「儲存設定」按鈕
    SettingsManager.save({ playbackEngine: normalized }).catch((error) =>
      logger.info("Failed to persist playbackEngine:", error)
    );
  },
  setVideoSource: (config) => set({ videoSource: config }),
  saveSettings: async () => {
    const {
      apiBaseUrl,
      m3uUrl,
      remoteInputEnabled,
      adFilterEnabled,
      adFilterV3OptIn,
      sourceHealthSortingEnabled,
      audioVolumeMode,
      playbackEngine,
      videoSource,
    } = get();
    const currentSettings = await SettingsManager.get();
    const currentApiBaseUrl = currentSettings.apiBaseUrl;
    let processedApiBaseUrl = apiBaseUrl.trim();
    if (processedApiBaseUrl.length > 0) {
      if (processedApiBaseUrl.endsWith("/")) {
        processedApiBaseUrl = processedApiBaseUrl.slice(0, -1);
      }

      if (processedApiBaseUrl.length > 0 && !/^https?:\/\//i.test(processedApiBaseUrl)) {
        const hostPart = processedApiBaseUrl.split("/")[0];
        // Simple check for IP address format.
        const isIpAddress = /^((\d{1,3}\.){3}\d{1,3})(:\d+)?$/.test(hostPart);
        // Check if the domain includes a port.
        const hasPort = /:\d+/.test(hostPart);

        if (isIpAddress || hasPort) {
          processedApiBaseUrl = "http://" + processedApiBaseUrl;
        } else {
          processedApiBaseUrl = "https://" + processedApiBaseUrl;
        }
      }
    }

    await SettingsManager.save({
      apiBaseUrl: processedApiBaseUrl,
      m3uUrl,
      remoteInputEnabled,
      adFilterEnabled,
      adFilterV3OptIn,
      sourceHealthSortingEnabled,
      movieHeavenStripEnabled: false,
      audioVolumeMode: normalizeAudioVolumeMode(audioVolumeMode),
      playbackEngine: normalizePlaybackEngine(playbackEngine),
      videoSource,
    });
    if (currentApiBaseUrl !== processedApiBaseUrl) {
      await AsyncStorage.setItem('authCookies', '');
    }
    api.setBaseUrl(processedApiBaseUrl);
    if (processedApiBaseUrl) {
      // Also update the URL in the state so the input field shows the processed URL
      set({ isModalVisible: false, apiBaseUrl: processedApiBaseUrl, movieHeavenStripEnabled: false });
      await get().fetchServerConfig();
    } else {
      serverConfigGeneration += 1;
      serverConfigPromise = null;
      set({
        isModalVisible: false,
        apiBaseUrl: "",
        movieHeavenStripEnabled: false,
        serverConfig: null,
        serverConfigError: null,
        serverConfigUrl: null,
        isLoadingServerConfig: false,
      });
    }
  },
  showModal: () => set({ isModalVisible: true }),
  hideModal: () => set({ isModalVisible: false }),
}));
