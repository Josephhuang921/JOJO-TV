import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { View, StyleSheet, Alert, Platform, Text, TouchableOpacity, ScrollView } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ThemedView } from "@/components/ThemedView";
import { ThemedText } from "@/components/ThemedText";
import { StyledButton } from "@/components/StyledButton";
import { useThemeColor } from "@/hooks/useThemeColor";
import { useSettingsStore } from "@/stores/settingsStore";
import { LastPlaybackError, LastPlaybackErrorManager } from "@/services/storage";
import { AppErrorEntry, AppErrorLogManager } from "@/utils/errorLog";
// import useAuthStore from "@/stores/authStore";
import { useRemoteControlStore } from "@/stores/remoteControlStore";
import { APIConfigSection } from "@/components/settings/APIConfigSection";
import { AdFilterSection } from "@/components/settings/AdFilterSection";
import { SourceHealthSection } from "@/components/settings/SourceHealthSection";
import { AudioVolumeSection } from "@/components/settings/AudioVolumeSection";
import { PlaybackEngineSection } from "@/components/settings/PlaybackEngineSection";
import { LiveStreamSection } from "@/components/settings/LiveStreamSection";
import { RemoteInputSection } from "@/components/settings/RemoteInputSection";
import { UpdateSection } from "@/components/settings/UpdateSection";
import { TrustDiagnosticsSection } from "@/components/settings/TrustDiagnosticsSection";
// import { VideoSourceSection } from "@/components/settings/VideoSourceSection";
import Toast from "react-native-toast-message";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { getCommonResponsiveStyles } from "@/utils/ResponsiveStyles";
import ResponsiveNavigation from "@/components/navigation/ResponsiveNavigation";
import ResponsiveHeader from "@/components/navigation/ResponsiveHeader";
import { DeviceUtils } from "@/utils/DeviceUtils";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";
import { TvTopNav, TvTopNavHandles } from "@/components/TvTopNav";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import { useNodeHandles } from "@/hooks/useNodeHandles";
import {
  SettingsFocusStopKey,
  buildSettingsFocusLinks,
  buildSettingsFocusOrder,
  computeSettingsScrollTarget,
} from "@/utils/settingsFocus";

type SectionItem = {
  component: React.ReactElement;
  key: string;
};

/** 过滤掉 false/undefined，帮 TypeScript 推断出真正的数组元素类型 */
function isSectionItem(
  item: false | undefined | SectionItem
): item is SectionItem {
  return !!item;
}

export default function SettingsScreen() {
  const loadSettings = useSettingsStore((s) => s.loadSettings);
  const saveSettings = useSettingsStore((s) => s.saveSettings);
  const setApiBaseUrl = useSettingsStore((s) => s.setApiBaseUrl);
  const setM3uUrl = useSettingsStore((s) => s.setM3uUrl);
  const lastMessage = useRemoteControlStore((s) => s.lastMessage);
  const targetPage = useRemoteControlStore((s) => s.targetPage);
  const clearMessage = useRemoteControlStore((s) => s.clearMessage);
  const backgroundColor = useThemeColor({}, "background");
  const insets = useSafeAreaInsets();

  // 响应式布局配置
  const responsiveConfig = useResponsiveLayout();
  const commonStyles = getCommonResponsiveStyles(responsiveConfig);
  const { deviceType, spacing } = responsiveConfig;
  const tvLayout = useTvLayout();
  const isTV = deviceType === "tv";

  const [hasChanges, setHasChanges] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [currentSection, setCurrentSection] = useState<string | null>(null);
  const [lastPlaybackError, setLastPlaybackError] = useState<LastPlaybackError | null>(null);
  const [appErrors, setAppErrors] = useState<AppErrorEntry[]>([]);
  const [navHandles, setNavHandles] = useState<TvTopNavHandles>({});
  const { handles, refFor } = useNodeHandles<SettingsFocusStopKey>();
  const [audioVolumeEntryHandle, setAudioVolumeEntryHandle] = useState<number | undefined>(undefined);
  const handleAudioVolumeEntryChange = useCallback((handle: number | undefined) => {
    setAudioVolumeEntryHandle((prev) => (prev === handle ? prev : handle));
  }, []);
  const [playbackEngineEntryHandle, setPlaybackEngineEntryHandle] = useState<number | undefined>(undefined);
  const handlePlaybackEngineEntryChange = useCallback((handle: number | undefined) => {
    setPlaybackEngineEntryHandle((prev) => (prev === handle ? prev : handle));
  }, []);

  const isMobile = deviceType === "mobile";
  const hasDiagnostics = Boolean(lastPlaybackError || appErrors.length > 0);
  const topNavTargetHandle = isTV ? (navHandles.settings ?? navHandles.active) : undefined;
  const mergedFocusHandles = useMemo(
    () => ({
      ...handles,
      audioVolume: audioVolumeEntryHandle,
      playbackEngine: playbackEngineEntryHandle,
    }),
    [handles, audioVolumeEntryHandle, playbackEngineEntryHandle]
  );
  const focusOrder = useMemo(
    () =>
      buildSettingsFocusOrder({
        isMobile,
        isAndroid: Platform.OS === "android",
        hasDiagnostics,
      }),
    [isMobile, hasDiagnostics]
  );
  const focusLinks = useMemo(
    () =>
      isTV ? buildSettingsFocusLinks(focusOrder, mergedFocusHandles, topNavTargetHandle) : {},
    [isTV, focusOrder, mergedFocusHandles, topNavTargetHandle]
  );

  const apiSectionRef = useRef<any>(null);
  const settingsScrollRef = useRef<any>(null);
  const contentOffsetYRef = useRef<number>(0);
  const sectionOffsetsRef = useRef<Record<string, number>>({});
  const sectionHeightsRef = useRef<Record<string, number>>({});
  const currentSectionRef = useRef<string | null>(null);
  const currentSubOffsetRef = useRef<number>(0);

  // v19/v20/v23: keep focused section visible on TV using measured offsets
  // (including tvContentWidth top offset and dynamic diagnostics card growth).
  const scrollToSection = useCallback((key: string, subOffsetY = 0) => {
    const targetY = computeSettingsScrollTarget({
      contentOffsetY: contentOffsetYRef.current,
      sectionY: sectionOffsetsRef.current[key],
      subOffsetY,
      paddingTop: 24,
    });
    if (targetY === null) return;
    const scroller = settingsScrollRef.current;
    // v20: KeyboardAwareScrollView has no scrollTo (only scrollToPosition);
    // TV uses native ScrollView which implements scrollTo directly.
    if (typeof scroller?.scrollTo === "function") {
      scroller.scrollTo({ y: targetY, animated: true });
    } else if (typeof scroller?.scrollToPosition === "function") {
      scroller.scrollToPosition(0, targetY, true);
    }
  }, []);

  const scrollSettingsToEnd = useCallback(() => {
    const scroller = settingsScrollRef.current;
    if (typeof scroller?.scrollToEnd === "function") {
      scroller.scrollToEnd({ animated: true });
    }
  }, []);

  const focusSection = useCallback(
    (key: string, subOffsetY = 0) => {
      const changed = currentSectionRef.current !== key;
      currentSectionRef.current = key;
      currentSubOffsetRef.current = subOffsetY;
      if (changed) {
        setCurrentSection(key);
      }
      scrollToSection(key, subOffsetY);
    },
    [scrollToSection]
  );

  const handleDiagnosticsFocus = useCallback(() => {
    currentSectionRef.current = "diagnostics";
    currentSubOffsetRef.current = 0;
    scrollToSection("diagnostics");
  }, [scrollToSection]);

  const handleSaveFocus = useCallback(() => {
    currentSectionRef.current = "save";
    currentSubOffsetRef.current = 0;
    scrollSettingsToEnd();
  }, [scrollSettingsToEnd]);

  const handleSectionLayout = useCallback(
    (key: string, y: number) => {
      const prevY = sectionOffsetsRef.current[key];
      sectionOffsetsRef.current[key] = y;
      if (prevY !== undefined && Math.abs(prevY - y) > 1 && currentSectionRef.current === key) {
        scrollToSection(key, currentSubOffsetRef.current);
      }
    },
    [scrollToSection]
  );

  const handleDiagnosticsAreaLayout = useCallback(
    (key: "trustDiagnostics" | "diagnostics", y: number, height: number) => {
      const prevY = sectionOffsetsRef.current[key];
      const prevH = sectionHeightsRef.current[key];
      sectionOffsetsRef.current[key] = y;
      sectionHeightsRef.current[key] = height;
      const changed =
        (prevY !== undefined && Math.abs(prevY - y) > 1) ||
        (prevH !== undefined && Math.abs(prevH - height) > 1);
      if (!changed) return;
      if (currentSectionRef.current === "save") {
        scrollSettingsToEnd();
      } else if (key === "diagnostics" && currentSectionRef.current === "diagnostics") {
        scrollToSection("diagnostics");
      }
    },
    [scrollSettingsToEnd, scrollToSection]
  );
  const liveStreamSectionRef = useRef<any>(null);

  useEffect(() => {
    loadSettings();
    LastPlaybackErrorManager.get().then(setLastPlaybackError);
    AppErrorLogManager.getAll().then(setAppErrors);
  }, [loadSettings]);

  const handleClearDiagnostics = async () => {
    await Promise.all([LastPlaybackErrorManager.clear(), AppErrorLogManager.clear()]);
    setLastPlaybackError(null);
    setAppErrors([]);
  };

  useEffect(() => {
    if (lastMessage && !targetPage) {
      const realMessage = lastMessage.split("_")[0];
      handleRemoteInput(realMessage);
      clearMessage(); // Clear the message after processing
      markAsChanged();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMessage, targetPage]);

  const handleRemoteInput = (message: string) => {
    // Handle remote input based on currently focused section
    if (currentSection === "api" && apiSectionRef.current) {
      // API Config Section
      setApiBaseUrl(message);
    } else if (currentSection === "livestream" && liveStreamSectionRef.current) {
      // Live Stream Section
      setM3uUrl(message);
    }
  };

  const handleSave = async () => {
    setIsLoading(true);
    try {
      await saveSettings();
      setHasChanges(false);
      Toast.show({
        type: "success",
        text1: "儲存成功",
      });
    } catch {
      Alert.alert("錯誤", "儲存設定失敗");
    } finally {
      setIsLoading(false);
    }
  };

  const markAsChanged = () => {
    setHasChanges(true);
  };

  const rawSections = [
    {
      component: (
        <AdFilterSection
          hasTVPreferredFocus={isTV}
          nextFocusUp={isTV ? focusLinks.adfilter?.nextFocusUp : undefined}
          nextFocusDown={isTV ? focusLinks.adfilter?.nextFocusDown : undefined}
          onRegisterRef={isTV ? refFor("adfilter") : undefined}
          onChanged={markAsChanged}
          onFocus={() => focusSection("adfilter")}
        />
      ),
      key: "adfilter",
    },
    {
      component: (
        <SourceHealthSection
          nextFocusUp={isTV ? focusLinks.sourceHealth?.nextFocusUp : undefined}
          nextFocusDown={isTV ? focusLinks.sourceHealth?.nextFocusDown : undefined}
          resetNextFocusUp={isTV ? focusLinks.sourceHealthReset?.nextFocusUp : undefined}
          resetNextFocusDown={isTV ? focusLinks.sourceHealthReset?.nextFocusDown : undefined}
          onRegisterRef={isTV ? refFor("sourceHealth") : undefined}
          onRegisterResetRef={isTV ? refFor("sourceHealthReset") : undefined}
          onChanged={markAsChanged}
          onFocus={() => focusSection("sourceHealth")}
          onFocusReset={(offsetY) => focusSection("sourceHealth", offsetY ?? 0)}
        />
      ),
      key: "sourceHealth",
    },
    {
      component: (
        <AudioVolumeSection
          nextFocusUp={isTV ? focusLinks.audioVolume?.nextFocusUp : undefined}
          nextFocusDown={isTV ? focusLinks.audioVolume?.nextFocusDown : undefined}
          onEntryHandleChange={isTV ? handleAudioVolumeEntryChange : undefined}
          onChanged={markAsChanged}
          onFocus={() => focusSection("audioVolume")}
        />
      ),
      key: "audioVolume",
    },
    {
      component: (
        <PlaybackEngineSection
          nextFocusUp={isTV ? focusLinks.playbackEngine?.nextFocusUp : undefined}
          nextFocusDown={isTV ? focusLinks.playbackEngine?.nextFocusDown : undefined}
          onEntryHandleChange={isTV ? handlePlaybackEngineEntryChange : undefined}
          onChanged={markAsChanged}
          onFocus={() => focusSection("playbackEngine")}
        />
      ),
      key: "playbackEngine",
    },
    deviceType !== "mobile" && {
      component: (
        <RemoteInputSection
          nextFocusUp={isTV ? focusLinks.remote?.nextFocusUp : undefined}
          nextFocusDown={isTV ? focusLinks.remote?.nextFocusDown : undefined}
          onRegisterRef={isTV ? refFor("remote") : undefined}
          onChanged={markAsChanged}
          onFocus={() => focusSection("remote")}
        />
      ),
      key: "remote",
    },
    {
      component: (
        <APIConfigSection
          ref={apiSectionRef}
          nextFocusUp={isTV ? focusLinks.api?.nextFocusUp : undefined}
          nextFocusDown={isTV ? focusLinks.api?.nextFocusDown : undefined}
          onRegisterRef={isTV ? refFor("api") : undefined}
          onChanged={markAsChanged}
          hideDescription={deviceType === "mobile"}
          onFocus={() => focusSection("api")}
        />
      ),
      key: "api",
    },
    deviceType !== "mobile" && {
      component: (
        <LiveStreamSection
          ref={liveStreamSectionRef}
          nextFocusUp={isTV ? focusLinks.livestream?.nextFocusUp : undefined}
          nextFocusDown={isTV ? focusLinks.livestream?.nextFocusDown : undefined}
          onRegisterRef={isTV ? refFor("livestream") : undefined}
          onChanged={markAsChanged}
          onFocus={() => focusSection("livestream")}
        />
      ),
      key: "livestream",
    },
    Platform.OS === "android" && {
      component: (
        <UpdateSection
          nextFocusUp={isTV ? focusLinks.update?.nextFocusUp : undefined}
          nextFocusDown={isTV ? focusLinks.update?.nextFocusDown : undefined}
          onRegisterRef={isTV ? refFor("update") : undefined}
          onFocus={() => focusSection("update")}
        />
      ),
      key: "update",
    },
  ] as const; // 把每个对象都当作字面量保留
  /** 这里得到的 sections 已经是 SectionItem[]（没有 false） */
  const sections: SectionItem[] = rawSections.filter(isSectionItem);

  // 动态样式
  const dynamicStyles = createResponsiveStyles(deviceType, spacing, insets);

  const renderMobileSettingsContent = () => (
    <ScrollView
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled={true}
      scrollEnabled={true}
      style={mobileSettingsStyles.scroll}
      contentContainerStyle={mobileSettingsStyles.scrollContent}
      showsVerticalScrollIndicator={false}
    >
      {/* 版本資訊 Grouped Card */}
      <Text style={mobileSettingsStyles.sectionHeader}>關於</Text>
      <View style={mobileSettingsStyles.versionCard}>
        <Text style={mobileSettingsStyles.versionTitle}>JOJO TV 改版 v28（基於 1.3.14）</Text>
        <Text style={mobileSettingsStyles.versionSub}>
          自動更新已關閉 · 廣告過濾預設關閉（確認播放正常後可手動開啟）
        </Text>
      </View>

      {/* 各設定群組 */}
      {sections.map((item) => {
        const headerLabel =
          item.key === "adfilter"
            ? "播放設定"
            : item.key === "api"
            ? "伺服器"
            : item.key === "update"
            ? "應用程式更新"
            : undefined;
        return (
          <View key={item.key} style={mobileSettingsStyles.groupBlock}>
            {headerLabel ? (
              <Text style={mobileSettingsStyles.sectionHeader}>{headerLabel}</Text>
            ) : null}
            {item.component}
            {item.key === "update" ? (
              <Text style={mobileSettingsStyles.groupFooter}>
                自動更新已關閉（避免官方更新覆蓋改版）
              </Text>
            ) : null}
          </View>
        );
      })}

      {/* 診斷資訊 Grouped Card */}
      <View style={mobileSettingsStyles.groupBlock}>
        <View style={mobileSettingsStyles.sectionHeaderRow}>
          <Text style={mobileSettingsStyles.sectionHeader}>診斷資訊</Text>
          {(lastPlaybackError || appErrors.length > 0) && (
            <TouchableOpacity
              onPress={handleClearDiagnostics}
              activeOpacity={0.7}
              style={mobileSettingsStyles.clearDiagBtn}
            >
              <Text style={mobileSettingsStyles.clearDiagText}>清除紀錄</Text>
            </TouchableOpacity>
          )}
        </View>
        <View style={mobileSettingsStyles.diagCard}>
          {lastPlaybackError || appErrors.length > 0 ? (
            <>
              {appErrors.slice(0, 5).map((entry, idx) => (
                <View key={`${entry.timestamp}-${idx}`}>
                  <View style={mobileSettingsStyles.diagRow}>
                    <Text style={mobileSettingsStyles.diagEntryTitle}>
                      [{entry.type.toUpperCase()}] {new Date(entry.timestamp).toLocaleString("zh-TW")}
                      {entry.page ? ` · ${entry.page}` : ""}
                      {entry.stage ? ` (${entry.stage})` : ""}
                    </Text>
                    <Text style={mobileSettingsStyles.diagEntryMessage}>
                      {entry.message}
                      {entry.source ? ` · 來源：${entry.source}` : ""}
                      {entry.errorType ? ` · 類型：${entry.errorType}` : ""}
                      {entry.elapsedMs !== undefined ? ` · 耗時：${(entry.elapsedMs / 1000).toFixed(1)}s` : ""}
                      {entry.host ? ` · 主機：${entry.host}` : ""}
                    </Text>
                  </View>
                  {(idx < Math.min(appErrors.length, 5) - 1 || lastPlaybackError) && (
                    <View style={mobileSettingsStyles.rowSeparator} />
                  )}
                </View>
              ))}
              {lastPlaybackError && (
                <View style={mobileSettingsStyles.diagRow}>
                  <Text style={mobileSettingsStyles.diagEntryTitle}>
                    [PLAYBACK] {new Date(lastPlaybackError.timestamp).toLocaleString("zh-TW")} · 階段：
                    {lastPlaybackError.stage}
                  </Text>
                  <Text style={mobileSettingsStyles.diagEntryMessage}>
                    {lastPlaybackError.message}
                  </Text>
                  {lastPlaybackError.detail &&
                    !lastPlaybackError.message.includes(lastPlaybackError.detail) && (
                      <Text style={mobileSettingsStyles.diagEntryMeta}>
                        詳細：{lastPlaybackError.detail}
                      </Text>
                    )}
                  {(lastPlaybackError.source ||
                    lastPlaybackError.episodeIndex !== undefined ||
                    lastPlaybackError.errorType ||
                    lastPlaybackError.elapsedMs !== undefined) && (
                    <Text style={mobileSettingsStyles.diagEntryMeta}>
                      來源/集數：{lastPlaybackError.source || "-"}
                      {lastPlaybackError.episodeIndex !== undefined
                        ? ` · 第 ${lastPlaybackError.episodeIndex} 集`
                        : ""}
                      {lastPlaybackError.errorType ? ` · 類型：${lastPlaybackError.errorType}` : ""}
                      {lastPlaybackError.elapsedMs !== undefined
                        ? ` · 耗時：${(lastPlaybackError.elapsedMs / 1000).toFixed(1)}s`
                        : ""}
                    </Text>
                  )}
                  {lastPlaybackError.host && (
                    <Text style={mobileSettingsStyles.diagEntryMeta}>
                      主機：{lastPlaybackError.host}
                    </Text>
                  )}
                </View>
              )}
            </>
          ) : (
            <View style={mobileSettingsStyles.diagRow}>
              <Text style={mobileSettingsStyles.diagEmpty}>目前沒有錯誤紀錄</Text>
            </View>
          )}
        </View>
      </View>

      {/* 儲存設定 Pill Button */}
      <TouchableOpacity
        onPress={handleSave}
        disabled={!hasChanges || isLoading}
        activeOpacity={0.82}
        style={[
          mobileSettingsStyles.savePill,
          (!hasChanges || isLoading) && mobileSettingsStyles.savePillDisabled,
        ]}
        accessibilityRole="button"
      >
        <Text style={mobileSettingsStyles.savePillText}>
          {isLoading ? "儲存中..." : "儲存設定"}
        </Text>
      </TouchableOpacity>
    </ScrollView>
  );

  const renderSettingsContent = () => {
    const inner = (
      <ThemedView
        style={[
          isTV ? dynamicStyles.tvContainer : [commonStyles.container, dynamicStyles.container],
        ]}
      >
        <View
          style={isTV ? dynamicStyles.tvContentWidth : dynamicStyles.scrollView}
          onLayout={(e) => {
            contentOffsetYRef.current = e.nativeEvent.layout.y;
          }}
        >
          <View style={dynamicStyles.versionBanner}>
            <ThemedText style={dynamicStyles.versionBannerText}>
              JOJO TV 改版 v28（基於 1.3.14）
            </ThemedText>
            <ThemedText style={dynamicStyles.versionBannerSub}>
              自動更新已關閉 · 廣告過濾預設關閉（確認播放正常後可手動開啟）
            </ThemedText>
          </View>

          {sections.map(item => (
            <View
              key={item.key}
              style={dynamicStyles.itemWrapper}
              onLayout={(e) => {
                handleSectionLayout(item.key, e.nativeEvent.layout.y);
              }}
            >
              {item.component}
            </View>
          ))}

          <View
            onLayout={(e) => {
              const { y, height } = e.nativeEvent.layout;
              handleDiagnosticsAreaLayout("trustDiagnostics", y, height);
            }}
          >
            <TrustDiagnosticsSection />
          </View>
          <View
            style={dynamicStyles.diagCard}
            onLayout={(e) => {
              const { y, height } = e.nativeEvent.layout;
              handleDiagnosticsAreaLayout("diagnostics", y, height);
            }}
          >
            <View style={dynamicStyles.diagHeader}>
              <ThemedText style={dynamicStyles.diagTitle}>最近錯誤診斷（App / JS / 播放）</ThemedText>
              {hasDiagnostics && (
                <StyledButton
                  ref={isTV ? refFor("diagClear") : undefined}
                  text="清除診斷"
                  variant="ghost"
                  nextFocusUp={isTV ? focusLinks.diagClear?.nextFocusUp : undefined}
                  nextFocusDown={isTV ? focusLinks.diagClear?.nextFocusDown : undefined}
                  onFocus={handleDiagnosticsFocus}
                  onPress={handleClearDiagnostics}
                  style={dynamicStyles.diagClearButton}
                />
              )}
            </View>
            {lastPlaybackError || appErrors.length > 0 ? (
              <View style={dynamicStyles.diagBody}>
                {appErrors.slice(0, 5).map((entry, idx) => (
                  <View key={`${entry.timestamp}-${idx}`} style={dynamicStyles.diagEntry}>
                    <ThemedText style={dynamicStyles.diagLine}>
                      [{entry.type.toUpperCase()}] {new Date(entry.timestamp).toLocaleString("zh-TW")}
                      {entry.page ? ` · ${entry.page}` : ""}
                      {entry.stage ? ` (${entry.stage})` : ""}
                    </ThemedText>
                    <ThemedText style={dynamicStyles.diagLine}>
                      訊息：{entry.message}
                      {entry.source ? ` · 來源：${entry.source}` : ""}
                      {entry.errorType ? ` · 類型：${entry.errorType}` : ""}
                      {entry.elapsedMs !== undefined ? ` · 耗時：${(entry.elapsedMs / 1000).toFixed(1)}s` : ""}
                      {entry.host ? ` · 主機：${entry.host}` : ""}
                    </ThemedText>
                  </View>
                ))}
                {lastPlaybackError && (
                  <View style={dynamicStyles.diagEntry}>
                    <ThemedText style={dynamicStyles.diagLine}>
                      [PLAYBACK] {new Date(lastPlaybackError.timestamp).toLocaleString("zh-TW")} · 階段：{lastPlaybackError.stage}
                    </ThemedText>
                    <ThemedText style={dynamicStyles.diagLine}>
                      訊息：{lastPlaybackError.message}
                    </ThemedText>
                    {lastPlaybackError.detail &&
                      !lastPlaybackError.message.includes(lastPlaybackError.detail) && (
                        <ThemedText style={dynamicStyles.diagLine}>
                          詳細：{lastPlaybackError.detail}
                        </ThemedText>
                      )}
                    {(lastPlaybackError.source ||
                      lastPlaybackError.episodeIndex !== undefined ||
                      lastPlaybackError.errorType ||
                      lastPlaybackError.elapsedMs !== undefined) && (
                      <ThemedText style={dynamicStyles.diagLine}>
                        來源/集數：{lastPlaybackError.source || "-"}
                        {lastPlaybackError.episodeIndex !== undefined ? ` · 第 ${lastPlaybackError.episodeIndex} 集` : ""}
                        {lastPlaybackError.errorType ? ` · 類型：${lastPlaybackError.errorType}` : ""}
                        {lastPlaybackError.elapsedMs !== undefined
                          ? ` · 耗時：${(lastPlaybackError.elapsedMs / 1000).toFixed(1)}s`
                          : ""}
                      </ThemedText>
                    )}
                    {lastPlaybackError.host && (
                      <ThemedText style={dynamicStyles.diagLine}>
                        主機：{lastPlaybackError.host}
                      </ThemedText>
                    )}
                  </View>
                )}
              </View>
            ) : (
              <ThemedText style={dynamicStyles.diagEmpty}>無</ThemedText>
            )}
          </View>

          <View style={dynamicStyles.footer}>
            <StyledButton
              ref={isTV ? refFor("save") : undefined}
              text={isLoading ? "儲存中..." : "儲存設定"}
              onPress={handleSave}
              onFocus={handleSaveFocus}
              nextFocusUp={isTV ? focusLinks.save?.nextFocusUp : undefined}
              nextFocusDown={isTV ? focusLinks.save?.nextFocusDown : undefined}
              variant="primary"
              disabled={isLoading}
              style={[dynamicStyles.saveButton, (!hasChanges || isLoading) && dynamicStyles.disabledButton]}
            />
          </View>
        </View>
      </ThemedView>
    );
    // v20: TV uses a plain ScrollView (real scrollTo + native
    // focus-into-view); KeyboardAwareScrollView is only for touch devices
    // with on-screen keyboards.
    if (isTV) {
      return (
        <ScrollView
          ref={settingsScrollRef}
          scrollEnabled={true}
          style={{ flex: 1, backgroundColor: Colors.dark.background }}
          contentContainerStyle={{ flexGrow: 1 }}
          showsVerticalScrollIndicator={false}
        >
          {inner}
        </ScrollView>
      );
    }
    return (
      <ScrollView
        ref={settingsScrollRef}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled={true}
        scrollEnabled={true}
        style={{ flex: 1, backgroundColor }}
        showsVerticalScrollIndicator={true}
      >
        {inner}
      </ScrollView>
    );
  };

  // 根据设备类型决定是否包装在响应式导航中
  if (isTV) {
    return (
      <TvSafeArea>
        <TvTopNav
          activeRoute="settings"
          downTargetHandle={handles.adfilter}
          onHandlesChange={setNavHandles}
          rightLabel={hasChanges ? "有未儲存的變更" : `視窗 ${tvLayout.screenWidth}×${tvLayout.screenHeight}`}
        />
        {renderSettingsContent()}
      </TvSafeArea>
    );
  }

  if (isMobile) {
    return (
      <ResponsiveNavigation>
        <ResponsiveHeader title="設定" />
        {renderMobileSettingsContent()}
      </ResponsiveNavigation>
    );
  }

  return (
    <ResponsiveNavigation>
      <ResponsiveHeader title="設定" showBackButton />
      {renderSettingsContent()}
    </ResponsiveNavigation>
  );
}

const createResponsiveStyles = (deviceType: string, spacing: number, insets: any) => {
  const isMobile = deviceType === "mobile";
  const isTablet = deviceType === "tablet";
  const minTouchTarget = DeviceUtils.getMinTouchTargetSize();

  return StyleSheet.create({
    container: {
      flex: 1,
      padding: spacing,
      paddingTop: isMobile ? insets.top + spacing : insets.top + spacing * 1.5,
    },
    tvContainer: {
      flexGrow: 1,
      backgroundColor: Colors.dark.background,
      alignItems: "center",
      paddingTop: 8,
      paddingBottom: 28,
      paddingHorizontal: 6,
    },
    tvContentWidth: {
      width: "100%",
      maxWidth: 1120,
    },
    header: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      marginBottom: spacing,
    },
    title: {
      fontSize: isMobile ? 24 : isTablet ? 28 : 32,
      fontWeight: "bold",
      paddingTop: spacing,
      color: "white",
    },
    scrollView: {
      flex: 1,
    },
    listContent: {
      paddingBottom: spacing,
    },
    footer: {
      paddingTop: spacing,
      paddingBottom: 12,
      alignItems: isMobile ? "center" : "flex-end",
    },
    saveButton: {
      minHeight: isMobile ? minTouchTarget : 50,
      minWidth: isMobile ? undefined : 160,
      width: isMobile ? "100%" : undefined,
      maxWidth: isMobile ? 280 : undefined,
    },
    disabledButton: {
      opacity: 0.5,
    },
    itemWrapper: {
      marginBottom: spacing,
    },
    versionBanner: {
      padding: 16,
      marginBottom: spacing,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: Colors.dark.border,
      backgroundColor: Colors.dark.surface,
    },
    versionBannerText: {
      fontSize: isMobile ? 17 : 20,
      fontWeight: "bold",
      color: Colors.dark.focusBorder,
    },
    versionBannerSub: {
      fontSize: isMobile ? 13 : 14,
      color: Colors.dark.textMuted,
      marginTop: 4,
    },
    diagCard: {
      padding: 16,
      marginBottom: spacing,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: Colors.dark.border,
      backgroundColor: Colors.dark.surface,
    },
    diagHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 8,
    },
    diagTitle: {
      fontSize: isMobile ? 16 : 18,
      fontWeight: "bold",
      color: Colors.dark.text,
    },
    diagClearButton: {
      paddingHorizontal: 12,
      paddingVertical: 6,
    },
    diagBody: {
      gap: 8,
    },
    diagEntry: {
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderRadius: 8,
      backgroundColor: "rgba(255, 255, 255, 0.04)",
      gap: 2,
    },
    diagLine: {
      fontSize: isMobile ? 13 : 14,
      color: Colors.dark.textMuted,
    },
    diagEmpty: {
      fontSize: isMobile ? 14 : 15,
      color: Colors.dark.textMuted,
    },
  });
};

const mobileSettingsStyles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: IOSTheme.colors.systemBackground,
  },
  scrollContent: {
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    paddingTop: 12,
    paddingBottom: 32,
  },
  groupBlock: {
    marginTop: 20,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionHeader: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.footnote.fontSize,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  groupFooter: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.footnote.fontSize,
    marginTop: 8,
    paddingHorizontal: 4,
  },
  versionCard: {
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderRadius: IOSTheme.radii.group,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  versionTitle: {
    fontSize: 17,
    fontWeight: "600",
    color: IOSTheme.colors.accent,
  },
  versionSub: {
    fontSize: IOSTheme.typography.footnote.fontSize,
    lineHeight: IOSTheme.typography.footnote.lineHeight,
    color: IOSTheme.colors.secondaryLabel,
    marginTop: 4,
  },
  clearDiagBtn: {
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: 4,
    marginBottom: 4,
  },
  clearDiagText: {
    color: IOSTheme.colors.accent,
    fontSize: IOSTheme.typography.footnote.fontSize,
    fontWeight: "500",
  },
  diagCard: {
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderRadius: IOSTheme.radii.group,
    overflow: "hidden",
  },
  diagRow: {
    minHeight: IOSTheme.spacing.settingsRowMinHeight,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: "center",
    gap: 3,
  },
  rowSeparator: {
    height: IOSTheme.hairlineWidth,
    backgroundColor: IOSTheme.colors.separator,
    marginLeft: 16,
  },
  diagEntryTitle: {
    color: IOSTheme.colors.label,
    fontSize: 13,
    fontWeight: "600",
  },
  diagEntryMessage: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: 13,
    lineHeight: 18,
  },
  diagEntryMeta: {
    color: IOSTheme.colors.tertiaryLabel,
    fontSize: 12,
  },
  diagEmpty: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: 15,
  },
  savePill: {
    marginTop: 28,
    height: 50,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.accent,
    justifyContent: "center",
    alignItems: "center",
  },
  savePillDisabled: {
    backgroundColor: IOSTheme.colors.accentDisabled,
  },
  savePillText: {
    color: IOSTheme.colors.label,
    fontSize: IOSTheme.typography.headline.fontSize,
    fontWeight: "600",
  },
});
