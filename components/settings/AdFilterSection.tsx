import React, { useCallback, useState } from "react";
import { View, Switch, StyleSheet, Animated } from "react-native";
import { ThemedText } from "@/components/ThemedText";
import { SettingsSection } from "./SettingsSection";
import { useSettingsStore } from "@/stores/settingsStore";
import { useButtonAnimation } from "@/hooks/useAnimation";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";

interface AdFilterSectionProps {
  onChanged: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
  hasTVPreferredFocus?: boolean;
  nextFocusUp?: number;
  onRegisterRef?: (node: any) => void;
}

export const AdFilterSection: React.FC<AdFilterSectionProps> = ({
  onChanged,
  onFocus,
  onBlur,
  hasTVPreferredFocus,
  nextFocusUp,
  onRegisterRef,
}) => {
  const {
    adFilterEnabled,
    setAdFilterEnabled,
    movieHeavenStripEnabled,
    setMovieHeavenStripEnabled,
  } = useSettingsStore();
  const [isFocused, setIsFocused] = useState(false);
  const [isStripFocused, setIsStripFocused] = useState(false);
  const animationStyle = useButtonAnimation(isFocused, 1.08);
  const stripAnimationStyle = useButtonAnimation(isStripFocused, 1.08);
  const isMobile = useResponsiveLayout().deviceType === "mobile";

  const handleToggle = useCallback(() => {
    setAdFilterEnabled(!adFilterEnabled);
    onChanged();
  }, [adFilterEnabled, setAdFilterEnabled, onChanged]);

  const handleToggleStrip = useCallback(() => {
    setMovieHeavenStripEnabled(!movieHeavenStripEnabled);
    onChanged();
  }, [movieHeavenStripEnabled, setMovieHeavenStripEnabled, onChanged]);

  const handleSectionFocus = useCallback(() => {
    setIsFocused(true);
    onFocus?.();
  }, [onFocus]);

  const handleSectionBlur = useCallback(() => {
    setIsFocused(false);
    onBlur?.();
  }, [onBlur]);

  const handleStripFocus = useCallback(() => {
    setIsStripFocused(true);
    onFocus?.();
  }, [onFocus]);

  const handleStripBlur = useCallback(() => {
    setIsStripFocused(false);
    onBlur?.();
  }, [onBlur]);

  if (isMobile) {
    return (
      <>
        <SettingsSection
          focusable
          onFocus={handleSectionFocus}
          onBlur={handleSectionBlur}
          onPress={handleToggle}
        >
          <View style={styles.mobileSettingItem}>
            <View style={styles.settingInfo}>
              <ThemedText style={styles.mobileSettingName}>播放前廣告過濾</ThemedText>
              <ThemedText style={styles.mobileSettingDescription}>
                自動偵測並移除點播清單中的插播廣告片段；若解析失敗或為直播串流，將自動改回原始網址播放。切換後立即儲存。
              </ThemedText>
            </View>
            <Switch
              value={adFilterEnabled}
              onValueChange={handleToggle}
              trackColor={{ false: IOSTheme.colors.tertiaryBackground, true: IOSTheme.colors.accent }}
              thumbColor="#FFFFFF"
            />
          </View>
          <View style={styles.mobileStatusRow}>
            <ThemedText style={styles.mobileStatusLabel}>目前狀態</ThemedText>
            <ThemedText
              style={[
                styles.mobileStatusValue,
                {
                  color: adFilterEnabled
                    ? IOSTheme.colors.accent
                    : IOSTheme.colors.secondaryLabel,
                },
              ]}
            >
              {adFilterEnabled ? "已開啟" : "已關閉（預設）"}
            </ThemedText>
          </View>
        </SettingsSection>
        <View style={styles.mobileSecondCard}>
          <SettingsSection
            focusable
            onFocus={handleStripFocus}
            onBlur={handleStripBlur}
            onPress={handleToggleStrip}
          >
            <View style={styles.mobileSettingItem}>
              <View style={styles.settingInfo}>
                <ThemedText style={styles.mobileSettingName}>電影天堂實驗模式（預設關）</ThemedText>
                <ThemedText style={styles.mobileSettingDescription}>
                  僅電影天堂來源、移除分段標記嘗試跳廣告、可能造成卡頓/跳段、需同時開啟廣告過濾。切換後立即儲存。
                </ThemedText>
              </View>
              <Switch
                value={movieHeavenStripEnabled}
                onValueChange={handleToggleStrip}
                trackColor={{ false: IOSTheme.colors.tertiaryBackground, true: IOSTheme.colors.accent }}
                thumbColor="#FFFFFF"
              />
            </View>
          </SettingsSection>
        </View>
      </>
    );
  }

  return (
    <>
      <SettingsSection
        focusable
        hasTVPreferredFocus={hasTVPreferredFocus}
        nextFocusUp={nextFocusUp}
        onRegisterRef={onRegisterRef}
        onFocus={handleSectionFocus}
        onBlur={handleSectionBlur}
        onPress={handleToggle}
      >
        <View style={styles.settingItem}>
          <View style={styles.settingInfo}>
            <ThemedText style={styles.settingName}>播放前廣告過濾</ThemedText>
            <ThemedText style={styles.settingDescription}>
              自動偵測並移除點播清單中的插播廣告片段；若解析失敗或為直播串流，將自動改回原始網址播放。切換後立即儲存。
            </ThemedText>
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
          <ThemedText style={styles.statusLabel}>目前狀態：</ThemedText>
          <ThemedText
            style={[
              styles.statusValue,
              { color: adFilterEnabled ? Colors.dark.focusBorder : Colors.dark.textMuted },
            ]}
          >
            {adFilterEnabled
              ? "已開啟（手動啟用）"
              : "已關閉（預設，確認播放正常後可手動開啟）"}
          </ThemedText>
        </View>
      </SettingsSection>

      <SettingsSection
        focusable
        onFocus={handleStripFocus}
        onBlur={handleStripBlur}
        onPress={handleToggleStrip}
      >
        <View style={styles.settingItem}>
          <View style={styles.settingInfo}>
            <ThemedText style={styles.settingName}>電影天堂實驗模式（預設關）</ThemedText>
            <ThemedText style={styles.settingDescription}>
              僅電影天堂來源、移除分段標記嘗試跳廣告、可能造成卡頓/跳段、需同時開啟廣告過濾。切換後立即儲存。
            </ThemedText>
          </View>
          <Animated.View style={[styles.switchWrapper, stripAnimationStyle]}>
            <Switch
              value={movieHeavenStripEnabled}
              onValueChange={() => {}}
              trackColor={{ false: "#555B61", true: Colors.dark.primary }}
              thumbColor={movieHeavenStripEnabled ? "#ffffff" : "#d4d4d8"}
              pointerEvents="none"
              focusable={false}
            />
          </Animated.View>
        </View>
      </SettingsSection>
    </>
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
    marginBottom: 4,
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
    borderTopWidth: IOSTheme.hairlineWidth,
    borderTopColor: IOSTheme.colors.separator,
  },
  mobileStatusLabel: {
    fontSize: IOSTheme.typography.subhead.fontSize,
    color: IOSTheme.colors.secondaryLabel,
  },
  mobileStatusValue: {
    fontSize: IOSTheme.typography.subhead.fontSize,
    fontWeight: "600",
  },
  mobileSecondCard: {
    marginTop: 12,
  },
});
