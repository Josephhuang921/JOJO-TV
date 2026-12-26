import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Pressable, StyleSheet, Platform } from "react-native";
import { ThemedText } from "@/components/ThemedText";
import { SettingsSection } from "./SettingsSection";
import { useSettingsStore } from "@/stores/settingsStore";
import { PlaybackEngine, isNativePlayerAvailable } from "@/services/nativePlayer";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { useNodeHandles } from "@/hooks/useNodeHandles";

interface EngineOption {
  value: PlaybackEngine;
  label: string;
}

const ENGINE_OPTIONS: EngineOption[] = [
  { value: "legacy", label: "舊版引擎（預設）" },
  { value: "native", label: "原生引擎（實驗）" },
];

const TV_SELECTED_BLUE = "#0A84FF";
const TV_SELECTED_BG = "rgba(10, 132, 255, 0.24)";
const TV_SELECTED_FOCUS_BORDER = "#93C5FD";

interface OptionButtonProps {
  option: EngineOption;
  selected: boolean;
  isMobile: boolean;
  nextFocusUp?: number;
  nextFocusDown?: number;
  nextFocusLeft?: number;
  nextFocusRight?: number;
  registerNode?: (node: any) => void;
  onSelect: (engine: PlaybackEngine) => void;
  onFocusOption: () => void;
}

const EngineOptionButton: React.FC<OptionButtonProps> = ({
  option,
  selected,
  isMobile,
  nextFocusUp,
  nextFocusDown,
  nextFocusLeft,
  nextFocusRight,
  registerNode,
  onSelect,
  onFocusOption,
}) => {
  const [isFocused, setIsFocused] = useState(false);

  const handlePress = useCallback(() => {
    onSelect(option.value);
  }, [onSelect, option.value]);

  const handleFocus = useCallback(() => {
    setIsFocused(true);
    onFocusOption();
  }, [onFocusOption]);

  const handleBlur = useCallback(() => {
    setIsFocused(false);
  }, []);

  if (isMobile) {
    return (
      <Pressable
        focusable={false}
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        style={({ pressed }) => [
          styles.mobileSegmentButton,
          selected && styles.mobileSegmentButtonSelected,
          pressed && styles.mobileSegmentButtonPressed,
        ]}
      >
        {({ pressed }) => (
          <ThemedText
            style={[
              styles.mobileSegmentLabel,
              selected && styles.mobileSegmentLabelSelected,
              pressed && { opacity: 0.85 },
            ]}
            numberOfLines={1}
          >
            {option.label}
          </ThemedText>
        )}
      </Pressable>
    );
  }

  return (
    <Pressable
      ref={registerNode}
      focusable={true}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      android_ripple={Platform.isTV ? { color: "transparent" } : { color: TV_SELECTED_BG }}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ focused }) => {
        const activeFocus = focused || isFocused;
        return [
          styles.tvOptionButton,
          selected && styles.tvOptionButtonSelected,
          activeFocus && styles.tvOptionButtonFocused,
          selected && activeFocus && styles.tvOptionButtonSelectedFocused,
        ];
      }}
    >
      {({ focused }) => {
        const activeFocus = focused || isFocused;
        return (
          <ThemedText
            style={[
              styles.tvOptionLabel,
              selected && styles.tvOptionLabelSelected,
              activeFocus && styles.tvOptionLabelFocused,
            ]}
            numberOfLines={1}
          >
            {option.label}
          </ThemedText>
        );
      }}
    </Pressable>
  );
};

interface PlaybackEngineSectionProps {
  onChanged: () => void;
  onFocus?: () => void;
  nextFocusUp?: number;
  nextFocusDown?: number;
  onEntryHandleChange?: (handle: number | undefined) => void;
}

export const PlaybackEngineSection: React.FC<PlaybackEngineSectionProps> = ({
  onChanged,
  onFocus,
  nextFocusUp,
  nextFocusDown,
  onEntryHandleChange,
}) => {
  const playbackEngine = useSettingsStore((s) => s.playbackEngine);
  const setPlaybackEngine = useSettingsStore((s) => s.setPlaybackEngine);
  const isMobile = useResponsiveLayout().deviceType === "mobile";
  const { handles, refFor } = useNodeHandles<PlaybackEngine>();
  const lastReportedEntryHandleRef = useRef<number | undefined>(undefined);

  const entryHandle = handles.legacy;
  useEffect(() => {
    if (!onEntryHandleChange) return;
    if (lastReportedEntryHandleRef.current === entryHandle) return;
    lastReportedEntryHandleRef.current = entryHandle;
    onEntryHandleChange(entryHandle);
  }, [entryHandle, onEntryHandleChange]);

  const handleSelect = useCallback(
    (engine: PlaybackEngine) => {
      if (engine === playbackEngine) {
        return;
      }
      setPlaybackEngine(engine);
      onChanged();
    },
    [playbackEngine, setPlaybackEngine, onChanged]
  );

  const handleFocusOption = useCallback(() => {
    onFocus?.();
  }, [onFocus]);

  const nativeAvailable = isNativePlayerAvailable();
  const statusText =
    playbackEngine === "native"
      ? nativeAvailable
        ? "原生 Media3（僅點播；暫無音量增強/AGC，重進播放頁生效）"
        : "原生模組未載入（目前裝置/環境將無法使用原生引擎，請改回舊版）"
      : "舊版 expo-av（預設，支援音量增強/AGC 與完整直播/點播）";
  const isWarning = playbackEngine === "native" && !nativeAvailable;

  if (isMobile) {
    return (
      <SettingsSection focusable={false}>
        <View style={styles.mobileHeader}>
          <ThemedText style={styles.mobileSettingName}>播放引擎（實驗）</ThemedText>
          <ThemedText style={styles.mobileSettingDescription}>
            選擇點播（VOD）播放器核心；原生 Media3 引擎暫無音量增強/AGC，且直播仍使用舊版引擎。切換後立即儲存，需重新進入播放頁生效。
          </ThemedText>
        </View>
        <View style={styles.mobileSegmentedControl}>
          {ENGINE_OPTIONS.map((option) => (
            <EngineOptionButton
              key={option.value}
              option={option}
              selected={playbackEngine === option.value}
              isMobile
              onSelect={handleSelect}
              onFocusOption={handleFocusOption}
            />
          ))}
        </View>
        <View style={styles.mobileStatusRow}>
          <ThemedText style={styles.mobileStatusLabel}>目前狀態：</ThemedText>
          <ThemedText
            style={[
              styles.mobileStatusValue,
              {
                color: isWarning
                  ? IOSTheme.colors.warning
                  : playbackEngine === "native"
                  ? IOSTheme.colors.accent
                  : IOSTheme.colors.secondaryLabel,
              },
            ]}
          >
            {statusText}
          </ThemedText>
        </View>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection focusable={false}>
      <View style={styles.settingInfo}>
        <ThemedText style={styles.settingName}>播放引擎（實驗）</ThemedText>
        <ThemedText style={styles.settingDescription}>
          選擇點播（VOD）播放器核心；原生 Media3 引擎暫無音量增強/AGC 與自訂憑證，直播仍使用舊版引擎。切換後立即儲存，需重新進入播放頁生效。
        </ThemedText>
      </View>

      <View style={styles.tvOptionsRow}>
        {ENGINE_OPTIONS.map((option, index) => {
          const prevEngine = index > 0 ? ENGINE_OPTIONS[index - 1].value : undefined;
          const nextEngine =
            index < ENGINE_OPTIONS.length - 1 ? ENGINE_OPTIONS[index + 1].value : undefined;
          const selfHandle = handles[option.value];

          return (
            <EngineOptionButton
              key={option.value}
              option={option}
              selected={playbackEngine === option.value}
              isMobile={false}
              nextFocusUp={nextFocusUp}
              nextFocusDown={nextFocusDown}
              nextFocusLeft={prevEngine ? handles[prevEngine] : selfHandle}
              nextFocusRight={nextEngine ? handles[nextEngine] : selfHandle}
              registerNode={refFor(option.value)}
              onSelect={handleSelect}
              onFocusOption={handleFocusOption}
            />
          );
        })}
      </View>

      <View style={styles.statusRow}>
        <ThemedText style={styles.statusLabel}>目前狀態：</ThemedText>
        <ThemedText
          style={[
            styles.statusValue,
            {
              color: isWarning
                ? "#FBBF24"
                : playbackEngine === "native"
                ? TV_SELECTED_BLUE
                : Colors.dark.textMuted,
            },
          ]}
        >
          {statusText}
        </ThemedText>
      </View>
    </SettingsSection>
  );
};

const styles = StyleSheet.create({
  settingInfo: {
    marginBottom: 14,
  },
  settingName: {
    fontSize: 18,
    fontWeight: "bold",
    marginBottom: 6,
    color: Colors.dark.text,
  },
  settingDescription: {
    fontSize: 14,
    lineHeight: 20,
    color: Colors.dark.textMuted,
  },
  tvOptionsRow: {
    flexDirection: "row",
    gap: 12,
  },
  tvOptionButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: Colors.dark.border,
    backgroundColor: Colors.dark.background,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  tvOptionButtonSelected: {
    borderColor: TV_SELECTED_BLUE,
    backgroundColor: TV_SELECTED_BG,
  },
  tvOptionButtonFocused: {
    borderColor: Colors.dark.focusBorder,
    backgroundColor: Colors.dark.surfaceElevated,
    elevation: 5,
    shadowColor: Colors.dark.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: 8,
  },
  tvOptionButtonSelectedFocused: {
    borderColor: TV_SELECTED_FOCUS_BORDER,
    backgroundColor: TV_SELECTED_BLUE,
    shadowColor: TV_SELECTED_BLUE,
  },
  tvOptionLabel: {
    fontSize: 16,
    fontWeight: "600",
    color: Colors.dark.textMuted,
  },
  tvOptionLabelSelected: {
    color: "#93C5FD",
    fontWeight: "700",
  },
  tvOptionLabelFocused: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#3A3F45",
  },
  statusLabel: {
    fontSize: 14,
    color: Colors.dark.textMuted,
    flexShrink: 0,
  },
  statusValue: {
    fontSize: 14,
    fontWeight: "600",
    flexShrink: 1,
  },
  mobileHeader: {
    paddingVertical: 4,
    marginBottom: 12,
  },
  mobileSettingName: {
    fontSize: 16,
    fontWeight: "600",
    color: IOSTheme.colors.label,
    marginBottom: 4,
  },
  mobileSettingDescription: {
    fontSize: IOSTheme.typography.footnote.fontSize,
    lineHeight: IOSTheme.typography.footnote.lineHeight,
    color: IOSTheme.colors.secondaryLabel,
  },
  mobileSegmentedControl: {
    flexDirection: "row",
    backgroundColor: IOSTheme.colors.secondaryBackground,
    borderRadius: 10,
    padding: 3,
    gap: 4,
  },
  mobileSegmentButton: {
    flex: 1,
    minHeight: 38,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  mobileSegmentButtonSelected: {
    backgroundColor: IOSTheme.colors.accent,
  },
  mobileSegmentButtonPressed: {
    opacity: 0.78,
  },
  mobileSegmentLabel: {
    fontSize: 12,
    fontWeight: "500",
    color: IOSTheme.colors.secondaryLabel,
  },
  mobileSegmentLabelSelected: {
    color: IOSTheme.colors.label,
    fontWeight: "600",
  },
  mobileStatusRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    minHeight: 40,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: IOSTheme.hairlineWidth,
    borderTopColor: IOSTheme.colors.separator,
  },
  mobileStatusLabel: {
    fontSize: IOSTheme.typography.subhead.fontSize,
    color: IOSTheme.colors.secondaryLabel,
    flexShrink: 0,
  },
  mobileStatusValue: {
    fontSize: IOSTheme.typography.subhead.fontSize,
    fontWeight: "600",
    flexShrink: 1,
  },
});
