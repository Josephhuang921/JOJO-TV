import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { View, Text, Pressable, StyleSheet, Platform, AppState } from "react-native";
import { useRouter } from "expo-router";
import { Home, Tv, Heart, Search, Settings, LogOut, Play, LucideIcon } from "lucide-react-native";
import { Colors } from "@/constants/Colors";
import { useTvLayout } from "@/components/TvSafeArea";
import { useNodeHandles, areHandlesEqual } from "@/hooks/useNodeHandles";

export type TvTopNavRoute = "home" | "live" | "favorites" | "search" | "settings";

export interface TvTopNavHandles {
  home?: number;
  live?: number;
  favorites?: number;
  search?: number;
  settings?: number;
  logout?: number;
  active?: number;
}

export interface NavItemConfig {
  key: TvTopNavRoute;
  label: string;
  path: "/" | "/live" | "/favorites" | "/search" | "/settings";
  Icon: LucideIcon;
}

export const TV_NAV_ITEMS: NavItemConfig[] = [
  { key: "home", label: "首頁", path: "/", Icon: Home },
  { key: "live", label: "直播", path: "/live", Icon: Tv },
  { key: "favorites", label: "收藏", path: "/favorites", Icon: Heart },
  { key: "search", label: "搜尋", path: "/search", Icon: Search },
  { key: "settings", label: "設定", path: "/settings", Icon: Settings },
];

interface TvTopNavProps {
  activeRoute: TvTopNavRoute;
  /** Optional contextual status on the right (e.g., current category or result count). */
  rightLabel?: string;
  /** Optional callback fired right before navigating (e.g., closing a Live modal panel). */
  onBeforeNavigate?: (route: TvTopNavRoute) => void;
  /** Optional logout action displayed cleanly on the far right when signed in. */
  showLogout?: boolean;
  onLogout?: () => void;
  /** Optional node rendered on the far right before logout (e.g., close button in Live panel). */
  rightSlot?: React.ReactNode;
  /** When true, requests TV preferred focus on the active navigation tab (used when page has no other focus target). */
  preferActiveFocus?: boolean;
  /** Optional explicit native node handle to focus when pressing Down from the top nav bar. */
  downTargetHandle?: number;
  /** Optional node handle of a focusable control inside rightSlot (links settings -> rightSlot -> logout). */
  rightSlotHandle?: number;
  /** Reports mounted native view handles so page content can explicitly point nextFocusUp back here. */
  onHandlesChange?: (handles: TvTopNavHandles) => void;
}

const formatCurrentTimeHHMM = (): string => {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
};

interface TvClockProps {
  fontSize: number;
  lineHeight: number;
}

const TvClock = React.memo<TvClockProps>(({ fontSize, lineHeight }) => {
  const [timeText, setTimeText] = useState<string>(() => formatCurrentTimeHHMM());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let unmounted = false;

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const syncAndSchedule = () => {
      if (unmounted) return;
      const next = formatCurrentTimeHHMM();
      setTimeText((prev) => (prev === next ? prev : next));

      clearTimer();
      const now = Date.now();
      const msUntilNextMinute = 60000 - (now % 60000) + 50;
      timer = setTimeout(syncAndSchedule, msUntilNextMinute);
    };

    syncAndSchedule();

    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        syncAndSchedule();
      } else if (nextState === "background" || nextState === "inactive") {
        clearTimer();
      }
    });

    return () => {
      unmounted = true;
      clearTimer();
      subscription.remove();
    };
  }, []);

  return (
    <Text
      numberOfLines={1}
      accessible={false}
      style={[styles.clockText, { fontSize, lineHeight }]}
    >
      {timeText}
    </Text>
  );
});
TvClock.displayName = "TvClock";

interface NavButtonProps {
  item: NavItemConfig;
  isActive: boolean;
  hasTVPreferredFocus?: boolean;
  fontSize: number;
  lineHeight: number;
  iconSize: number;
  onSelect: (item: NavItemConfig) => void;
  nextFocusLeft?: number;
  nextFocusRight?: number;
  nextFocusUp?: number;
  nextFocusDown?: number;
  registerNode: (node: any) => void;
}

const TvNavButton = React.memo<NavButtonProps>(({
  item,
  isActive,
  hasTVPreferredFocus,
  fontSize,
  lineHeight,
  iconSize,
  onSelect,
  nextFocusLeft,
  nextFocusRight,
  nextFocusUp,
  nextFocusDown,
  registerNode,
}) => {
  const [isFocused, setIsFocused] = useState(false);
  const { Icon } = item;

  const handleFocus = useCallback(() => setIsFocused(true), []);
  const handleBlur = useCallback(() => setIsFocused(false), []);
  const handlePress = useCallback(() => onSelect(item), [onSelect, item]);

  return (
    <Pressable
      ref={registerNode}
      focusable={true}
      hasTVPreferredFocus={hasTVPreferredFocus}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      android_ripple={Platform.isTV ? { color: "transparent" } : undefined}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onPress={handlePress}
      style={({ focused }) => [
        styles.navItem,
        isActive && styles.navItemActive,
        (focused || isFocused) && styles.navItemFocused,
      ]}
      accessibilityRole="tab"
      accessibilityState={{ selected: isActive }}
      accessibilityLabel={item.label}
    >
      {({ focused }) => {
        const activeFocused = focused || isFocused;
        const labelColor = activeFocused
          ? "#FFFFFF"
          : isActive
          ? Colors.dark.focusBorder
          : Colors.dark.textMuted;
        return (
          <>
            <Icon size={iconSize} color={labelColor} />
            <Text
              numberOfLines={1}
              style={[
                styles.navText,
                { fontSize, lineHeight, color: labelColor },
                (isActive || activeFocused) && styles.navTextBold,
              ]}
            >
              {item.label}
            </Text>
            {isActive && !activeFocused && <View style={styles.activeUnderline} />}
          </>
        );
      }}
    </Pressable>
  );
});
TvNavButton.displayName = "TvNavButton";

export const TvTopNav = React.memo<TvTopNavProps>(({
  activeRoute,
  rightLabel,
  onBeforeNavigate,
  showLogout = false,
  onLogout,
  rightSlot,
  preferActiveFocus = false,
  downTargetHandle,
  rightSlotHandle,
  onHandlesChange,
}) => {
  const router = useRouter();
  const { typography, spacing } = useTvLayout();
  const [logoutFocused, setLogoutFocused] = useState(false);
  const { handles, refFor } = useNodeHandles<TvTopNavRoute | "logout">();
  const lastReportedHandlesRef = useRef<TvTopNavHandles | null>(null);

  const navHandles = useMemo<TvTopNavHandles>(
    () => ({
      home: handles.home,
      live: handles.live,
      favorites: handles.favorites,
      search: handles.search,
      settings: handles.settings,
      logout: handles.logout,
      active: handles[activeRoute] ?? handles.home,
    }),
    [handles, activeRoute]
  );

  useEffect(() => {
    if (!onHandlesChange) return;
    if (
      lastReportedHandlesRef.current &&
      areHandlesEqual(
        lastReportedHandlesRef.current as Record<string, number | undefined>,
        navHandles as Record<string, number | undefined>
      )
    ) {
      return;
    }
    lastReportedHandlesRef.current = navHandles;
    onHandlesChange(navHandles);
  }, [navHandles, onHandlesChange]);

  const navFontSize = typography.nav;
  const navLineHeight = typography.navLineHeight;
  const iconSize = Math.max(15, Math.round(navFontSize * 0.9));

  const handleNavigate = useCallback(
    (item: NavItemConfig) => {
      onBeforeNavigate?.(item.key);
      if (item.key === activeRoute) return;
      if (item.key === "home") {
        router.replace("/");
      } else {
        router.push(item.path);
      }
    },
    [onBeforeNavigate, activeRoute, router]
  );

  const handleLogoutFocus = useCallback(() => setLogoutFocused(true), []);
  const handleLogoutBlur = useCallback(() => setLogoutFocused(false), []);

  const hasLogout = Boolean(showLogout && onLogout);

  // Build explicit non-wrapping horizontal focus chain: home <-> live <-> favorites <-> search <-> settings [-> rightSlot -> logout]
  const lastNavRightTarget = rightSlotHandle ?? (hasLogout ? handles.logout : handles.settings);

  return (
    <View
      style={[
        styles.container,
        {
          marginBottom: Math.max(8, Math.round(spacing.sectionGap * 0.7)),
          paddingBottom: Math.max(8, Math.round(spacing.scale * 10)),
        },
      ]}
    >
      <View style={styles.leftCluster}>
        <View style={styles.brand}>
          <View style={styles.brandIcon}>
            <Play
              size={12}
              color={Colors.dark.focusBorder}
              fill={Colors.dark.focusBorder}
            />
          </View>
          <Text
            style={[
              styles.brandText,
              {
                fontSize: Math.min(24, navFontSize + 2),
                lineHeight: Math.min(32, navLineHeight + 2),
              },
            ]}
            numberOfLines={1}
          >
            JOJO TV
          </Text>
        </View>

        <View style={styles.navList}>
          {TV_NAV_ITEMS.map((item, idx) => {
            const selfHandle = handles[item.key];
            const prevKey = idx > 0 ? TV_NAV_ITEMS[idx - 1].key : undefined;
            const nextKey = idx < TV_NAV_ITEMS.length - 1 ? TV_NAV_ITEMS[idx + 1].key : undefined;
            const nextFocusLeft = prevKey ? handles[prevKey] : selfHandle;
            const nextFocusRight = nextKey ? handles[nextKey] : lastNavRightTarget ?? selfHandle;

            return (
              <TvNavButton
                key={item.key}
                item={item}
                isActive={activeRoute === item.key}
                hasTVPreferredFocus={preferActiveFocus && activeRoute === item.key}
                fontSize={navFontSize}
                lineHeight={navLineHeight}
                iconSize={iconSize}
                onSelect={handleNavigate}
                nextFocusLeft={nextFocusLeft}
                nextFocusRight={nextFocusRight}
                nextFocusUp={selfHandle}
                nextFocusDown={downTargetHandle}
                registerNode={refFor(item.key)}
              />
            );
          })}
        </View>
      </View>

      <View style={styles.rightCluster}>
        {rightLabel ? (
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[
              styles.rightLabel,
              { fontSize: typography.tag, lineHeight: typography.tagLineHeight },
            ]}
          >
            {rightLabel}
          </Text>
        ) : null}
        {rightSlot}
        {hasLogout ? (
          <Pressable
            ref={refFor("logout")}
            focusable={true}
            nextFocusLeft={rightSlotHandle ?? handles.settings}
            nextFocusRight={handles.logout}
            nextFocusUp={handles.logout}
            nextFocusDown={downTargetHandle}
            android_ripple={Platform.isTV ? { color: "transparent" } : undefined}
            onFocus={handleLogoutFocus}
            onBlur={handleLogoutBlur}
            onPress={onLogout}
            style={({ focused }) => [
              styles.logoutButton,
              (focused || logoutFocused) && styles.logoutButtonFocused,
            ]}
            accessibilityLabel="登出"
          >
            {({ focused }) => {
              const activeFocused = focused || logoutFocused;
              return (
                <>
                  <LogOut size={iconSize} color={activeFocused ? "#FFFFFF" : Colors.dark.textMuted} />
                  <Text
                    style={[
                      styles.logoutText,
                      {
                        fontSize: typography.tag,
                        lineHeight: typography.tagLineHeight,
                        color: activeFocused ? "#FFFFFF" : Colors.dark.textMuted,
                      },
                    ]}
                  >
                    登出
                  </Text>
                </>
              );
            }}
          </Pressable>
        ) : null}
        <TvClock fontSize={typography.tag} lineHeight={typography.tagLineHeight} />
      </View>
    </View>
  );
});
TvTopNav.displayName = "TvTopNav";

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: Colors.dark.background,
    borderBottomWidth: 1,
    borderBottomColor: Colors.dark.border,
    overflow: "visible",
    zIndex: 20,
    elevation: 12,
  },
  leftCluster: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
    overflow: "visible",
  },
  brand: {
    flexDirection: "row",
    alignItems: "center",
    marginRight: 14,
    paddingRight: 2,
    flexShrink: 0,
  },
  brandIcon: {
    width: 14,
    height: 14,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 6,
  },
  brandText: {
    color: "#FFFFFF",
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  navList: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
    overflow: "visible",
  },
  navItem: {
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 2.5,
    borderColor: "transparent",
    backgroundColor: "transparent",
    flexShrink: 0,
  },
  navItemActive: {
    backgroundColor: "rgba(0, 187, 94, 0.14)",
    borderColor: "rgba(52, 211, 153, 0.28)",
  },
  navItemFocused: {
    backgroundColor: "rgba(0, 187, 94, 0.34)",
    borderColor: Colors.dark.focusBorder,
  },
  navText: {
    fontWeight: "500",
  },
  navTextBold: {
    fontWeight: "700",
  },
  activeUnderline: {
    position: "absolute",
    left: 10,
    right: 10,
    bottom: -2,
    height: 3,
    borderRadius: 2,
    backgroundColor: Colors.dark.primary,
  },
  rightCluster: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 10,
    flexShrink: 1,
    minWidth: 0,
    marginLeft: 12,
    overflow: "visible",
  },
  rightLabel: {
    color: Colors.dark.textMuted,
    fontWeight: "500",
    flexShrink: 1,
    minWidth: 0,
  },
  logoutButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 2.5,
    borderColor: "transparent",
    backgroundColor: Colors.dark.surface,
    flexShrink: 0,
  },
  logoutButtonFocused: {
    borderColor: Colors.dark.focusBorder,
    backgroundColor: Colors.dark.surfaceElevated,
  },
  logoutText: {
    fontWeight: "600",
  },
  clockText: {
    color: Colors.dark.textMuted,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    flexShrink: 0,
  },
});

export default TvTopNav;
