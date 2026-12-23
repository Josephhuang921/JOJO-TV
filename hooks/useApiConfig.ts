import { useEffect } from 'react';
import { useSettingsStore } from '@/stores/settingsStore';
import { api } from '@/services/api';

export interface ApiConfigStatus {
  isConfigured: boolean;
  isValidating: boolean;
  isValid: boolean | null;
  error: string | null;
  needsConfiguration: boolean;
}

export const useApiConfig = () => {
  const {
    apiBaseUrl,
    serverConfig,
    serverConfigError,
    serverConfigUrl,
    isLoadingServerConfig,
    fetchServerConfig,
  } = useSettingsStore();

  const trimmedUrl = apiBaseUrl ? apiBaseUrl.trim() : '';
  const isConfigured = Boolean(trimmedUrl);
  const needsConfiguration = !isConfigured;
  const hasMatchingResult =
    isConfigured && !isLoadingServerConfig && serverConfigUrl === trimmedUrl;

  // 僅在目前 URL 尚未有對應結果且無進行中請求時觸發一次驗證，避免冷啟動重複打 /api/server-config
  useEffect(() => {
    if (!isConfigured || isLoadingServerConfig) {
      return;
    }
    if (serverConfigUrl === trimmedUrl) {
      return;
    }
    if (api.baseURL === trimmedUrl) {
      fetchServerConfig();
    }
  }, [isConfigured, isLoadingServerConfig, serverConfigUrl, trimmedUrl, fetchServerConfig]);

  let isValidating = false;
  let isValid: boolean | null = null;
  let error: string | null = null;

  if (!isConfigured) {
    isValidating = false;
    isValid = false;
    error = null;
  } else if (isLoadingServerConfig || !hasMatchingResult) {
    isValidating = true;
    isValid = null;
    error = null;
  } else if (serverConfig) {
    isValidating = false;
    isValid = true;
    error = null;
  } else {
    isValidating = false;
    isValid = false;
    error = serverConfigError || '无法获取服务器配置';
  }

  const status: ApiConfigStatus = {
    isConfigured,
    isValidating,
    isValid,
    error,
    needsConfiguration,
  };

  return status;
};

export const getApiConfigErrorMessage = (status: ApiConfigStatus): string => {
  if (status.needsConfiguration) {
    return '请点击右上角设置按钮，配置您的服务器地址';
  }

  if (status.error) {
    return status.error;
  }

  if (status.isValidating) {
    return '正在验证服务器配置...';
  }

  if (status.isValid === false) {
    return '服务器配置验证失败，请检查设置';
  }

  return '加载失败，请重试';
};