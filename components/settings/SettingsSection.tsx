import React, { useState } from "react";
import { StyleSheet, Pressable, Platform } from "react-native";
import { ThemedView } from "@/components/ThemedView";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";

interface SettingsSectionProps {
  children: React.ReactNode;
  onFocus?: () => void;
  onBlur?: () => void;
  onPress?: () => void;
  focusable?: boolean;
  hasTVPreferredFocus?: boolean;
  nextFocusUp?: number;
  nextFocusDown?: number;
  onRegisterRef?: (node: any) => void;
}

export const SettingsSection: React.FC<SettingsSectionProps> = ({
  children,
  onFocus,
  onBlur,
  onPress,
  focusable = false,
  hasTVPreferredFocus,
  nextFocusUp,
  nextFocusDown,
  onRegisterRef,
}) => {
  const [isFocused, setIsFocused] = useState(false);
  const deviceType = useResponsiveLayout().deviceType;

  const handleFocus = () => {
    setIsFocused(true);
    onFocus?.();
  };

  const handleBlur = () => {
    setIsFocused(false);
    onBlur?.();
  };

  const handlePress = () => {
    onPress?.();
  };

  const isMobile = deviceType === "mobile";

  if (!focusable) {
    return (
      <ThemedView style={isMobile ? styles.mobileSection : styles.section}>
        {children}
      </ThemedView>
    );
  }

  if (isMobile) {
    return (
      <ThemedView style={styles.mobileSection}>
        <Pressable
          ref={onRegisterRef}
          focusable={false}
          android_ripple={{ color: "transparent" }}
          style={({ pressed }) => [styles.sectionPressable, pressed && { opacity: 0.72 }]}
          onFocus={handleFocus}
          onBlur={handleBlur}
          onPress={handlePress}
        >
          {children}
        </Pressable>
      </ThemedView>
    );
  }

  return (
    <ThemedView style={[styles.section, isFocused && styles.sectionFocused]}>
      <Pressable
        ref={onRegisterRef}
        focusable={true}
        hasTVPreferredFocus={hasTVPreferredFocus}
        nextFocusUp={nextFocusUp}
        nextFocusDown={nextFocusDown}
        android_ripple={Platform.isTV || deviceType !== "tv" ? { color: "transparent" } : { color: Colors.dark.link }}
        style={({ focused }) => [styles.sectionPressable, focused && styles.sectionPressableFocused]}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onPress={handlePress}
      >
        {children}
      </Pressable>
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  section: {
    padding: 20,
    marginBottom: 16,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: Colors.dark.border,
    backgroundColor: Colors.dark.surface,
  },
  sectionFocused: {
    borderColor: Colors.dark.focusBorder,
    backgroundColor: Colors.dark.surfaceElevated,
    elevation: 6,
    shadowColor: Colors.dark.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: 12,
  },
  sectionPressable: {
    width: "100%",
  },
  sectionPressableFocused: {
    opacity: 1,
  },
  mobileSection: {
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderRadius: IOSTheme.radii.group,
    paddingHorizontal: 16,
    paddingVertical: 12,
    overflow: "hidden",
  },
});
