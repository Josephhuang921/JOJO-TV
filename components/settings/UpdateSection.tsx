import React from "react";
import { View, StyleSheet, Platform, ActivityIndicator, TouchableOpacity, Text } from "react-native";
import { ChevronRight } from "lucide-react-native";
import { ThemedText } from "../ThemedText";
import { StyledButton } from "../StyledButton";
import { useUpdateStore } from "@/stores/updateStore";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { IOSTheme } from "@/constants/IOSTheme";
// import { UPDATE_CONFIG } from "@/constants/UpdateConfig";

interface UpdateSectionProps {
  onFocus?: () => void;
  nextFocusUp?: number;
  nextFocusDown?: number;
  onRegisterRef?: (node: any) => void;
}

export function UpdateSection({
  onFocus,
  nextFocusUp,
  nextFocusDown,
  onRegisterRef,
}: UpdateSectionProps = {}) {
  const { 
    currentVersion, 
    remoteVersion, 
    updateAvailable, 
    downloading, 
    downloadProgress, 
    checkForUpdate,
    isLatestVersion,
    error
  } = useUpdateStore();

  const [checking, setChecking] = React.useState(false);
  const isMobile = useResponsiveLayout().deviceType === "mobile";

  const handleCheckUpdate = async () => {
    setChecking(true);
    try {
      await checkForUpdate(false);
    } finally {
      setChecking(false);
    }
  };

  if (isMobile) {
    return (
      <View style={styles.mobileCard}>
        <View style={styles.mobileRow}>
          <Text style={styles.mobileLabel}>改版資訊</Text>
          <Text style={styles.mobileValueAccent} numberOfLines={1}>
            JOJO TV 改版 v28（基於 1.3.14）
          </Text>
        </View>
        <View style={styles.mobileSeparator} />

        <View style={styles.mobileRow}>
          <Text style={styles.mobileLabel}>目前版本</Text>
          <Text style={styles.mobileValueMuted}>v{currentVersion}</Text>
        </View>

        {updateAvailable && (
          <>
            <View style={styles.mobileSeparator} />
            <View style={styles.mobileRow}>
              <Text style={styles.mobileLabel}>最新版本</Text>
              <Text style={styles.mobileValueAccent}>v{remoteVersion}</Text>
            </View>
          </>
        )}

        {isLatestVersion && remoteVersion && (
          <>
            <View style={styles.mobileSeparator} />
            <View style={styles.mobileRow}>
              <Text style={styles.mobileLabel}>狀態</Text>
              <Text style={styles.mobileValueAccent}>已是最新版本</Text>
            </View>
          </>
        )}

        {error && (
          <>
            <View style={styles.mobileSeparator} />
            <View style={styles.mobileRow}>
              <Text style={styles.mobileLabel}>檢查結果</Text>
              <Text style={styles.mobileErrorText} numberOfLines={2}>
                {error}
              </Text>
            </View>
          </>
        )}

        {downloading && (
          <>
            <View style={styles.mobileSeparator} />
            <View style={styles.mobileRow}>
              <Text style={styles.mobileLabel}>下載進度</Text>
              <Text style={styles.mobileValueMuted}>{downloadProgress}%</Text>
            </View>
          </>
        )}

        <View style={styles.mobileSeparator} />
        <TouchableOpacity
          onPress={handleCheckUpdate}
          disabled={checking || downloading}
          style={styles.mobileRow}
          activeOpacity={0.65}
          accessibilityRole="button"
        >
          <Text style={styles.mobileActionText}>
            {checking ? "檢查中..." : "檢查更新"}
          </Text>
          {checking ? (
            <ActivityIndicator color={IOSTheme.colors.accent} size="small" />
          ) : (
            <ChevronRight size={20} color={IOSTheme.colors.tertiaryLabel} />
          )}
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.sectionContainer}>
      <ThemedText style={styles.sectionTitle}>應用程式更新</ThemedText>

      <View style={styles.row}>
        <ThemedText style={styles.label}>改版資訊</ThemedText>
        <ThemedText style={[styles.value, styles.latestVersion]}>
          JOJO TV 改版 v28（基於 1.3.14）
        </ThemedText>
      </View>

      <View style={styles.row}>
        <ThemedText style={styles.label}>目前版本</ThemedText>
        <ThemedText style={styles.value}>v{currentVersion}</ThemedText>
      </View>

      {updateAvailable && (
        <View style={styles.row}>
          <ThemedText style={styles.label}>最新版本</ThemedText>
          <ThemedText style={[styles.value, styles.newVersion]}>v{remoteVersion}</ThemedText>
        </View>
      )}

      {isLatestVersion && remoteVersion && (
        <View style={styles.row}>
          <ThemedText style={styles.label}>狀態</ThemedText>
          <ThemedText style={[styles.value, styles.latestVersion]}>已是最新版本</ThemedText>
        </View>
      )}

      {error && (
        <View style={styles.row}>
          <ThemedText style={styles.label}>檢查結果</ThemedText>
          <ThemedText style={[styles.value, styles.errorText]}>{error}</ThemedText>
        </View>
      )}

      {downloading && (
        <View style={styles.row}>
          <ThemedText style={styles.label}>下載進度</ThemedText>
          <ThemedText style={styles.value}>{downloadProgress}%</ThemedText>
        </View>
      )}

      <View style={styles.buttonContainer}>
        <StyledButton
          ref={onRegisterRef}
          onFocus={onFocus}
          nextFocusUp={nextFocusUp}
          nextFocusDown={nextFocusDown}
          onPress={handleCheckUpdate}
          disabled={checking || downloading}
          style={styles.button}
        >
          {checking ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <ThemedText style={styles.buttonText}>檢查更新</ThemedText>
          )}
        </StyledButton>
      </View>

      <ThemedText style={styles.hint}>
        自動更新已關閉（避免官方更新覆蓋改版）
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionContainer: {
    marginBottom: 24,
    padding: 16,
    backgroundColor: Platform.select({
      ios: "rgba(255, 255, 255, 0.05)",
      android: "rgba(255, 255, 255, 0.05)",
      default: "transparent",
    }),
    borderRadius: 8,
  },
  sectionTitle: {
    fontSize: Platform.isTV ? 24 : 20,
    fontWeight: "bold",
    marginBottom: 16,
    paddingTop: 8,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  label: {
    fontSize: Platform.isTV ? 18 : 16,
    color: "#999",
  },
  value: {
    fontSize: Platform.isTV ? 18 : 16,
  },
  newVersion: {
    color: "#00bb5e",
    fontWeight: "bold",
  },
  latestVersion: {
    color: "#00bb5e",
    fontWeight: "500",
  },
  errorText: {
    color: "#ff6b6b",
    fontWeight: "500",
  },
  buttonContainer: {
    flexDirection: "row",
    gap: 12,
    marginTop: 16,
    justifyContent: "center", // 居中对齐
    alignItems: "center",
  },
  button: {
    width: "90%",
    ...(Platform.isTV && {
      // TV平台焦点样式
      borderWidth: 2,
      borderColor: "transparent",
    }),
  },
  buttonText: {
    color: "#ffffff",
    fontSize: Platform.isTV ? 16 : 14,
    fontWeight: "500",
  },
  hint: {
    fontSize: Platform.isTV ? 14 : 12,
    color: "#666",
    marginTop: 12,
    textAlign: "center",
  },
  mobileCard: {
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderRadius: IOSTheme.radii.group,
    overflow: "hidden",
  },
  mobileRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: IOSTheme.spacing.settingsRowMinHeight,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  mobileSeparator: {
    height: IOSTheme.hairlineWidth,
    backgroundColor: IOSTheme.colors.separator,
    marginLeft: 16,
  },
  mobileLabel: {
    fontSize: 16,
    color: IOSTheme.colors.label,
    flexShrink: 0,
  },
  mobileValueMuted: {
    fontSize: 15,
    color: IOSTheme.colors.secondaryLabel,
    flexShrink: 1,
    textAlign: "right",
  },
  mobileValueAccent: {
    fontSize: 14,
    fontWeight: "500",
    color: IOSTheme.colors.accent,
    flexShrink: 1,
    textAlign: "right",
  },
  mobileErrorText: {
    fontSize: 14,
    color: IOSTheme.colors.destructive,
    flexShrink: 1,
    textAlign: "right",
  },
  mobileActionText: {
    fontSize: 16,
    fontWeight: "500",
    color: IOSTheme.colors.accent,
  },
});
