import React, { useCallback, useState } from "react";
import { View, Switch, StyleSheet, Animated } from "react-native";
import { ThemedText } from "@/components/ThemedText";
import { SettingsSection } from "./SettingsSection";
import { useSettingsStore } from "@/stores/settingsStore";
import { useButtonAnimation } from "@/hooks/useAnimation";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import {
  adFilterService,
  formatAdFilterLastSummary,
} from "@/services/adFilterService";

interface AdFilterSectionProps {
  onChanged: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  hasTVPreferredFocus?: boolean;
  nextFocusUp?: number;
  nextFocusDown?: number;
  onRegisterRef?: (node: any) => void;
}

const SUPPORTED_SOURCE_CHIPS = ["量子", "非凡", "iKun", "重複/廣告特徵"] as const;

export const AdFilterSection: React.FC<AdFilterSectionProps> = ({
  onChanged,
  onFocus,
  onBlur,
  hasTVPreferredFocus,
  nextFocusUp,
  nextFocusDown,
  onRegisterRef,
}) => {
  const adFilterEnabled = useSettingsStore((s) => s.adFilterEnabled);
  const setAdFilterEnabled = useSettingsStore((s) => s.setAdFilterEnabled);
  const [isFocused, setIsFocused] = useState(false);
  const animationStyle = useButtonAnimation(isFocused, 1.08);
  const isMobile = useResponsiveLayout().deviceType === "mobile";

  const lastSummary =
    typeof adFilterService?.getLastSummary === "function"
      ? adFilterService.getLastSummary()
      : null;
  const lastSummaryText = formatAdFilterLastSummary(lastSummary);
  const isLastSummaryWarning = Boolean(
    lastSummary?.playbackFallback ||
      lastSummary?.reason === "timeout" ||
      lastSummary?.reason === "http_404" ||
      lastSummary?.reason === "self_check_failed" ||
      lastSummary?.reason === "validation_failed"
  );

  const handleToggle = useCallback(() => {
    setAdFilterEnabled(!adFilterEnabled);
    onChanged();
  }, [adFilterEnabled, setAdFilterEnabled, onChanged]);

  const handleSectionFocus = useCallback(() => {
    setIsFocused(true);
    onFocus?.();
  }, [onFocus]);

  const handleSectionBlur = useCallback(() => {
    setIsFocused(false);
    onBlur?.();
  }, [onBlur]);

  if (isMobile) {
    return (
      <SettingsSection
        focusable
        onFocus={handleSectionFocus}
        onBlur={handleSectionBlur}
        onPress={handleToggle}
      >
        <View style={styles.mobileSettingItem}>
          <View style={styles.settingInfo}>
            <View style={styles.titleRow}>
              <ThemedText style={styles.mobileSettingName}>播放前廣告過濾</ThemedText>
              <View
                style={[
                  styles.statusPill,
                  adFilterEnabled ? styles.mobileStatusPillOn : styles.mobileStatusPillOff,
                ]}
              >
                <ThemedText
                  style={[
                    styles.statusPillText,
                    {
                      color: adFilterEnabled
                        ? IOSTheme.colors.accent
                        : IOSTheme.colors.secondaryLabel,
                    },
                  ]}
                >
                  {adFilterEnabled ? "已開啟" : "預設關"}
                </ThemedText>
              </View>
            </View>
            <ThemedText style={styles.mobileSettingDescription}>
              自動偵測並移除點播清單中的插播廣告片段（含重複段、廣告路徑與忽略簽名參數比對）；若解析失敗或為直播串流，自動退回原網址。切換後立即儲存。
            </ThemedText>
            <View style={styles.chipRow}>
              {SUPPORTED_SOURCE_CHIPS.map((label) => (
                <View key={label} style={styles.mobileChip}>
                  <ThemedText style={styles.mobileChipText}>{label}</ThemedText>
                </View>
              ))}
            </View>
          </View>
          <Switch
            value={adFilterEnabled}
            onValueChange={handleToggle}
            trackColor={{ false: IOSTheme.colors.tertiaryBackground, true: IOSTheme.colors.accent }}
            thumbColor="#FFFFFF"
          />
        </View>
        <View style={styles.mobileStatusRow}>
          <ThemedText style={styles.mobileStatusLabel}>最近結果</ThemedText>
          <ThemedText
            style={[
              styles.mobileStatusValue,
              {
                color: isLastSummaryWarning
                  ? IOSTheme.colors.warning
                  : lastSummary?.filtered && lastSummary.removedBlocks > 0
                  ? IOSTheme.colors.accent
                  : IOSTheme.colors.secondaryLabel,
              },
            ]}
            numberOfLines={2}
          >
            {lastSummaryText}
          </ThemedText>
        </View>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection
      focusable
      hasTVPreferredFocus={hasTVPreferredFocus}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      onRegisterRef={onRegisterRef}
      onFocus={handleSectionFocus}
      onBlur={handleSectionBlur}
      onPress={handleToggle}
    >
      <View style={styles.settingItem}>
        <View style={styles.settingInfo}>
          <View style={styles.titleRow}>
            <ThemedText style={styles.settingName}>播放前廣告過濾</ThemedText>
            <View
              style={[
                styles.statusPill,
                adFilterEnabled ? styles.tvStatusPillOn : styles.tvStatusPillOff,
              ]}
            >
              <ThemedText
                style={[
                  styles.statusPillText,
                  { color: adFilterEnabled ? Colors.dark.focusBorder : Colors.dark.textMuted },
                ]}
              >
                {adFilterEnabled ? "已開啟" : "已關閉（預設）"}
              </ThemedText>
            </View>
          </View>
          <ThemedText style={styles.settingDescription}>
            自動偵測並移除點播清單中的插播廣告片段（含重複段、廣告路徑與忽略簽名參數比對）；內建 15% 安全閥保護正片，失敗或直播自動退回原網址。切換後立即儲存。
          </ThemedText>
          <View style={styles.chipRow}>
            {SUPPORTED_SOURCE_CHIPS.map((label) => (
              <View key={label} style={styles.tvChip}>
                <ThemedText style={styles.tvChipText}>{label}</ThemedText>
              </View>
            ))}
          </View>
        </View>
        <Animated.View style={[styles.switchWrapper, animationStyle]}>
          <Switch
            value={adFilterEnabled}
            onValueChange={() => {}}
            trackColor={{ false: "#555B61", true: Colors.dark.primary }}
            thumbColor={adFilterEnabled ? "#ffffff" : "#d4d4d8"}
            pointerEvents="none"
            focusable={false}
          />
        </Animated.View>
      </View>
      <View style={styles.statusRow}>
        <ThemedText style={styles.statusLabel}>最近結果：</ThemedText>
        <ThemedText
          style={[
            styles.statusValue,
            {
              color: isLastSummaryWarning
                ? "#FBBF24"
                : lastSummary?.filtered && lastSummary.removedBlocks > 0
                ? Colors.dark.focusBorder
                : Colors.dark.textMuted,
            },
          ]}
          numberOfLines={1}
        >
          {lastSummaryText}
        </ThemedText>
      </View>
    </SettingsSection>
  );
};

const styles = StyleSheet.create({
  settingItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 8,
    gap: 16,
  },
  settingInfo: {
    flex: 1,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 6,
    flexWrap: "wrap",
  },
  settingName: {
    fontSize: 18,
    fontWeight: "bold",
    color: Colors.dark.text,
  },
  settingDescription: {
    fontSize: 14,
    lineHeight: 20,
    color: Colors.dark.textMuted,
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 8,
  },
  tvChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: "rgba(52, 211, 153, 0.12)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(52, 211, 153, 0.35)",
  },
  tvChipText: {
    fontSize: 12,
    lineHeight: 16,
    color: Colors.dark.focusBorder,
    fontWeight: "500",
  },
  mobileChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: IOSTheme.colors.accentMuted,
  },
  mobileChipText: {
    fontSize: 11,
    lineHeight: 15,
    color: IOSTheme.colors.accent,
    fontWeight: "600",
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  tvStatusPillOn: {
    backgroundColor: "rgba(0, 187, 94, 0.2)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: Colors.dark.focusBorder,
  },
  tvStatusPillOff: {
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "#3A3F45",
  },
  mobileStatusPillOn: {
    backgroundColor: IOSTheme.colors.accentMuted,
  },
  mobileStatusPillOff: {
    backgroundColor: IOSTheme.colors.tertiaryBackground,
  },
  statusPillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "600",
  },
  switchWrapper: {
    justifyContent: "center",
    alignItems: "center",
  },
  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#3A3F45",
  },
  statusLabel: {
    fontSize: 14,
    color: Colors.dark.textMuted,
  },
  statusValue: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
  },
  mobileSettingItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    minHeight: IOSTheme.spacing.settingsRowMinHeight,
    paddingVertical: 4,
    gap: 14,
  },
  mobileSettingName: {
    fontSize: 16,
    fontWeight: "600",
    color: IOSTheme.colors.label,
  },
  mobileSettingDescription: {
    fontSize: IOSTheme.typography.footnote.fontSize,
    lineHeight: IOSTheme.typography.footnote.lineHeight,
    color: IOSTheme.colors.secondaryLabel,
  },
  mobileStatusRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 40,
    marginTop: 10,
    paddingTop: 10,
    gap: 12,
    borderTopWidth: IOSTheme.hairlineWidth,
    borderTopColor: IOSTheme.colors.separator,
  },
  mobileStatusLabel: {
    fontSize: IOSTheme.typography.subhead.fontSize,
    color: IOSTheme.colors.secondaryLabel,
  },
  mobileStatusValue: {
    flex: 1,
    textAlign: "right",
    fontSize: IOSTheme.typography.footnote.fontSize,
    lineHeight: IOSTheme.typography.footnote.lineHeight,
    fontWeight: "600",
  },
});
