import { DarkTheme, DefaultTheme, ThemeProvider } from "@react-navigation/native";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";
import { Platform, View, StyleSheet } from "react-native";
import Toast from "react-native-toast-message";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { useSettingsStore } from "@/stores/settingsStore";
import { useRemoteControlStore } from "@/stores/remoteControlStore";
import LoginModal from "@/components/LoginModal";
import useAuthStore from "@/stores/authStore";
import { initUpdateStore, useUpdateStore } from "@/stores/updateStore";
import { UpdateModal } from "@/components/UpdateModal";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { computeTvSafeMargins } from "@/constants/TvLayout";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { installGlobalErrorHandlers } from "@/utils/errorLog";

// Install global JS error & unhandled rejection recorders once at module load
installGlobalErrorHandlers();

// Prevent the splash screen from auto-hiding before root layout mounts.
SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const colorScheme = "dark";
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const remoteInputEnabled = useSettingsStore((s) => s.remoteInputEnabled);
  const apiBaseUrl = useSettingsStore((s) => s.apiBaseUrl);
  const startServer = useRemoteControlStore((s) => s.startServer);
  const stopServer = useRemoteControlStore((s) => s.stopServer);
  const checkLoginStatus = useAuthStore((s) => s.checkLoginStatus);
  const isLoginModalVisible = useAuthStore((s) => s.isLoginModalVisible);
  const showUpdateModal = useUpdateStore((s) => s.showUpdateModal);
  const responsiveConfig = useResponsiveLayout();
  const tvSafeMargins = computeTvSafeMargins(responsiveConfig.screenWidth, responsiveConfig.screenHeight);

  useEffect(() => {
    const initializeApp = async () => {
      await loadSettings();
    };
    initializeApp();
    initUpdateStore(); // 初始化更新存储
    // 移除 SpaceMono 字體閘門：不因可選字體載入失敗或延遲阻擋首屏渲染
    SplashScreen.hideAsync().catch(() => {});
  }, [loadSettings]);

  useEffect(() => {
    if (apiBaseUrl) {
      checkLoginStatus(apiBaseUrl);
    }
  }, [apiBaseUrl, checkLoginStatus]);

  // 自動更新檢查已關閉（JOJO 改版 v4）：僅允許設定頁手動點擊「檢查更新」。

  useEffect(() => {
    // 只有在非手机端才启动远程控制服务器
    if (remoteInputEnabled && responsiveConfig.deviceType !== "mobile") {
      startServer();
    } else {
      stopServer();
    }
  }, [remoteInputEnabled, startServer, stopServer, responsiveConfig.deviceType]);

  return (
    <AppErrorBoundary scope="root">
      <SafeAreaProvider>
        <ThemeProvider value={colorScheme === "dark" ? DarkTheme : DefaultTheme}>
          <View style={styles.container}>
            <Stack>
              <Stack.Screen name="index" options={{ headerShown: false }} />
              <Stack.Screen name="detail" options={{ headerShown: false }} />
              {Platform.OS !== "web" && <Stack.Screen name="play" options={{ headerShown: false }} />}
              <Stack.Screen name="search" options={{ headerShown: false }} />
              <Stack.Screen name="live" options={{ headerShown: false }} />
              <Stack.Screen name="settings" options={{ headerShown: false }} />
              <Stack.Screen name="favorites" options={{ headerShown: false }} />
              <Stack.Screen name="+not-found" />
            </Stack>
          </View>
          <Toast
            topOffset={responsiveConfig.deviceType === "tv" ? tvSafeMargins.vertical + 8 : 40}
            bottomOffset={responsiveConfig.deviceType === "tv" ? tvSafeMargins.vertical + 8 : 40}
          />
          {isLoginModalVisible && <LoginModal />}
          {showUpdateModal && <UpdateModal />}
        </ThemeProvider>
      </SafeAreaProvider>
    </AppErrorBoundary>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
