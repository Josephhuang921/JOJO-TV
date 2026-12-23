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

const MobileBottomTabNavigator: React.FC = () => {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  const handleTabPress = (route: string) => {
    if (route === "/") {
      router.push("/");
    } else {
      router.push(route as any);
    }
  };

  const isTabActive = (route: string) => {
    if (route === "/" && pathname === "/") return true;
    if (route !== "/" && pathname === route) return true;
    return false;
  };

  const bottomPadding = Math.max(insets.bottom, 6);

  return (
    <View style={[styles.container, { paddingBottom: bottomPadding }]}>
      {tabs.map((tab) => {
        const isActive = isTabActive(tab.route);
        const IconComponent = tab.icon;
        const tintColor = isActive ? IOSTheme.colors.accent : IOSTheme.colors.secondaryLabel;

        return (
          <TouchableOpacity
            key={tab.key}
            style={styles.tab}
            onPress={() => handleTabPress(tab.route)}
            activeOpacity={0.65}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            accessibilityLabel={tab.label}
          >
            <IconComponent size={24} color={tintColor} strokeWidth={isActive ? 2.2 : 1.8} />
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
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    backgroundColor: IOSTheme.colors.tabBarBackground,
    borderTopWidth: IOSTheme.hairlineWidth,
    borderTopColor: IOSTheme.colors.separator,
    paddingTop: 6,
    paddingHorizontal: 8,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    height: IOSTheme.spacing.tabBarHeight - 6,
    minHeight: IOSTheme.spacing.minTouchTarget,
  },
  tabLabel: {
    fontSize: IOSTheme.typography.tabLabel.fontSize,
    lineHeight: IOSTheme.typography.tabLabel.lineHeight,
    marginTop: 3,
  },
});

export default MobileBottomTabNavigator;
