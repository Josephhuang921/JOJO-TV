import React, { useMemo } from "react";
import { View, StyleSheet, StyleProp, ViewStyle } from "react-native";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { computeTvLayout, TvLayoutMetrics } from "@/constants/TvLayout";
import { Colors } from "@/constants/Colors";

interface TvSafeAreaProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Set true for full-bleed overlays over video (transparent background). */
  transparent?: boolean;
  /** Disable horizontal safe padding (rarely needed). */
  disableHorizontal?: boolean;
  /** Disable vertical safe padding (rarely needed). */
  disableVertical?: boolean;
  /** Background color applied when not transparent on TV. Defaults to Colors.dark.background. */
  backgroundColor?: string;
}

/**
 * Convenience hook providing calibrated TV layout metrics for the current viewport.
 */
export function useTvLayout(): TvLayoutMetrics & { isTV: boolean } {
  const { deviceType, screenWidth, screenHeight } = useResponsiveLayout();
  const isTV = deviceType === "tv";
  const metrics = useMemo(() => computeTvLayout(screenWidth, screenHeight), [screenWidth, screenHeight]);
  return { ...metrics, isTV };
}

/**
 * Applies overscan-safe padding on TV devices while letting the background fill the entire screen.
 * On mobile/tablet, passes children through unchanged so existing layouts are preserved.
 */
export const TvSafeArea: React.FC<TvSafeAreaProps> = ({
  children,
  style,
  transparent = false,
  disableHorizontal = false,
  disableVertical = false,
  backgroundColor = Colors.dark.background,
}) => {
  const { isTV, margins } = useTvLayout();

  if (!isTV) {
    return <View style={[styles.flex, style]}>{children}</View>;
  }

  return (
    <View
      pointerEvents={transparent ? "box-none" : "auto"}
      style={[
        styles.flex,
        !transparent && { backgroundColor },
        !disableHorizontal && { paddingHorizontal: margins.horizontal },
        !disableVertical && { paddingVertical: margins.vertical },
        style,
      ]}
    >
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
});

export default TvSafeArea;
