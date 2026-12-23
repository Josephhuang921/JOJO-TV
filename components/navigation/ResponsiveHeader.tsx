import React from "react";
import { View, StyleSheet, TouchableOpacity, StatusBar, Platform, Text } from "react-native";
import { useRouter } from "expo-router";
import { ArrowLeft, ChevronLeft } from "lucide-react-native";
import { ThemedText } from "@/components/ThemedText";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { DeviceUtils } from "@/utils/DeviceUtils";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { IOSTheme } from "@/constants/IOSTheme";

interface ResponsiveHeaderProps {
  title?: string;
  subtitle?: string;
  showBackButton?: boolean;
  backLabel?: string;
  rightComponent?: React.ReactNode;
  onBackPress?: () => void;
  hidden?: boolean;
}

const ResponsiveHeader: React.FC<ResponsiveHeaderProps> = ({
  title,
  subtitle,
  showBackButton = false,
  backLabel = "返回",
  rightComponent,
  onBackPress,
  hidden = false,
}) => {
  const router = useRouter();
  const { deviceType, spacing } = useResponsiveLayout();
  const insets = useSafeAreaInsets();

  // TV端不显示Header，使用现有的页面内导航
  if (deviceType === "tv") {
    return null;
  }

  const handleBackPress = () => {
    if (onBackPress) {
      onBackPress();
    } else if (router.canGoBack()) {
      router.back();
    }
  };

  // ==================== iOS Mobile Large Title Header ====================
  if (deviceType === "mobile") {
    const showNavRow = showBackButton || Boolean(rightComponent);
    return (
      <>
        {Platform.OS === "android" && (
          <StatusBar
            hidden={hidden}
            backgroundColor={IOSTheme.colors.systemBackground}
            barStyle="light-content"
          />
        )}
        <View
          style={[
            mobileStyles.container,
            { paddingTop: insets.top },
            hidden && mobileStyles.hidden,
          ]}
        >
          {showNavRow && (
            <View style={mobileStyles.navRow}>
              <View style={mobileStyles.navLeft}>
                {showBackButton && (
                  <TouchableOpacity
                    onPress={handleBackPress}
                    style={mobileStyles.backButton}
                    activeOpacity={0.65}
                    accessibilityRole="button"
                    accessibilityLabel={backLabel || "返回"}
                  >
                    <ChevronLeft size={26} color={IOSTheme.colors.accent} strokeWidth={2.2} />
                    {backLabel ? (
                      <Text style={mobileStyles.backText} numberOfLines={1}>
                        {backLabel}
                      </Text>
                    ) : null}
                  </TouchableOpacity>
                )}
              </View>
              <View style={mobileStyles.navRight}>{rightComponent}</View>
            </View>
          )}
          {title ? (
            <View style={[mobileStyles.titleRow, !showNavRow && mobileStyles.titleRowStandalone]}>
              <Text style={mobileStyles.largeTitle} numberOfLines={2}>
                {title}
              </Text>
              {subtitle ? (
                <Text style={mobileStyles.subtitle} numberOfLines={1}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </>
    );
  }

  // ==================== Tablet Header (preserved) ====================
  const dynamicStyles = createStyles(spacing, deviceType, insets);

  return (
    <>
      {Platform.OS === "android" && <StatusBar backgroundColor="#1c1c1e" barStyle="light-content" />}
      <View style={dynamicStyles.container}>
        <View style={dynamicStyles.content}>
          {/* 左侧区域 */}
          <View style={dynamicStyles.leftSection}>
            {showBackButton && (
              <TouchableOpacity
                onPress={handleBackPress}
                style={dynamicStyles.backButton}
                activeOpacity={0.7}
              >
                <ArrowLeft size={20} color="#fff" strokeWidth={2} />
              </TouchableOpacity>
            )}
          </View>

          {/* 中间标题区域 */}
          <View style={dynamicStyles.centerSection}>
            {title && (
              <ThemedText style={dynamicStyles.title} numberOfLines={1}>
                {title}
              </ThemedText>
            )}
          </View>

          {/* 右侧区域 */}
          <View style={dynamicStyles.rightSection}>{rightComponent}</View>
        </View>
      </View>
    </>
  );
};

const mobileStyles = StyleSheet.create({
  container: {
    backgroundColor: IOSTheme.colors.systemBackground,
    borderBottomWidth: IOSTheme.hairlineWidth,
    borderBottomColor: IOSTheme.colors.separator,
    zIndex: 10,
    elevation: 4,
  },
  hidden: {
    display: "none",
  },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: IOSTheme.spacing.minTouchTarget,
    paddingHorizontal: 8,
  },
  navLeft: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
  },
  navRight: {
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 8,
  },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: IOSTheme.spacing.minTouchTarget,
    paddingRight: 12,
    marginLeft: -2,
  },
  backText: {
    fontSize: IOSTheme.typography.body.fontSize,
    color: IOSTheme.colors.accent,
    fontWeight: "400",
    marginLeft: -2,
  },
  titleRow: {
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    paddingTop: 2,
    paddingBottom: 12,
  },
  titleRowStandalone: {
    paddingTop: 12,
  },
  largeTitle: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: "700",
    letterSpacing: -0.4,
    color: IOSTheme.colors.label,
  },
  subtitle: {
    fontSize: IOSTheme.typography.footnote.fontSize,
    lineHeight: IOSTheme.typography.footnote.lineHeight,
    color: IOSTheme.colors.secondaryLabel,
    marginTop: 2,
  },
});

const createStyles = (spacing: number, deviceType: string, insets: any) => {
  const minTouchTarget = DeviceUtils.getMinTouchTargetSize();

  return StyleSheet.create({
    container: {
      backgroundColor: "#1c1c1e",
      paddingTop: insets.top,
      borderBottomWidth: 1,
      borderBottomColor: "#333",
      shadowColor: "#000",
      shadowOffset: {
        width: 0,
        height: 2,
      },
      shadowOpacity: 0.1,
      shadowRadius: 3,
      elevation: 5,
    },
    content: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: spacing,
      paddingVertical: spacing * 0.75,
      minHeight: minTouchTarget + spacing,
    },
    leftSection: {
      width: minTouchTarget + spacing,
      justifyContent: "flex-start",
      alignItems: "flex-start",
    },
    centerSection: {
      flex: 1,
      justifyContent: "center",
      alignItems: "center",
    },
    rightSection: {
      width: minTouchTarget + spacing,
      justifyContent: "flex-end",
      alignItems: "flex-end",
      flexDirection: "row",
    },
    backButton: {
      width: minTouchTarget,
      height: minTouchTarget,
      justifyContent: "center",
      alignItems: "center",
      borderRadius: minTouchTarget / 2,
    },
    title: {
      fontSize: DeviceUtils.getOptimalFontSize(deviceType === "mobile" ? 18 : 20),
      fontWeight: "600",
      color: "#fff",
    },
  });
};

export default ResponsiveHeader;
