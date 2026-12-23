import React, { useEffect, useCallback, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  FlatList,
  Pressable,
  TouchableOpacity,
  Animated,
  Image,
  StatusBar,
  Platform,
  BackHandler,
  ToastAndroid,
  LayoutChangeEvent,
  NativeSyntheticEvent,
  NativeScrollEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ThemedView } from "@/components/ThemedView";
import { ThemedText } from "@/components/ThemedText";
import { api } from "@/services/api";
import VideoCard from "@/components/VideoCard";
import { useFocusEffect, useRouter } from "expo-router";
import { Search, Settings, LogOut, Heart } from "lucide-react-native";
import { StyledButton } from "@/components/StyledButton";
import useHomeStore, { RowItem, Category } from "@/stores/homeStore";
import useAuthStore from "@/stores/authStore";
import CustomScrollView, {
  CUSTOM_SCROLL_FOOTER_HEIGHT,
  CustomScrollViewRenderItemInfo,
} from "@/components/CustomScrollView";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { getCommonResponsiveStyles } from "@/utils/ResponsiveStyles";
import ResponsiveNavigation from "@/components/navigation/ResponsiveNavigation";
import { useApiConfig, getApiConfigErrorMessage } from "@/hooks/useApiConfig";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import { useListStateStore } from "@/stores/listStateStore";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";
import { TvTopNav, TvTopNavHandles } from "@/components/TvTopNav";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { useNodeHandles, useSingleNodeHandle } from "@/hooks/useNodeHandles";
import {
  POSTER_PREFETCH_BATCH_SIZE,
  collectPrefetchablePosterUrls,
  getHomeItemDedupKey,
} from "@/utils/homePagination";

const MOBILE_LOAD_MORE_THRESHOLD = 700;
const TV_MIN_LOAD_MORE_THRESHOLD = 960;

const TRADITIONAL_LABELS: Record<string, string> = {
  最近播放: "最近播放",
  热门剧集: "熱門劇集",
  电视剧: "電視劇",
  电影: "電影",
  综艺: "綜藝",
  "豆瓣 Top250": "豆瓣 Top250",
  热门: "熱門",
  最新: "最新",
  经典: "經典",
  豆瓣高分: "豆瓣高分",
  冷门佳片: "冷門佳片",
  华语: "華語",
  欧美: "歐美",
  韩国: "韓國",
  日本: "日本",
  香港: "香港",
  台湾: "台灣",
  泰国: "泰國",
  印度: "印度",
  法国: "法國",
  剧情: "劇情",
  动作: "動作",
  喜剧: "喜劇",
  爱情: "愛情",
  科幻: "科幻",
  悬疑: "懸疑",
  惊悚: "驚悚",
  恐怖: "恐怖",
  犯罪: "犯罪",
  战争: "戰爭",
  灾难: "災難",
  冒险: "冒險",
  奇幻: "奇幻",
  家庭: "家庭",
  历史: "歷史",
  武侠: "武俠",
  古装: "古裝",
  纪录片: "紀錄片",
  传记: "傳記",
  音乐: "音樂",
  歌舞: "歌舞",
  西部: "西部",
  运动: "運動",
  儿童: "兒童",
  青春: "青春",
  励志: "勵志",
  推理: "推理",
  黑色电影: "黑色電影",
  短片: "短片",
  同性: "同性",
  国产剧: "國產劇",
  美剧: "美劇",
  英剧: "英劇",
  韩剧: "韓劇",
  日剧: "日劇",
  港剧: "港劇",
  台剧: "台劇",
  泰剧: "泰劇",
  印度剧: "印度劇",
  德剧: "德劇",
  法剧: "法劇",
  西班牙剧: "西班牙劇",
  俄剧: "俄劇",
  意大利剧: "義大利劇",
  日本动画: "日本動畫",
  动画: "動畫",
};

const GENERIC_TAGS = new Set(["热门", "最新", "经典", "豆瓣高分", "冷门佳片", "top250"]);

const toDisplayLabel = (label: string): string => TRADITIONAL_LABELS[label] || label;

interface TvCategoryItemProps {
  label: string;
  isSelected: boolean;
  fontSize: number;
  lineHeight: number;
  hasTVPreferredFocus?: boolean;
  nextFocusUp?: number;
  nextFocusDown?: number;
  nextFocusLeft?: number;
  nextFocusRight?: number;
  registerNode?: (node: any) => void;
  onPress: () => void;
}

const TvCategoryItem: React.FC<TvCategoryItemProps> = ({
  label,
  isSelected,
  fontSize,
  lineHeight,
  hasTVPreferredFocus,
  nextFocusUp,
  nextFocusDown,
  nextFocusLeft,
  nextFocusRight,
  registerNode,
  onPress,
}) => {
  const [isFocused, setIsFocused] = useState(false);

  return (
    <Pressable
      ref={registerNode}
      focusable={true}
      hasTVPreferredFocus={hasTVPreferredFocus}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      android_ripple={Platform.isTV ? { color: "transparent" } : undefined}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      onPress={onPress}
      style={({ focused }) => [
        tvStyles.categoryItem,
        isSelected && tvStyles.categoryItemSelected,
        (focused || isFocused) && tvStyles.categoryItemFocused,
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
    >
      {isSelected && <View style={[tvStyles.categoryIndicator, isFocused && tvStyles.categoryIndicatorFocused]} />}
      <Text
        numberOfLines={2}
        ellipsizeMode="tail"
        style={[
          tvStyles.categoryText,
          { fontSize, lineHeight },
          isSelected && tvStyles.categoryTextSelected,
          isFocused && tvStyles.categoryTextFocused,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
};

interface TvTagChipProps {
  label: string;
  isSelected: boolean;
  fontSize: number;
  lineHeight: number;
  hasTVPreferredFocus?: boolean;
  nextFocusUp?: number;
  nextFocusDown?: number;
  nextFocusLeft?: number;
  nextFocusRight?: number;
  registerNode?: (node: any) => void;
  onPress: () => void;
  onFocus?: () => void;
}

const TvTagChip: React.FC<TvTagChipProps> = ({
  label,
  isSelected,
  fontSize,
  lineHeight,
  hasTVPreferredFocus,
  nextFocusUp,
  nextFocusDown,
  nextFocusLeft,
  nextFocusRight,
  registerNode,
  onPress,
  onFocus,
}) => {
  const [isFocused, setIsFocused] = useState(false);

  return (
    <Pressable
      ref={registerNode}
      focusable={true}
      hasTVPreferredFocus={hasTVPreferredFocus}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      android_ripple={Platform.isTV ? { color: "transparent" } : undefined}
      onFocus={() => {
        setIsFocused(true);
        onFocus?.();
      }}
      onBlur={() => setIsFocused(false)}
      onPress={onPress}
      style={({ focused }) => [
        tvStyles.tagChip,
        isSelected && tvStyles.tagChipSelected,
        (focused || isFocused) && tvStyles.tagChipFocused,
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
    >
      <Text
        numberOfLines={1}
        style={[
          tvStyles.tagChipText,
          { fontSize, lineHeight },
          isSelected && tvStyles.tagChipTextSelected,
          isFocused && tvStyles.tagChipTextFocused,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
};

function HomeScreenInner() {
  const router = useRouter();
  const colorScheme = "dark";
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [focusRestoreSignal, setFocusRestoreSignal] = useState(0);
  const [navHandles, setNavHandles] = useState<TvTopNavHandles>({});
  const { handles: categoryHandles, refFor: categoryRefFor } = useNodeHandles<string>();
  const { handles: tagHandles, refFor: tagRefFor } = useNodeHandles<string>();
  const [firstCardHandle, setFirstCardHandle] = useState<number | undefined>(undefined);
  const handleFirstCardHandle = useCallback((h: number | undefined) => {
    if (h === undefined) return;
    setFirstCardHandle((prev) => (prev === h ? prev : h));
  }, []);
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const tagListRef = useRef<FlatList<string>>(null);
  const mobileTagListRef = useRef<FlatList<string>>(null);
  const tabletTagListRef = useRef<FlatList<string>>(null);
  const [showMobileTagScrollHint, setShowMobileTagScrollHint] = useState(false);
  const mobileTagContentWidthRef = useRef(0);
  const mobileTagLayoutWidthRef = useRef(0);
  const mobileTagScrollOffsetRef = useRef(0);
  const insets = useSafeAreaInsets();

  const responsiveConfig = useResponsiveLayout();
  const commonStyles = getCommonResponsiveStyles(responsiveConfig);
  const { deviceType, spacing } = responsiveConfig;
  const tvLayout = useTvLayout();
  const [emptyRetryHandle, emptyRetryRef] = useSingleNodeHandle({ enabled: deviceType === "tv" });

  const {
    categories,
    selectedCategory,
    contentData,
    loading,
    loadingMore,
    error,
    fetchInitialData,
    loadMoreData,
    selectCategory,
    refreshPlayRecords,
    clearError,
  } = useHomeStore();
  const { isLoggedIn, logout } = useAuthStore();
  const apiConfigStatus = useApiConfig();

  const homeRestoreKey = selectedCategory
    ? `home:${selectedCategory.type || "unknown"}:${selectedCategory.title}:${selectedCategory.tag || ""}`
    : "home:default";
  const savedHomeFocusKey = useListStateStore.getState().getListState(homeRestoreKey).focusedKey;
  const hasValidSavedHomeFocus = Boolean(
    savedHomeFocusKey &&
      !loading &&
      !error &&
      contentData.some((item) => getHomeItemDedupKey(item) === savedHomeFocusKey)
  );
  const hasTagBar = Boolean(selectedCategory?.tags && selectedCategory.tags.length > 0);
  const selectedCategoryIndex = categories.findIndex((c) => c.title === selectedCategory?.title);
  const preferredCategoryIndex = selectedCategoryIndex >= 0 ? selectedCategoryIndex : 0;
  // Exactly one initial hasTVPreferredFocus target per render:
  //   1. Saved poster card (only when actually rendered & valid)
  //   2. First tag chip (when tag bar is visible)
  //   3. Selected category item (when sidebar has items)
  //   4. Top nav active tab (fallback when no categories)
  const initialFocusTarget: "card" | "tag" | "category" | "nav" = hasValidSavedHomeFocus
    ? "card"
    : hasTagBar
    ? "tag"
    : categories.length > 0
    ? "category"
    : "nav";

  useFocusEffect(
    useCallback(() => {
      refreshPlayRecords();
      setFocusRestoreSignal((s) => s + 1);
    }, [refreshPlayRecords])
  );

  // 雙擊返回鍵退出（僅首頁）
  const backPressTimeRef = useRef<number | null>(null);

  useFocusEffect(
    useCallback(() => {
      const handleBackPress = () => {
        const now = Date.now();
        if (!backPressTimeRef.current || now - backPressTimeRef.current > 2000) {
          backPressTimeRef.current = now;
          ToastAndroid.show("再按一次返回鍵退出", ToastAndroid.SHORT);
          return true;
        }
        BackHandler.exitApp();
        return true;
      };

      if (Platform.OS === "android") {
        const backHandler = BackHandler.addEventListener("hardwareBackPress", handleBackPress);
        return () => {
          backHandler.remove();
          backPressTimeRef.current = null;
        };
      }
    }, [])
  );

  // 統一的資料載入邏輯
  useEffect(() => {
    if (!selectedCategory) return;

    if (selectedCategory.tags && !selectedCategory.tag) {
      const defaultTag = selectedCategory.tags[0];
      setSelectedTag(defaultTag);
      selectCategory({ ...selectedCategory, tag: defaultTag });
      return;
    }

    if (apiConfigStatus.isConfigured && !apiConfigStatus.needsConfiguration) {
      if (selectedCategory.tags && selectedCategory.tag) {
        fetchInitialData();
      } else if (!selectedCategory.tags) {
        fetchInitialData();
      }
    }
  }, [
    selectedCategory,
    selectedCategory?.tag,
    apiConfigStatus.isConfigured,
    apiConfigStatus.needsConfiguration,
    fetchInitialData,
    selectCategory,
  ]);

  useEffect(() => {
    if (apiConfigStatus.needsConfiguration && error) {
      clearError();
    }
  }, [apiConfigStatus.needsConfiguration, error, clearError]);

  useEffect(() => {
    if (!loading) {
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 280,
        useNativeDriver: true,
      }).start();
    } else {
      fadeAnim.setValue(0);
    }
  }, [loading, fadeAnim]);

  // 有限預抓新 append 項目的海報（每批上限 20、僅 http/https、吞錯誤）
  const prefetchedCategoryKeyRef = useRef<string>("");
  const prefetchedIndexRef = useRef<number>(0);
  useEffect(() => {
    if (prefetchedCategoryKeyRef.current !== homeRestoreKey) {
      prefetchedCategoryKeyRef.current = homeRestoreKey;
      prefetchedIndexRef.current = 0;
    }
    if (loading || error || contentData.length === 0) return;
    if (contentData.length <= prefetchedIndexRef.current) return;

    const newItems = contentData.slice(prefetchedIndexRef.current);
    prefetchedIndexRef.current = contentData.length;

    if (typeof Image?.prefetch !== "function") return;
    const rawUrls = newItems
      .map((item) =>
        typeof item?.poster === "string" && item.poster.trim()
          ? api.getImageProxyUrl(item.poster)
          : ""
      )
      .filter(Boolean);
    const urlsToPrefetch = collectPrefetchablePosterUrls(rawUrls, POSTER_PREFETCH_BATCH_SIZE);
    for (const url of urlsToPrefetch) {
      try {
        Promise.resolve(Image.prefetch(url)).catch(() => {});
      } catch {
        // Fire-and-forget: swallow prefetch failures
      }
    }
  }, [homeRestoreKey, contentData, loading, error]);

  const handleCategorySelect = (category: Category) => {
    setSelectedTag(null);
    selectCategory(category);
  };

  const handleTagSelect = (tag: string) => {
    setSelectedTag(tag);
    if (selectedCategory) {
      selectCategory({ ...selectedCategory, tag });
    }
  };

  const resolveCardTypeName = useCallback(
    (item: RowItem): string | undefined => {
      if ("type_name" in item && item.type_name) {
        return item.type_name;
      }
      if (!selectedCategory || selectedCategory.type === "record") {
        return undefined;
      }
      if (selectedCategory.tag && !GENERIC_TAGS.has(selectedCategory.tag)) {
        return toDisplayLabel(selectedCategory.tag);
      }
      if (selectedCategory.type === "movie") return "電影";
      if (selectedCategory.type === "tv") return "劇集";
      return undefined;
    },
    [selectedCategory]
  );

  const shouldShowApiConfig = apiConfigStatus.needsConfiguration && selectedCategory && !selectedCategory.tags;
  const isContainerTransition = Boolean(selectedCategory?.tags && !selectedCategory?.tag);
  const isEmptyState =
    !shouldShowApiConfig &&
    !apiConfigStatus.isValidating &&
    !(apiConfigStatus.error && !apiConfigStatus.isValid) &&
    !loading &&
    !error &&
    !isContainerTransition &&
    contentData.length === 0;

  const activeTagKey = selectedTag || selectedCategory?.tag || selectedCategory?.tags?.[0];
  const activeTagIndex =
    selectedCategory?.tags && activeTagKey ? selectedCategory.tags.indexOf(activeTagKey) : -1;

  const updateMobileTagScrollHint = useCallback(() => {
    const contentW = mobileTagContentWidthRef.current;
    const layoutW = mobileTagLayoutWidthRef.current;
    const offsetX = mobileTagScrollOffsetRef.current;
    const shouldShow = contentW > layoutW + 2 && offsetX < contentW - layoutW - 2;
    setShowMobileTagScrollHint((prev) => (prev === shouldShow ? prev : shouldShow));
  }, []);

  const handleMobileTagContentSizeChange = useCallback(
    (width: number) => {
      mobileTagContentWidthRef.current = width;
      updateMobileTagScrollHint();
    },
    [updateMobileTagScrollHint]
  );

  const handleMobileTagLayout = useCallback(
    (event: LayoutChangeEvent) => {
      mobileTagLayoutWidthRef.current = event.nativeEvent.layout.width;
      updateMobileTagScrollHint();
    },
    [updateMobileTagScrollHint]
  );

  const handleMobileTagScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      mobileTagScrollOffsetRef.current = event.nativeEvent.contentOffset.x;
      updateMobileTagScrollHint();
    },
    [updateMobileTagScrollHint]
  );

  const handleTvTagScrollToIndexFailed = useCallback(({ index }: { index: number }) => {
    tagListRef.current?.scrollToOffset({ offset: Math.max(0, index * 110), animated: true });
  }, []);

  const handleMobileTagScrollToIndexFailed = useCallback(({ index }: { index: number }) => {
    mobileTagListRef.current?.scrollToOffset({ offset: Math.max(0, index * 72), animated: true });
  }, []);

  const handleTabletTagScrollToIndexFailed = useCallback(({ index }: { index: number }) => {
    tabletTagListRef.current?.scrollToOffset({ offset: Math.max(0, index * 96), animated: true });
  }, []);

  useEffect(() => {
    if (!hasTagBar) {
      mobileTagContentWidthRef.current = 0;
      mobileTagScrollOffsetRef.current = 0;
      setShowMobileTagScrollHint((prev) => (prev ? false : prev));
    }
  }, [hasTagBar, selectedCategory?.title]);

  useEffect(() => {
    if (activeTagIndex < 0) return;
    const targetRef =
      deviceType === "tv"
        ? tagListRef
        : deviceType === "mobile"
        ? mobileTagListRef
        : tabletTagListRef;
    const estimatedChipWidth =
      deviceType === "tv" ? 110 : deviceType === "mobile" ? 72 : 96;
    const timer = setTimeout(() => {
      try {
        targetRef.current?.scrollToIndex({
          index: activeTagIndex,
          animated: true,
          viewPosition: 0.5,
        });
      } catch {
        try {
          targetRef.current?.scrollToOffset({
            offset: Math.max(0, activeTagIndex * estimatedChipWidth),
            animated: true,
          });
        } catch {
          // Ignore transient layout races during category switching
        }
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [deviceType, selectedCategory?.title, activeTagKey, activeTagIndex, focusRestoreSignal]);

  const selectedCategoryHandle = selectedCategory ? categoryHandles[selectedCategory.title] : undefined;
  const activeTagHandle = activeTagKey ? tagHandles[activeTagKey] : undefined;
  const firstTagHandle = selectedCategory?.tags?.[0] ? tagHandles[selectedCategory.tags[0]] : undefined;
  const navHomeHandle = navHandles.home ?? navHandles.active;
  const contentTarget = isEmptyState ? emptyRetryHandle : firstCardHandle;
  const navDownTarget = hasTagBar
    ? activeTagHandle ?? firstTagHandle ?? contentTarget ?? selectedCategoryHandle
    : contentTarget ?? selectedCategoryHandle;
  const gridTopTarget = hasTagBar ? activeTagHandle ?? firstTagHandle ?? navHomeHandle : navHomeHandle;

  const renderContentItem = useCallback(
    ({
      item,
      hasTVPreferredFocus,
      onItemFocus,
      onPressBeforeNavigate,
      registerRef,
      cardWidth,
      cardHeight,
      nextFocusUp,
      nextFocusDown,
      nextFocusLeft,
      nextFocusRight,
    }: CustomScrollViewRenderItemInfo<RowItem>) => (
      <VideoCard
        ref={registerRef}
        id={item.id}
        source={item.source}
        title={item.title}
        poster={item.poster}
        year={item.year}
        rate={item.rate}
        typeName={resolveCardTypeName(item)}
        progress={item.progress}
        playTime={item.play_time}
        episodeIndex={item.episodeIndex}
        sourceName={item.sourceName}
        totalEpisodes={item.totalEpisodes}
        cardWidth={cardWidth}
        cardHeight={cardHeight}
        nextFocusUp={nextFocusUp}
        nextFocusDown={nextFocusDown}
        nextFocusLeft={nextFocusLeft}
        nextFocusRight={nextFocusRight}
        api={api}
        hasTVPreferredFocus={hasTVPreferredFocus}
        onFocus={onItemFocus}
        onPressBeforeNavigate={onPressBeforeNavigate}
        onRecordDeleted={fetchInitialData}
      />
    ),
    [resolveCardTypeName, fetchInitialData]
  );

  const keyExtractor = useCallback((item: RowItem) => getHomeItemDedupKey(item), []);

  const estimatedTvRowHeight =
    tvLayout.homeGrid.cardHeight +
    tvLayout.typography.cardTitleMinHeight +
    tvLayout.typography.cardMetaLineHeight +
    tvLayout.spacing.rowGap +
    24;
  const loadMoreThreshold =
    deviceType === "tv"
      ? Math.max(TV_MIN_LOAD_MORE_THRESHOLD, estimatedTvRowHeight * 2)
      : MOBILE_LOAD_MORE_THRESHOLD;

  const renderFooter = () => (
    <View style={{ height: CUSTOM_SCROLL_FOOTER_HEIGHT, justifyContent: "center", alignItems: "center" }}>
      {loadingMore ? (
        <ActivityIndicator
          size="large"
          color={deviceType === "mobile" ? IOSTheme.colors.accent : Colors.dark.primary}
        />
      ) : null}
    </View>
  );

  const renderStatusOrGrid = (isTVLayout: boolean) => {
    const isMobileLayout = deviceType === "mobile";
    const accentColor = isMobileLayout ? IOSTheme.colors.accent : Colors.dark.primary;

    if (shouldShowApiConfig) {
      return (
        <View style={[commonStyles.center, { flex: 1, paddingHorizontal: isMobileLayout ? 24 : 0 }]}>
          <ThemedText
            type="subtitle"
            style={{
              padding: spacing,
              textAlign: "center",
              color: isMobileLayout ? IOSTheme.colors.secondaryLabel : undefined,
              fontSize: isMobileLayout ? IOSTheme.typography.subhead.fontSize : undefined,
            }}
          >
            {getApiConfigErrorMessage(apiConfigStatus)}
          </ThemedText>
        </View>
      );
    }
    if (apiConfigStatus.isValidating) {
      return (
        <View style={[commonStyles.center, { flex: 1 }]}>
          <ActivityIndicator size="large" color={accentColor} />
          <ThemedText
            type="subtitle"
            style={{
              padding: spacing,
              textAlign: "center",
              color: isMobileLayout ? IOSTheme.colors.secondaryLabel : undefined,
              fontSize: isMobileLayout ? IOSTheme.typography.subhead.fontSize : undefined,
            }}
          >
            正在驗證伺服器設定...
          </ThemedText>
        </View>
      );
    }
    if (apiConfigStatus.error && !apiConfigStatus.isValid) {
      return (
        <View style={[commonStyles.center, { flex: 1, paddingHorizontal: isMobileLayout ? 24 : 0 }]}>
          <ThemedText
            type="subtitle"
            style={{
              padding: spacing,
              textAlign: "center",
              marginBottom: 16,
              color: isMobileLayout ? IOSTheme.colors.secondaryLabel : undefined,
              fontSize: isMobileLayout ? IOSTheme.typography.subhead.fontSize : undefined,
            }}
          >
            {apiConfigStatus.error}
          </ThemedText>
          {isMobileLayout ? (
            <TouchableOpacity
              style={mobileStyles.retryPill}
              activeOpacity={0.8}
              onPress={() => fetchInitialData()}
            >
              <Text style={mobileStyles.retryPillText}>重試</Text>
            </TouchableOpacity>
          ) : (
            <StyledButton text="重試" variant="primary" onPress={() => fetchInitialData()} />
          )}
        </View>
      );
    }
    if (loading || isContainerTransition) {
      return (
        <View style={[commonStyles.center, { flex: 1 }]}>
          <ActivityIndicator size="large" color={accentColor} />
        </View>
      );
    }
    if (error) {
      return (
        <View style={[commonStyles.center, { flex: 1, paddingHorizontal: isMobileLayout ? 24 : 0 }]}>
          <ThemedText
            type="subtitle"
            style={{
              padding: spacing,
              textAlign: "center",
              marginBottom: 16,
              color: isMobileLayout ? IOSTheme.colors.secondaryLabel : undefined,
              fontSize: isMobileLayout ? IOSTheme.typography.subhead.fontSize : undefined,
            }}
          >
            {error}
          </ThemedText>
          {isMobileLayout ? (
            <TouchableOpacity
              style={mobileStyles.retryPill}
              activeOpacity={0.8}
              onPress={() => fetchInitialData()}
            >
              <Text style={mobileStyles.retryPillText}>重試</Text>
            </TouchableOpacity>
          ) : (
            <StyledButton text="重試" variant="primary" onPress={() => fetchInitialData()} />
          )}
        </View>
      );
    }
    if (contentData.length === 0) {
      return (
        <View style={[commonStyles.center, { flex: 1, paddingHorizontal: isMobileLayout ? 24 : 0 }]}>
          <ThemedText
            type="subtitle"
            style={{
              padding: spacing,
              textAlign: "center",
              marginBottom: 16,
              color: isMobileLayout ? IOSTheme.colors.secondaryLabel : undefined,
              fontSize: isMobileLayout ? IOSTheme.typography.subhead.fontSize : undefined,
            }}
          >
            此分類暫無內容
          </ThemedText>
          {isMobileLayout ? (
            <TouchableOpacity
              style={mobileStyles.retryPill}
              activeOpacity={0.8}
              onPress={() => fetchInitialData()}
            >
              <Text style={mobileStyles.retryPillText}>重試</Text>
            </TouchableOpacity>
          ) : (
            <StyledButton
              ref={isTVLayout ? emptyRetryRef : undefined}
              text="重試"
              variant="primary"
              nextFocusUp={isTVLayout ? gridTopTarget : undefined}
              nextFocusLeft={isTVLayout ? selectedCategoryHandle : undefined}
              onPress={() => fetchInitialData()}
            />
          )}
        </View>
      );
    }

    return (
      <Animated.View
        style={[isMobileLayout ? mobileStyles.gridWrapper : tvStyles.gridWrapper, { opacity: fadeAnim }]}
      >
        <CustomScrollView
          data={contentData}
          renderItem={renderContentItem}
          keyExtractor={keyExtractor}
          restoreKey={homeRestoreKey}
          focusRestoreSignal={focusRestoreSignal}
          topRowNextFocusUp={isTVLayout ? gridTopTarget : undefined}
          firstColNextFocusLeft={isTVLayout ? selectedCategoryHandle : undefined}
          onFirstItemHandle={isTVLayout ? handleFirstCardHandle : undefined}
          numColumns={isTVLayout ? tvLayout.homeGrid.columns : undefined}
          itemWidth={isTVLayout ? tvLayout.homeGrid.slotWidth : undefined}
          cardWidth={isTVLayout ? tvLayout.homeGrid.cardWidth : undefined}
          cardHeight={isTVLayout ? tvLayout.homeGrid.cardHeight : undefined}
          columnGap={isTVLayout ? tvLayout.spacing.columnGap : undefined}
          rowGap={isTVLayout ? tvLayout.spacing.rowGap : undefined}
          contentPaddingHorizontal={isTVLayout ? tvLayout.spacing.gridPaddingH : undefined}
          contentPaddingTop={isTVLayout ? tvLayout.spacing.gridPaddingTop + 4 : undefined}
          contentPaddingBottom={isTVLayout ? tvLayout.spacing.gridPaddingBottom : undefined}
          loading={loading}
          loadingMore={loadingMore}
          error={error}
          onEndReached={loadMoreData}
          loadMoreThreshold={loadMoreThreshold}
          emptyMessage={selectedCategory?.tags ? "請選擇一個子分類" : "此分類目前沒有內容"}
          ListFooterComponent={renderFooter}
          clipOverflow={true}
        />
      </Animated.View>
    );
  };

  // ==================== TV 10-foot Layout ====================
  if (deviceType === "tv") {
    const activeCategoryLabel = selectedCategory
      ? selectedCategory.tag && selectedCategory.tags
        ? `${toDisplayLabel(selectedCategory.title)} · ${toDisplayLabel(selectedCategory.tag)}`
        : toDisplayLabel(selectedCategory.title)
      : undefined;

    return (
      <TvSafeArea>
        <TvTopNav
          activeRoute="home"
          rightLabel={activeCategoryLabel}
          showLogout={isLoggedIn}
          onLogout={logout}
          preferActiveFocus={initialFocusTarget === "nav"}
          downTargetHandle={navDownTarget}
          onHandlesChange={setNavHandles}
        />

        <View style={tvStyles.body}>
          {/* 左側垂直分類欄 */}
          <View
            style={[
              tvStyles.sidebar,
              {
                width: tvLayout.sidebar.sidebarWidth,
                marginRight: tvLayout.sidebar.sidebarGap,
              },
            ]}
          >
            <FlatList
              data={categories}
              keyExtractor={(item) => item.title}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={tvStyles.sidebarContent}
              renderItem={({ item, index }) => {
                const isSelected = selectedCategory?.title === item.title;
                const shouldPrefer =
                  initialFocusTarget === "category" && index === preferredCategoryIndex;
                const selfHandle = categoryHandles[item.title];
                const prevHandle = index > 0 ? categoryHandles[categories[index - 1].title] : navHomeHandle;
                const nextHandle =
                  index < categories.length - 1 ? categoryHandles[categories[index + 1].title] : selfHandle;
                const rightTarget = hasTagBar ? activeTagHandle ?? firstTagHandle : contentTarget;
                return (
                  <TvCategoryItem
                    label={toDisplayLabel(item.title)}
                    isSelected={isSelected}
                    fontSize={tvLayout.typography.category}
                    lineHeight={tvLayout.typography.categoryLineHeight}
                    hasTVPreferredFocus={shouldPrefer}
                    nextFocusUp={prevHandle}
                    nextFocusDown={nextHandle}
                    nextFocusLeft={selfHandle}
                    nextFocusRight={rightTarget}
                    registerNode={categoryRefFor(item.title)}
                    onPress={() => handleCategorySelect(item)}
                  />
                );
              }}
            />
          </View>

          {/* 右側子分類 + 6 欄海報牆 */}
          <View style={tvStyles.mainColumn}>
            {hasTagBar && selectedCategory?.tags && (
              <View style={tvStyles.tagBarWrapper}>
                <FlatList
                  ref={tagListRef}
                  data={selectedCategory.tags}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyExtractor={(item) => item}
                  initialNumToRender={selectedCategory.tags.length}
                  maxToRenderPerBatch={selectedCategory.tags.length}
                  windowSize={21}
                  removeClippedSubviews={false}
                  contentContainerStyle={[
                    tvStyles.tagListContent,
                    { paddingHorizontal: tvLayout.spacing.gridPaddingH },
                  ]}
                  onScrollToIndexFailed={handleTvTagScrollToIndexFailed}
                  renderItem={({ item, index }) => {
                    const isSelected = (selectedTag || selectedCategory.tag) === item;
                    const tagsList = selectedCategory.tags || [];
                    const prevTagHandle = index > 0 ? tagHandles[tagsList[index - 1]] : selectedCategoryHandle;
                    const nextTagHandle =
                      index < tagsList.length - 1 ? tagHandles[tagsList[index + 1]] : tagHandles[item];
                    return (
                      <TvTagChip
                        label={toDisplayLabel(item)}
                        isSelected={isSelected}
                        fontSize={tvLayout.typography.tag}
                        lineHeight={tvLayout.typography.tagLineHeight}
                        hasTVPreferredFocus={initialFocusTarget === "tag" && index === 0}
                        nextFocusUp={navHomeHandle}
                        nextFocusDown={contentTarget}
                        nextFocusLeft={prevTagHandle}
                        nextFocusRight={nextTagHandle}
                        registerNode={tagRefFor(item)}
                        onPress={() => handleTagSelect(item)}
                        onFocus={() => {
                          tagListRef.current?.scrollToIndex({
                            index,
                            animated: true,
                            viewPosition: 0.5,
                          });
                        }}
                      />
                    );
                  }}
                />
              </View>
            )}

            {renderStatusOrGrid(true)}
          </View>
        </View>
      </TvSafeArea>
    );
  }

  // ==================== iOS Mobile Layout ====================
  if (deviceType === "mobile") {
    const isContinueSection = selectedCategory?.type === "record";
    const mobileSubtitle =
      isContinueSection && contentData.length > 0
        ? `繼續觀看 · ${contentData.length} 部`
        : undefined;
    const sectionHeading = selectedCategory ? toDisplayLabel(selectedCategory.title) : undefined;

    const mobileContent = (
      <View style={[mobileStyles.container, { paddingTop: insets.top }]}>
        <StatusBar
          barStyle="light-content"
          backgroundColor={Platform.OS === "android" ? IOSTheme.colors.systemBackground : undefined}
        />

        <View style={mobileStyles.topChrome}>
          {/* iOS Large Title Header */}
          <View style={mobileStyles.header}>
            <Text style={mobileStyles.largeTitle} numberOfLines={1}>
              JOJO TV
            </Text>
            {mobileSubtitle ? (
              <Text style={mobileStyles.headerSubtitle} numberOfLines={1}>
                {mobileSubtitle}
              </Text>
            ) : null}
          </View>

          {/* 分類 Pill Chips */}
          <View style={mobileStyles.chipsRowWrapper}>
            <FlatList
              data={categories}
              horizontal
              showsHorizontalScrollIndicator={false}
              keyExtractor={(item) => item.title}
              contentContainerStyle={mobileStyles.chipsContent}
              renderItem={({ item }) => {
                const isSelected = selectedCategory?.title === item.title;
                return (
                  <TouchableOpacity
                    style={[mobileStyles.categoryPill, isSelected && mobileStyles.categoryPillSelected]}
                    onPress={() => handleCategorySelect(item)}
                    activeOpacity={0.75}
                    hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <Text
                      style={[
                        mobileStyles.categoryPillText,
                        isSelected && mobileStyles.categoryPillTextSelected,
                      ]}
                      numberOfLines={1}
                    >
                      {toDisplayLabel(item.title)}
                    </Text>
                  </TouchableOpacity>
                );
              }}
            />
          </View>

          {/* 子分類 Tag Pill Chips */}
          {selectedCategory && selectedCategory.tags && (
            <View style={mobileStyles.tagRowWrapper}>
              <FlatList
                ref={mobileTagListRef}
                data={selectedCategory.tags}
                horizontal
                showsHorizontalScrollIndicator={false}
                keyExtractor={(item) => item}
                initialNumToRender={selectedCategory.tags.length}
                maxToRenderPerBatch={selectedCategory.tags.length}
                windowSize={21}
                removeClippedSubviews={false}
                onContentSizeChange={handleMobileTagContentSizeChange}
                onLayout={handleMobileTagLayout}
                onScroll={handleMobileTagScroll}
                scrollEventThrottle={16}
                onScrollToIndexFailed={handleMobileTagScrollToIndexFailed}
                contentContainerStyle={mobileStyles.chipsContent}
                renderItem={({ item }) => {
                  const isSelected = (selectedTag || selectedCategory.tag) === item;
                  return (
                    <TouchableOpacity
                      style={[mobileStyles.tagPill, isSelected && mobileStyles.tagPillSelected]}
                      onPress={() => handleTagSelect(item)}
                      activeOpacity={0.75}
                      hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected }}
                    >
                      <Text
                        style={[
                          mobileStyles.tagPillText,
                          isSelected && mobileStyles.tagPillTextSelected,
                        ]}
                        numberOfLines={1}
                      >
                        {toDisplayLabel(item)}
                      </Text>
                    </TouchableOpacity>
                  );
                }}
              />
              {showMobileTagScrollHint && (
                <View style={mobileStyles.tagScrollHint} pointerEvents="none">
                  <View style={mobileStyles.tagScrollHintCircle}>
                    <Text style={mobileStyles.tagScrollHintText}>›</Text>
                  </View>
                </View>
              )}
            </View>
          )}

          {/* 區段標題 */}
          {sectionHeading && !shouldShowApiConfig && !apiConfigStatus.isValidating && (
            <View style={mobileStyles.sectionHeader}>
              <Text style={mobileStyles.sectionTitle} numberOfLines={1}>
                {sectionHeading}
                {selectedCategory?.tag && selectedCategory?.tags
                  ? ` · ${toDisplayLabel(selectedCategory.tag)}`
                  : ""}
              </Text>
              {contentData.length > 0 && !loading && !error && (
                <Text style={mobileStyles.sectionCount}>{contentData.length} 部</Text>
              )}
            </View>
          )}
        </View>

        {renderStatusOrGrid(false)}
      </View>
    );

    return <ResponsiveNavigation>{mobileContent}</ResponsiveNavigation>;
  }

  // ==================== Tablet Layout (preserved) ====================
  const renderMobileCategory = ({ item }: { item: Category }) => {
    const isSelected = selectedCategory?.title === item.title;
    return (
      <StyledButton
        text={toDisplayLabel(item.title)}
        onPress={() => handleCategorySelect(item)}
        isSelected={isSelected}
        style={dynamicStyles.categoryButton}
        textStyle={dynamicStyles.categoryText}
      />
    );
  };

  const renderTabletHeader = () => {
    return (
      <View style={dynamicStyles.headerContainer}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <ThemedText style={dynamicStyles.headerTitle}>首頁</ThemedText>
          <Pressable
            android_ripple={{ color: "transparent" }}
            style={{ marginLeft: 20 }}
            onPress={() => router.push("/live")}
          >
            {({ focused }) => (
              <ThemedText style={[dynamicStyles.headerTitle, { color: focused ? "white" : "grey" }]}>直播</ThemedText>
            )}
          </Pressable>
        </View>
        <View style={dynamicStyles.rightHeaderButtons}>
          <StyledButton style={dynamicStyles.iconButton} onPress={() => router.push("/favorites")} variant="ghost">
            <Heart color={colorScheme === "dark" ? "white" : "black"} size={24} />
          </StyledButton>
          <StyledButton
            style={dynamicStyles.iconButton}
            onPress={() => router.push({ pathname: "/search" })}
            variant="ghost"
          >
            <Search color={colorScheme === "dark" ? "white" : "black"} size={24} />
          </StyledButton>
          <StyledButton style={dynamicStyles.iconButton} onPress={() => router.push("/settings")} variant="ghost">
            <Settings color={colorScheme === "dark" ? "white" : "black"} size={24} />
          </StyledButton>
          {isLoggedIn && (
            <StyledButton style={dynamicStyles.iconButton} onPress={logout} variant="ghost">
              <LogOut color={colorScheme === "dark" ? "white" : "black"} size={24} />
            </StyledButton>
          )}
        </View>
      </View>
    );
  };

  const dynamicStyles = StyleSheet.create({
    container: {
      flex: 1,
      paddingTop: insets.top + 20,
    },
    headerContainer: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
      paddingHorizontal: spacing * 1.5,
      marginBottom: spacing,
    },
    headerTitle: {
      fontSize: 28,
      fontWeight: "bold",
      paddingTop: 12,
      letterSpacing: 0.5,
    },
    rightHeaderButtons: {
      flexDirection: "row",
      alignItems: "center",
    },
    iconButton: {
      borderRadius: 30,
      marginLeft: spacing / 2,
    },
    categoryContainer: {
      paddingBottom: spacing / 2,
    },
    categoryListContent: {
      paddingHorizontal: spacing,
      alignItems: "center",
    },
    categoryButton: {
      paddingHorizontal: spacing / 2,
      paddingVertical: spacing / 2,
      borderRadius: 10,
      marginHorizontal: spacing / 2,
    },
    categoryText: {
      fontSize: 16,
      fontWeight: "600",
    },
  });

  const content = (
    <ThemedView style={[commonStyles.container, dynamicStyles.container]}>
      {renderTabletHeader()}
      <View style={dynamicStyles.categoryContainer}>
        <FlatList
          data={categories}
          renderItem={renderMobileCategory}
          keyExtractor={(item) => item.title}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={dynamicStyles.categoryListContent}
        />
      </View>
      {selectedCategory && selectedCategory.tags && (
        <View style={dynamicStyles.categoryContainer}>
          <FlatList
            ref={tabletTagListRef}
            data={selectedCategory.tags}
            initialNumToRender={selectedCategory.tags.length}
            maxToRenderPerBatch={selectedCategory.tags.length}
            windowSize={21}
            removeClippedSubviews={false}
            onScrollToIndexFailed={handleTabletTagScrollToIndexFailed}
            renderItem={({ item }) => (
              <StyledButton
                text={toDisplayLabel(item)}
                onPress={() => handleTagSelect(item)}
                isSelected={selectedTag === item}
                style={dynamicStyles.categoryButton}
                textStyle={dynamicStyles.categoryText}
                variant="ghost"
              />
            )}
            keyExtractor={(item) => item}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={dynamicStyles.categoryListContent}
          />
        </View>
      )}
      {renderStatusOrGrid(false)}
    </ThemedView>
  );

  return <ResponsiveNavigation>{content}</ResponsiveNavigation>;
}

export default function HomeScreen() {
  const router = useRouter();
  return (
    <AppErrorBoundary scope="home" onGoHome={() => router.replace("/")}>
      <HomeScreenInner />
    </AppErrorBoundary>
  );
}

const tvStyles = StyleSheet.create({
  body: {
    flex: 1,
    flexDirection: "row",
    overflow: "hidden",
  },
  sidebar: {
    flexShrink: 0,
    backgroundColor: Colors.dark.background,
    borderRightWidth: 1,
    borderRightColor: Colors.dark.border,
    paddingRight: 10,
    overflow: "visible",
    zIndex: 15,
    elevation: 11,
  },
  sidebarContent: {
    paddingVertical: 6,
    paddingHorizontal: 2,
    gap: 6,
  },
  categoryItem: {
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 2.5,
    borderColor: "transparent",
    backgroundColor: "transparent",
    minHeight: 48,
  },
  categoryItemSelected: {
    backgroundColor: "rgba(0, 187, 94, 0.14)",
    borderColor: "rgba(52, 211, 153, 0.24)",
  },
  categoryItemFocused: {
    backgroundColor: "rgba(0, 187, 94, 0.30)",
    borderColor: Colors.dark.focusBorder,
  },
  categoryIndicator: {
    position: "absolute",
    left: 4,
    top: 10,
    bottom: 10,
    width: 4,
    borderRadius: 2,
    backgroundColor: Colors.dark.primary,
  },
  categoryIndicatorFocused: {
    backgroundColor: "#FFFFFF",
  },
  categoryText: {
    color: Colors.dark.textMuted,
    fontWeight: "500",
    flexShrink: 1,
    paddingLeft: 4,
  },
  categoryTextSelected: {
    color: Colors.dark.focusBorder,
    fontWeight: "700",
  },
  categoryTextFocused: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  mainColumn: {
    flex: 1,
    minWidth: 0,
    overflow: "hidden",
    zIndex: 1,
  },
  tagBarWrapper: {
    backgroundColor: Colors.dark.background,
    marginBottom: 8,
    overflow: "visible",
    zIndex: 12,
    elevation: 11,
  },
  tagListContent: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 6,
    gap: 8,
  },
  tagChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 2.5,
    borderColor: "transparent",
    backgroundColor: Colors.dark.surface,
  },
  tagChipSelected: {
    backgroundColor: "rgba(0, 187, 94, 0.18)",
    borderColor: Colors.dark.primary,
  },
  tagChipFocused: {
    backgroundColor: "rgba(0, 187, 94, 0.34)",
    borderColor: Colors.dark.focusBorder,
  },
  tagChipText: {
    color: Colors.dark.textMuted,
    fontWeight: "500",
  },
  tagChipTextSelected: {
    color: Colors.dark.focusBorder,
    fontWeight: "700",
  },
  tagChipTextFocused: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  gridWrapper: {
    flex: 1,
    overflow: "hidden",
    zIndex: 0,
  },
});

const mobileStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: IOSTheme.colors.systemBackground,
  },
  topChrome: {
    backgroundColor: IOSTheme.colors.systemBackground,
    zIndex: 10,
    elevation: 4,
  },
  header: {
    backgroundColor: IOSTheme.colors.systemBackground,
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    paddingTop: 10,
    paddingBottom: 10,
  },
  largeTitle: {
    ...IOSTheme.typography.largeTitle,
    color: IOSTheme.colors.label,
  },
  headerSubtitle: {
    marginTop: 2,
    ...IOSTheme.typography.footnote,
    color: IOSTheme.colors.secondaryLabel,
    fontWeight: "500",
  },
  chipsRowWrapper: {
    backgroundColor: IOSTheme.colors.systemBackground,
    paddingBottom: 8,
  },
  tagRowWrapper: {
    position: "relative",
    backgroundColor: IOSTheme.colors.systemBackground,
    paddingBottom: 8,
  },
  tagScrollHint: {
    position: "absolute",
    top: 0,
    bottom: 8,
    right: 0,
    width: 40,
    justifyContent: "center",
    alignItems: "flex-end",
    paddingRight: 8,
    backgroundColor: "transparent",
  },
  tagScrollHintCircle: {
    width: 24,
    height: 24,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.overlayPill,
    borderWidth: IOSTheme.hairlineWidth,
    borderColor: IOSTheme.colors.separator,
    justifyContent: "center",
    alignItems: "center",
  },
  tagScrollHintText: {
    color: IOSTheme.colors.label,
    fontSize: 16,
    lineHeight: 18,
    fontWeight: "600",
    marginTop: -1,
  },
  chipsContent: {
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    gap: 8,
    alignItems: "center",
  },
  categoryPill: {
    height: 36,
    paddingHorizontal: 16,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.secondaryBackground,
    justifyContent: "center",
    alignItems: "center",
  },
  categoryPillSelected: {
    backgroundColor: IOSTheme.colors.accent,
  },
  categoryPillText: {
    fontSize: 14,
    fontWeight: "600",
    color: IOSTheme.colors.secondaryLabel,
  },
  categoryPillTextSelected: {
    color: IOSTheme.colors.label,
  },
  tagPill: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.groupedBackground,
    justifyContent: "center",
    alignItems: "center",
  },
  tagPillSelected: {
    backgroundColor: IOSTheme.colors.accentMuted,
  },
  tagPillText: {
    fontSize: 13,
    fontWeight: "500",
    color: IOSTheme.colors.secondaryLabel,
  },
  tagPillTextSelected: {
    color: IOSTheme.colors.accent,
    fontWeight: "600",
  },
  sectionHeader: {
    backgroundColor: IOSTheme.colors.systemBackground,
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    paddingTop: 6,
    paddingBottom: 4,
  },
  gridWrapper: {
    flex: 1,
    overflow: "hidden",
    zIndex: 0,
  },
  sectionTitle: {
    ...IOSTheme.typography.title2,
    color: IOSTheme.colors.label,
    flexShrink: 1,
  },
  sectionCount: {
    ...IOSTheme.typography.footnote,
    color: IOSTheme.colors.secondaryLabel,
    marginLeft: 8,
  },
  retryPill: {
    height: 44,
    paddingHorizontal: 28,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.accent,
    justifyContent: "center",
    alignItems: "center",
  },
  retryPillText: {
    color: IOSTheme.colors.label,
    fontSize: 16,
    fontWeight: "600",
  },
});
