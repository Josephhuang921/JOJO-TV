import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Switch, StyleSheet, Animated, Pressable, Platform } from "react-native";
import Toast from "react-native-toast-message";
import { ThemedText } from "@/components/ThemedText";
import { SettingsSection } from "./SettingsSection";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  SourceHealthSnapshotItem,
  loadSourceHealthSnapshot,
  resetSourceHealth,
} from "@/services/sourceHealth";
import { useButtonAnimation } from "@/hooks/useAnimation";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";

const MAX_DISPLAY_SOURCES = 10;

const formatCount = (value: number): string => {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const rounded = Math.round(value);
  if (Math.abs(value - rounded) < 0.05) return String(rounded);
  return value.toFixed(1);
};

const formatLatency = (avgMs: number | null): string => {
  if (avgMs === null || !Number.isFinite(avgMs) || avgMs <= 0) return "-";
  return `${(avgMs / 1000).toFixed(1)}s`;
};

interface SourceHealthSectionProps {
  onChanged: () => void;
  onFocus?: () => void;
  onFocusReset?: (offsetY?: number) => void;
  onBlur?: () => void;
  nextFocusUp?: number;
  nextFocusDown?: number;
  resetNextFocusUp?: number;
  resetNextFocusDown?: number;
  onRegisterRef?: (node: any) => void;
  onRegisterResetRef?: (node: any) => void;
}

export const SourceHealthSection: React.FC<SourceHealthSectionProps> = ({
  onChanged,
  onFocus,
  onFocusReset,
  onBlur,
  nextFocusUp,
  nextFocusDown,
  resetNextFocusUp,
  resetNextFocusDown,
  onRegisterRef,
  onRegisterResetRef,
}) => {
  const sourceHealthSortingEnabled = useSettingsStore((s) => s.sourceHealthSortingEnabled);
  const setSourceHealthSortingEnabled = useSettingsStore((s) => s.setSourceHealthSortingEnabled);
  const [isFocused, setIsFocused] = useState(false);
  const [items, setItems] = useState<SourceHealthSnapshotItem[]>([]);
  const [isResetting, setIsResetting] = useState(false);
  const statsHeaderYRef = useRef<number>(0);
  const animationStyle = useButtonAnimation(isFocused, 1.08);
  const isMobile = useResponsiveLayout().deviceType === "mobile";

  const refreshSnapshot = useCallback(async () => {
    const snapshot = await loadSourceHealthSnapshot();
    setItems(snapshot.slice(0, MAX_DISPLAY_SOURCES));
  }, []);

  useEffect(() => {
    let active = true;
    loadSourceHealthSnapshot()
      .then((snapshot) => {
        if (active) {
          setItems(snapshot.slice(0, MAX_DISPLAY_SOURCES));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleToggle = useCallback(() => {
    setSourceHealthSortingEnabled(!sourceHealthSortingEnabled);
    onChanged();
  }, [sourceHealthSortingEnabled, setSourceHealthSortingEnabled, onChanged]);

  const handleReset = useCallback(async () => {
    if (isResetting) return;
    setIsResetting(true);
    try {
      await resetSourceHealth();
      setItems([]);
      Toast.show({
        type: "success",
        text1: "已重置來源健康統計",
        visibilityTime: 2000,
      });
    } finally {
      setIsResetting(false);
    }
  }, [isResetting]);

  const handleSectionFocus = useCallback(() => {
    setIsFocused(true);
    onFocus?.();
  }, [onFocus]);

  const handleSectionBlur = useCallback(() => {
    setIsFocused(false);
    onBlur?.();
  }, [onBlur]);

  const handleResetFocus = useCallback(() => {
    onFocusReset?.(statsHeaderYRef.current);
  }, [onFocusReset]);

  const renderSourceRows = () => {
    if (items.length === 0) {
      return (
        <ThemedText style={isMobile ? styles.mobileEmptyText : styles.emptyText}>
          尚無統計數據（冷啟動期間維持現行來源順序）
        </ThemedText>
      );
    }

    return (
      <View style={styles.listContainer}>
        {items.map((item) => {
          const scoreLabel = item.score === null ? "數據不足" : `${Math.round(item.score)} 分`;
          const scoreColor =
            item.score === null
              ? isMobile
                ? IOSTheme.colors.secondaryLabel
                : Colors.dark.textMuted
              : item.score >= 70
              ? Colors.dark.focusBorder
              : item.score >= 45
              ? "#FBBF24"
              : "#F87171";

          return (
            <View
              key={item.source}
              style={isMobile ? styles.mobileItemRow : styles.itemRow}
            >
              <View style={styles.itemHeader}>
                <ThemedText
                  style={isMobile ? styles.mobileItemName : styles.itemName}
                  numberOfLines={1}
                >
                  {item.sourceName || item.source}
                </ThemedText>
                <ThemedText
                  style={[
                    isMobile ? styles.mobileItemScore : styles.itemScore,
                    { color: scoreColor },
                  ]}
                >
                  {scoreLabel}
                </ThemedText>
              </View>
              <ThemedText
                style={isMobile ? styles.mobileItemMeta : styles.itemMeta}
                numberOfLines={1}
              >
                成功 {formatCount(item.success)} · 失敗 {formatCount(item.failure)} · 延遲{" "}
                {formatLatency(item.avgLatencyMs)} · SSL {formatCount(item.sslFailure)} / 網路{" "}
                {formatCount(item.networkFailure)} / 其他 {formatCount(item.otherFailure)}
              </ThemedText>
            </View>
          );
        })}
      </View>
    );
  };

  if (isMobile) {
    return (
      <SettingsSection focusable={false}>
        <Pressable
          focusable={false}
          onPress={handleToggle}
          style={({ pressed }) => [styles.mobileSettingItem, pressed && { opacity: 0.72 }]}
        >
          <View style={styles.settingInfo}>
            <ThemedText style={styles.mobileSettingName}>來源健康度排序</ThemedText>
            <ThemedText style={styles.mobileSettingDescription}>
              依播放成功率與延遲自動調整同片來源順序；冷啟動無數據維持現行順序，手動選源永遠優先，可去廣告來源層級保留。切換後立即儲存。
            </ThemedText>
          </View>
          <Switch
            value={sourceHealthSortingEnabled}
            onValueChange={handleToggle}
            trackColor={{ false: IOSTheme.colors.tertiaryBackground, true: IOSTheme.colors.accent }}
            thumbColor="#FFFFFF"
          />
        </Pressable>

        <View style={styles.mobileDivider} />

        <View style={styles.mobileStatsHeader}>
          <ThemedText style={styles.mobileStatsTitle}>
            各來源健康統計（最多 10 筆）
          </ThemedText>
          <View style={styles.mobileActionRow}>
            <Pressable
              focusable={false}
              onPress={refreshSnapshot}
              style={({ pressed }) => [styles.mobileTextBtn, pressed && { opacity: 0.6 }]}
            >
              <ThemedText style={styles.mobileRefreshText}>重新整理</ThemedText>
            </Pressable>
            <Pressable
              focusable={false}
              onPress={handleReset}
              disabled={isResetting}
              style={({ pressed }) => [
                styles.mobileTextBtn,
                pressed && { opacity: 0.6 },
                isResetting && { opacity: 0.45 },
              ]}
            >
              <ThemedText style={styles.mobileResetText}>重置統計</ThemedText>
            </Pressable>
          </View>
        </View>

        {renderSourceRows()}
      </SettingsSection>
    );
  }

  return (
    <SettingsSection focusable={false}>
      <Pressable
        ref={onRegisterRef}
        focusable={true}
        nextFocusUp={nextFocusUp}
        nextFocusDown={nextFocusDown}
        android_ripple={Platform.isTV ? { color: "transparent" } : undefined}
        onFocus={handleSectionFocus}
        onBlur={handleSectionBlur}
        onPress={handleToggle}
        style={({ focused }) => [
          styles.tvToggleRow,
          (focused || isFocused) && styles.tvToggleRowFocused,
        ]}
      >
        <View style={styles.settingInfo}>
          <ThemedText style={styles.settingName}>來源健康度排序</ThemedText>
          <ThemedText style={styles.settingDescription}>
            依播放成功率與延遲自動調整同片來源順序；冷啟動無數據維持現行順序，手動選源永遠優先，可去廣告來源層級保留，統計可隨時重置。切換後立即儲存。
          </ThemedText>
        </View>
        <Animated.View style={[styles.switchWrapper, animationStyle]}>
          <Switch
            value={sourceHealthSortingEnabled}
            onValueChange={() => {}}
            trackColor={{ false: "#555B61", true: Colors.dark.primary }}
            thumbColor={sourceHealthSortingEnabled ? "#ffffff" : "#d4d4d8"}
            pointerEvents="none"
            focusable={false}
          />
        </Animated.View>
      </Pressable>

      <View style={styles.tvDivider} />

      <View
        style={styles.statsHeader}
        onLayout={(e) => {
          statsHeaderYRef.current = e.nativeEvent.layout.y;
        }}
      >
        <ThemedText style={styles.statsTitle}>
          各來源健康統計（依分數排序，最多 10 筆）
        </ThemedText>
        <Pressable
          ref={onRegisterResetRef}
          focusable={true}
          nextFocusUp={resetNextFocusUp}
          nextFocusDown={resetNextFocusDown}
          disabled={isResetting}
          android_ripple={Platform.isTV ? { color: "transparent" } : undefined}
          onFocus={handleResetFocus}
          onPress={handleReset}
          style={({ focused }) => [
            styles.tvResetButton,
            focused && styles.tvResetButtonFocused,
            isResetting && { opacity: 0.5 },
          ]}
        >
          {({ focused }) => (
            <ThemedText
              style={[
                styles.tvResetButtonText,
                focused && styles.tvResetButtonTextFocused,
              ]}
            >
              重置統計
            </ThemedText>
          )}
        </Pressable>
      </View>

      {renderSourceRows()}
    </SettingsSection>
  );
};

const styles = StyleSheet.create({
  tvToggleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: "transparent",
    gap: 16,
  },
  tvToggleRowFocused: {
    borderColor: Colors.dark.focusBorder,
    backgroundColor: Colors.dark.surfaceElevated,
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
  tvDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#3A3F45",
    marginVertical: 12,
  },
  statsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 10,
    gap: 12,
  },
  statsTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: Colors.dark.textMuted,
    flex: 1,
  },
  tvResetButton: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: Colors.dark.border,
    backgroundColor: Colors.dark.background,
  },
  tvResetButtonFocused: {
    borderColor: "#F87171",
    backgroundColor: "rgba(248, 113, 113, 0.22)",
  },
  tvResetButtonText: {
    fontSize: 14,
    fontWeight: "600",
    color: Colors.dark.text,
  },
  tvResetButtonTextFocused: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  listContainer: {
    gap: 8,
  },
  itemRow: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: "rgba(255, 255, 255, 0.04)",
    gap: 2,
  },
  itemHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 10,
  },
  itemName: {
    fontSize: 15,
    fontWeight: "600",
    color: Colors.dark.text,
    flex: 1,
  },
  itemScore: {
    fontSize: 14,
    fontWeight: "700",
  },
  itemMeta: {
    fontSize: 13,
    color: Colors.dark.textMuted,
  },
  emptyText: {
    fontSize: 14,
    color: Colors.dark.textMuted,
    paddingVertical: 4,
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
  mobileDivider: {
    height: IOSTheme.hairlineWidth,
    backgroundColor: IOSTheme.colors.separator,
    marginVertical: 10,
  },
  mobileStatsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
    gap: 8,
  },
  mobileStatsTitle: {
    fontSize: 13,
    fontWeight: "600",
    color: IOSTheme.colors.secondaryLabel,
    flex: 1,
  },
  mobileActionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  mobileTextBtn: {
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  mobileRefreshText: {
    fontSize: 13,
    fontWeight: "500",
    color: IOSTheme.colors.accent,
  },
  mobileResetText: {
    fontSize: 13,
    fontWeight: "600",
    color: "#F87171",
  },
  mobileItemRow: {
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: IOSTheme.colors.secondaryBackground,
    gap: 2,
  },
  mobileItemName: {
    fontSize: 14,
    fontWeight: "600",
    color: IOSTheme.colors.label,
    flex: 1,
  },
  mobileItemScore: {
    fontSize: 13,
    fontWeight: "700",
  },
  mobileItemMeta: {
    fontSize: 12,
    color: IOSTheme.colors.secondaryLabel,
  },
  mobileEmptyText: {
    fontSize: 13,
    color: IOSTheme.colors.secondaryLabel,
    paddingVertical: 4,
  },
});
