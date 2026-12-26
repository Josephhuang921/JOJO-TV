import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Pressable, StyleSheet, Platform } from "react-native";
import { ThemedText } from "@/components/ThemedText";
import { SettingsSection } from "./SettingsSection";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  AudioVolumeMode,
  applyAudioVolumeMode,
  ensureAudioVolumePermission,
  formatAudioVolumeStatus,
  releaseAudioVolumeIfIdle,
} from "@/services/audioVolume";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { useNodeHandles } from "@/hooks/useNodeHandles";

interface AudioVolumeOption {
  value: AudioVolumeMode;
  label: string;
}

const AUDIO_VOLUME_OPTIONS: AudioVolumeOption[] = [
  {
    value: "off",
    label: "關",
  },
  {
    value: "standard",
    label: "標準（約 +16dB）",
  },
  {
    value: "balanced",
    label: "夜間／平衡",
  },
  {
    value: "strong",
    label: "強（約 +20dB）",
  },
];

const TV_SELECTED_BLUE = "#0A84FF";
const TV_SELECTED_BG = "rgba(10, 132, 255, 0.24)";
const TV_SELECTED_FOCUS_BORDER = "#93C5FD";

interface OptionButtonProps {
  option: AudioVolumeOption;
  selected: boolean;
  isMobile: boolean;
  nextFocusUp?: number;
  nextFocusDown?: number;
  nextFocusLeft?: number;
  nextFocusRight?: number;
  registerNode?: (node: any) => void;
  onSelect: (mode: AudioVolumeMode) => void;
  onFocusOption: () => void;
}

const AudioVolumeOptionButton: React.FC<OptionButtonProps> = ({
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

interface AudioVolumeSectionProps {
  onChanged: () => void;
  onFocus?: () => void;
  nextFocusUp?: number;
  nextFocusDown?: number;
  onEntryHandleChange?: (handle: number | undefined) => void;
}

export const AudioVolumeSection: React.FC<AudioVolumeSectionProps> = ({
  onChanged,
  onFocus,
  nextFocusUp,
  nextFocusDown,
  onEntryHandleChange,
}) => {
  const audioVolumeMode = useSettingsStore((s) => s.audioVolumeMode);
  const audioVolumeEffectStatus = useSettingsStore((s) => s.audioVolumeEffectStatus);
  const setAudioVolumeMode = useSettingsStore((s) => s.setAudioVolumeMode);
  const setAudioVolumeEffectStatus = useSettingsStore((s) => s.setAudioVolumeEffectStatus);
  const isMobile = useResponsiveLayout().deviceType === "mobile";
  const { handles, refFor } = useNodeHandles<AudioVolumeMode>();

  const isMountedRef = useRef(true);
  const lastAppliedBySelectRef = useRef<AudioVolumeMode | null>(null);
  const lastReportedEntryHandleRef = useRef<number | undefined>(undefined);

  const entryHandle = handles.off;
  useEffect(() => {
    if (!onEntryHandleChange) return;
    if (lastReportedEntryHandleRef.current === entryHandle) return;
    lastReportedEntryHandleRef.current = entryHandle;
    onEntryHandleChange(entryHandle);
  }, [entryHandle, onEntryHandleChange]);

  // 設定頁開啟與檔位外部變更時主動套用一次取得實際原生 effect 狀態
  useEffect(() => {
    if (lastAppliedBySelectRef.current === audioVolumeMode) {
      lastAppliedBySelectRef.current = null;
      return;
    }
    let cancelled = false;
    applyAudioVolumeMode(audioVolumeMode)
      .then((result) => {
        if (!cancelled && result !== "stale") {
          setAudioVolumeEffectStatus(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAudioVolumeEffectStatus("error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [audioVolumeMode, setAudioVolumeEffectStatus]);

  // 離開設定頁時僅在無播放元件（如從直播推入設定）掛載下釋放 session 0 音效，避免殘留影響其他 App
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      releaseAudioVolumeIfIdle().catch(() => {});
    };
  }, []);

  const handleSelect = useCallback(
    async (mode: AudioVolumeMode) => {
      // standard/strong 即使已選中同一檔也先確認/補請求權限並重套用
      if (mode !== "off") {
        await ensureAudioVolumePermission();
        if (!isMountedRef.current) return;
      }

      const isSameMode = mode === audioVolumeMode;
      if (isSameMode && mode === "off") {
        return;
      }

      if (!isSameMode) {
        lastAppliedBySelectRef.current = mode;
        setAudioVolumeMode(mode);
        onChanged();
      }

      try {
        const result = await applyAudioVolumeMode(mode);
        if (isMountedRef.current && result !== "stale") {
          setAudioVolumeEffectStatus(result);
        }
      } catch {
        if (isMountedRef.current) {
          setAudioVolumeEffectStatus("error");
        }
      }
    },
    [audioVolumeMode, setAudioVolumeMode, setAudioVolumeEffectStatus, onChanged]
  );

  const handleFocusOption = useCallback(() => {
    onFocus?.();
  }, [onFocus]);

  const statusInfo = formatAudioVolumeStatus(audioVolumeMode, audioVolumeEffectStatus);

  if (isMobile) {
    return (
      <SettingsSection focusable={false}>
        <View style={styles.mobileHeader}>
          <ThemedText style={styles.mobileSettingName}>音量增強</ThemedText>
          <ThemedText style={styles.mobileSettingDescription}>
            動態響度壓制：廣告突入自動壓低、回正片緩慢恢復（需錄音權限，僅量測播放響度不錄音不上傳；未授權或舊裝置維持靜態壓縮）。切換後立即儲存。
          </ThemedText>
        </View>
        <View style={styles.mobileSegmentedControl}>
          {AUDIO_VOLUME_OPTIONS.map((option) => (
            <AudioVolumeOptionButton
              key={option.value}
              option={option}
              selected={audioVolumeMode === option.value}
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
                color: statusInfo.isError
                  ? "#F87171"
                  : audioVolumeMode === "off"
                  ? IOSTheme.colors.secondaryLabel
                  : IOSTheme.colors.accent,
              },
            ]}
          >
            {statusInfo.text}
          </ThemedText>
        </View>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection focusable={false}>
      <View style={styles.settingInfo}>
        <ThemedText style={styles.settingName}>音量增強</ThemedText>
        <ThemedText style={styles.settingDescription}>
          動態響度壓制：廣告突入自動壓低、回正片緩慢恢復（需錄音權限，僅量測播放響度不錄音不上傳；未授權或舊裝置維持靜態壓縮）。切換後立即儲存。
        </ThemedText>
      </View>

      <View style={styles.tvOptionsRow}>
        {AUDIO_VOLUME_OPTIONS.map((option, index) => {
          const prevMode = index > 0 ? AUDIO_VOLUME_OPTIONS[index - 1].value : undefined;
          const nextMode =
            index < AUDIO_VOLUME_OPTIONS.length - 1
              ? AUDIO_VOLUME_OPTIONS[index + 1].value
              : undefined;
          const selfHandle = handles[option.value];

          return (
            <AudioVolumeOptionButton
              key={option.value}
              option={option}
              selected={audioVolumeMode === option.value}
              isMobile={false}
              nextFocusUp={nextFocusUp}
              nextFocusDown={nextFocusDown}
              nextFocusLeft={prevMode ? handles[prevMode] : selfHandle}
              nextFocusRight={nextMode ? handles[nextMode] : selfHandle}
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
              color: statusInfo.isError
                ? "#F87171"
                : audioVolumeMode === "off"
                ? Colors.dark.textMuted
                : TV_SELECTED_BLUE,
            },
          ]}
        >
          {statusInfo.text}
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
