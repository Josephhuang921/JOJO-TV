import { StyleSheet } from "react-native";

/**
 * iOS Dark Mode Human Interface Guidelines design tokens.
 * Strictly for `deviceType === "mobile"` — TV and tablet retain their existing palettes.
 */
export const IOSTheme = {
  colors: {
    systemBackground: "#000000",
    groupedBackground: "#1C1C1E",
    secondaryBackground: "#2C2C2E",
    tertiaryBackground: "#3A3A3C",
    separator: "rgba(84, 84, 88, 0.65)",
    tabBarBackground: "rgba(18, 18, 20, 0.92)",
    headerBackground: "rgba(18, 18, 20, 0.88)",
    label: "#FFFFFF",
    secondaryLabel: "rgba(235, 235, 245, 0.6)",
    tertiaryLabel: "rgba(235, 235, 245, 0.3)",
    accent: "#0A84FF",
    accentMuted: "rgba(10, 132, 255, 0.16)",
    accentDisabled: "rgba(10, 132, 255, 0.35)",
    destructive: "#FF453A",
    warning: "#FFD60A",
    overlayPill: "rgba(0, 0, 0, 0.68)",
  },
  radii: {
    card: 16,
    group: 16,
    poster: 12,
    input: 10,
    pill: 999,
  },
  spacing: {
    horizontalPadding: 16,
    gridColumnGap: 12,
    gridRowGap: 16,
    minTouchTarget: 44,
    settingsRowMinHeight: 52,
    liveRowMinHeight: 56,
    tabBarHeight: 56,
  },
  typography: {
    largeTitle: {
      fontSize: 34,
      lineHeight: 40,
      fontWeight: "700" as const,
      letterSpacing: -0.4,
    },
    title2: {
      fontSize: 22,
      lineHeight: 28,
      fontWeight: "700" as const,
      letterSpacing: -0.3,
    },
    headline: {
      fontSize: 17,
      lineHeight: 22,
      fontWeight: "600" as const,
      letterSpacing: -0.2,
    },
    body: {
      fontSize: 17,
      lineHeight: 22,
      fontWeight: "400" as const,
    },
    subhead: {
      fontSize: 15,
      lineHeight: 20,
      fontWeight: "400" as const,
    },
    footnote: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: "400" as const,
    },
    caption1: {
      fontSize: 12,
      lineHeight: 16,
      fontWeight: "400" as const,
    },
    caption2: {
      fontSize: 11,
      lineHeight: 13,
      fontWeight: "500" as const,
    },
    tabLabel: {
      fontSize: 10,
      lineHeight: 12,
    },
  },
  hairlineWidth: StyleSheet.hairlineWidth,
} as const;

export interface MobileGridLayout {
  columns: number;
  horizontalPadding: number;
  columnGap: number;
  rowGap: number;
  cardWidth: number;
  cardHeight: number;
}

/**
 * Pure poster-grid calculation for mobile phones so card widths, side padding,
 * and column gaps align identically in `useResponsiveLayout` and `CustomScrollView`.
 * Uses strict 2:3 poster aspect ratio (3 columns portrait, 4-5 landscape).
 */
export const computeMobileGridLayout = (
  screenWidth: number,
  isPortrait: boolean
): MobileGridLayout => {
  const columns = isPortrait ? 3 : screenWidth >= 660 ? 5 : 4;
  const horizontalPadding = IOSTheme.spacing.horizontalPadding;
  const columnGap = IOSTheme.spacing.gridColumnGap;
  const rowGap = IOSTheme.spacing.gridRowGap;
  const availableWidth = Math.max(0, screenWidth - horizontalPadding * 2 - columnGap * (columns - 1));
  const cardWidth = Math.floor(availableWidth / columns);
  const cardHeight = Math.round(cardWidth * 1.5);

  return {
    columns,
    horizontalPadding,
    columnGap,
    rowGap,
    cardWidth,
    cardHeight,
  };
};
