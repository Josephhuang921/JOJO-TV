import React from "react";
import { View, StyleSheet, TouchableOpacity, Text } from "react-native";
import { useRouter, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Home, Search, Heart, Settings, Tv } from "lucide-react-native";
import { IOSTheme } from "@/constants/IOSTheme";

interface TabItem {
  key: string;
  label: string;
  icon: React.ComponentType<any>;
  route: string;
}

const tabs: TabItem[] = [
  { key: "home", label: "首頁", icon: Home, route: "/" },
  { key: "live", label: "直播", icon: Tv, route: "/live" },
  { key: "favorites", label: "收藏", icon: Heart, route: "/favorites" },
  { key: "search", label: "搜尋", icon: Search, route: "/search" },
  { key: "settings", label: "設定", icon: Settings, route: "/settings" },
];

interface MobileTabContainerProps {
  children: React.ReactNode;
  hideTabBar?: boolean;
}

const MobileTabContainer: React.FC<MobileTabContainerProps> = ({
  children,
  hideTabBar = false,
}) => {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  const isTabActive = (route: string) => {
    if (route === "/" && pathname === "/") return true;
    if (route !== "/" && pathname === route) return true;
    return false;
  };

  const handleTabPress = (route: string) => {
    if (isTabActive(route)) {
      return;
    }
    router.replace(route as any);
  };

  const bottomPadding = Math.max(insets.bottom, 8);

  return (
    <View style={styles.container}>
      <View style={styles.content}>{children}</View>

      <View style={[styles.tabBar, { paddingBottom: bottomPadding }, hideTabBar && styles.tabBarHidden]}>
        {tabs.map((tab) => {
          const isActive = isTabActive(tab.route);
          const IconComponent = tab.icon;
          const tintColor = isActive ? IOSTheme.colors.accent : IOSTheme.colors.secondaryLabel;

          return (
            <TouchableOpacity
              key={tab.key}
              style={styles.tab}
              onPress={() => handleTabPress(tab.route)}
              activeOpacity={0.7}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              accessibilityLabel={tab.label}
            >
              <View style={[styles.iconWrap, isActive && styles.iconWrapActive]}>
                <IconComponent size={20} color={tintColor} strokeWidth={isActive ? 2.3 : 1.8} />
              </View>
              <Text
                style={[
                  styles.tabLabel,
                  { color: tintColor, fontWeight: isActive ? "600" : "500" },
                ]}
                numberOfLines={1}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: IOSTheme.colors.systemBackground,
  },
  content: {
    flex: 1,
  },
  tabBar: {
    flexDirection: "row",
    backgroundColor: IOSTheme.colors.tabBarBackground,
    borderTopWidth: IOSTheme.hairlineWidth,
    borderTopColor: "rgba(255, 255, 255, 0.14)",
    paddingTop: 6,
    paddingHorizontal: 8,
  },
  tabBarHidden: {
    display: "none",
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: IOSTheme.spacing.minTouchTarget,
    paddingVertical: 2,
  },
  iconWrap: {
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: IOSTheme.radii.pill,
  },
  iconWrapActive: {
    backgroundColor: IOSTheme.colors.accentMuted,
  },
  tabLabel: {
    fontSize: IOSTheme.typography.tabLabel.fontSize,
    lineHeight: IOSTheme.typography.tabLabel.lineHeight,
    marginTop: 2,
  },
});

export default MobileTabContainer;
