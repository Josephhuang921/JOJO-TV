import { DarkTheme, DefaultTheme, ThemeProvider } from "@react-navigation/native";
import { useFonts } from "expo-font";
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
import Logger from '@/utils/Logger';

const logger = Logger.withTag('RootLayout');

// Install global JS error & unhandled rejection recorders once at module load
installGlobalErrorHandlers();

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = "dark";
  const [loaded, error] = useFonts({
    SpaceMono: require("../assets/fonts/SpaceMono-Regular.ttf"),
  });
  const { loadSettings, remoteInputEnabled, apiBaseUrl } = useSettingsStore();
  const { startServer, stopServer } = useRemoteControlStore();
  const { checkLoginStatus, isLoginModalVisible } = useAuthStore();
  const showUpdateModal = useUpdateStore((s) => s.showUpdateModal);
  const responsiveConfig = useResponsiveLayout();
  const tvSafeMargins = computeTvSafeMargins(responsiveConfig.screenWidth, responsiveConfig.screenHeight);

  useEffect(() => {
    const initializeApp = async () => {
      await loadSettings();
    };
    initializeApp();
    initUpdateStore(); // 初始化更新存储
  }, [loadSettings]);

  useEffect(() => {
    if (apiBaseUrl) {
      checkLoginStatus(apiBaseUrl);
    }
  }, [apiBaseUrl, checkLoginStatus]);

  useEffect(() => {
    if (loaded || error) {
      SplashScreen.hideAsync();
      if (error) {
        logger.warn(`Error in loading fonts: ${error}`);
      }
    }
  }, [loaded, error]);

  // 自動更新檢查已關閉（JOJO 改版 v4）：僅允許設定頁手動點擊「檢查更新」。

  useEffect(() => {
    // 只有在非手机端才启动远程控制服务器
    if (remoteInputEnabled && responsiveConfig.deviceType !== "mobile") {
      startServer();
    } else {
      stopServer();
    }
  }, [remoteInputEnabled, startServer, stopServer, responsiveConfig.deviceType]);

  if (!loaded && !error) {
    return null;
  }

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
