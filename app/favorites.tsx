import React, { useRef, useState, useCallback } from "react";
import { View, Text, StyleSheet, ActivityIndicator } from "react-native";
import { useFocusEffect } from "expo-router";
import { Heart } from "lucide-react-native";
import { ThemedView } from "@/components/ThemedView";
import useFavoritesStore from "@/stores/favoritesStore";
import { Favorite } from "@/services/storage";
import VideoCard from "@/components/VideoCard";
import { api } from "@/services/api";
import CustomScrollView, { CustomScrollViewRenderItemInfo } from "@/components/CustomScrollView";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { getCommonResponsiveStyles } from "@/utils/ResponsiveStyles";
import ResponsiveNavigation from "@/components/navigation/ResponsiveNavigation";
import ResponsiveHeader from "@/components/navigation/ResponsiveHeader";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";
import { TvTopNav, TvTopNavHandles } from "@/components/TvTopNav";
import { useListStateStore } from "@/stores/listStateStore";
import { IOSTheme } from "@/constants/IOSTheme";

const FAVORITES_RESTORE_KEY = "favorites:list";

export default function FavoritesScreen() {
  const favorites = useFavoritesStore((s) => s.favorites);
  const loading = useFavoritesStore((s) => s.loading);
  const error = useFavoritesStore((s) => s.error);
  const fetchFavorites = useFavoritesStore((s) => s.fetchFavorites);
  const [focusRestoreSignal, setFocusRestoreSignal] = useState(0);
  const [navHandles, setNavHandles] = useState<TvTopNavHandles>({});
  const [firstCardHandle, setFirstCardHandle] = useState<number | undefined>(undefined);
  const handleFirstCardHandle = useCallback((h: number | undefined) => {
    setFirstCardHandle((prev) => (prev === h ? prev : h));
  }, []);
  const hasLoadedRef = useRef(false);

  const responsiveConfig = useResponsiveLayout();
  const commonStyles = getCommonResponsiveStyles(responsiveConfig);
  const { deviceType } = responsiveConfig;
  const tvLayout = useTvLayout();
  const isTV = deviceType === "tv";
  const isMobile = deviceType === "mobile";

  useFocusEffect(
    useCallback(() => {
      const silent = hasLoadedRef.current || useFavoritesStore.getState().favorites.length > 0;
      hasLoadedRef.current = true;
      fetchFavorites({ silent });
      setFocusRestoreSignal((s) => s + 1);
    }, [fetchFavorites])
  );

  const renderItem = useCallback(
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
    }: CustomScrollViewRenderItemInfo<Favorite & { key: string }>) => {
      const safeKey = typeof item?.key === "string" ? item.key : "";
      const [source = "", id = ""] = safeKey.split("+");
      return (
        <VideoCard
          ref={registerRef}
          id={id}
          source={source}
          title={item.title}
          sourceName={item.source_name}
          poster={item.cover}
          year={item.year}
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
        />
      );
    },
    []
  );

  const keyExtractor = useCallback((item: Favorite & { key: string }) => item.key, []);

  const hasSavedFavoriteFocus = Boolean(
    favorites.length > 0 &&
      !loading &&
      !error &&
      (() => {
        const savedKey = useListStateStore.getState().getListState(FAVORITES_RESTORE_KEY).focusedKey;
        return Boolean(savedKey && favorites.some((f) => f.key === savedKey));
      })()
  );

  const grid = (
    <CustomScrollView
      data={favorites}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      restoreKey={FAVORITES_RESTORE_KEY}
      focusRestoreSignal={focusRestoreSignal}
      topRowNextFocusUp={isTV ? navHandles.favorites ?? navHandles.active : undefined}
      onFirstItemHandle={isTV ? handleFirstCardHandle : undefined}
      preferFirstItemFocus={isTV && !hasSavedFavoriteFocus && favorites.length > 0 && !loading && !error}
      numColumns={isTV ? tvLayout.fullGrid.columns : undefined}
      itemWidth={isTV ? tvLayout.fullGrid.slotWidth : undefined}
      cardWidth={isTV ? tvLayout.fullGrid.cardWidth : undefined}
      cardHeight={isTV ? tvLayout.fullGrid.cardHeight : undefined}
      columnGap={isTV ? tvLayout.spacing.columnGap : undefined}
      rowGap={isTV ? tvLayout.spacing.rowGap : undefined}
      contentPaddingHorizontal={isTV ? tvLayout.spacing.gridPaddingH : undefined}
      contentPaddingTop={isTV ? tvLayout.spacing.gridPaddingTop + 4 : undefined}
      contentPaddingBottom={isTV ? tvLayout.spacing.gridPaddingBottom : undefined}
      loading={loading}
      error={error}
      emptyMessage="暫無收藏"
      clipOverflow={true}
    />
  );

  if (isTV) {
    const hasFocusableCard = favorites.length > 0 && !loading && !error;
    return (
      <TvSafeArea>
        <TvTopNav
          activeRoute="favorites"
          preferActiveFocus={!hasFocusableCard}
          downTargetHandle={hasFocusableCard ? firstCardHandle : undefined}
          onHandlesChange={setNavHandles}
          rightLabel={favorites.length > 0 ? `共 ${favorites.length} 部收藏` : "我的收藏"}
        />
        {grid}
      </TvSafeArea>
    );
  }

  if (isMobile) {
    return (
      <ResponsiveNavigation>
        <ResponsiveHeader
          title="我的收藏"
          subtitle={favorites.length > 0 ? `共 ${favorites.length} 部` : undefined}
        />
        <View style={mobileStyles.container}>
          {loading ? (
            <View style={mobileStyles.centerState}>
              <ActivityIndicator size="large" color={IOSTheme.colors.accent} />
            </View>
          ) : error ? (
            <View style={mobileStyles.centerState}>
              <Text style={mobileStyles.emptySubtitle}>{error}</Text>
            </View>
          ) : favorites.length === 0 ? (
            <View style={mobileStyles.centerState}>
              <Heart size={52} color={IOSTheme.colors.tertiaryLabel} strokeWidth={1.5} />
              <Text style={mobileStyles.emptyTitle}>尚無收藏</Text>
              <Text style={mobileStyles.emptySubtitle}>
                在影片詳情頁點選愛心即可加入收藏
              </Text>
            </View>
          ) : (
            grid
          )}
        </View>
      </ResponsiveNavigation>
    );
  }

  return (
    <ResponsiveNavigation>
      <ResponsiveHeader title="我的收藏" showBackButton />
      <ThemedView style={[commonStyles.container, styles.container]}>
        {grid}
      </ThemedView>
    </ResponsiveNavigation>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingTop: 0,
  },
});

const mobileStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: IOSTheme.colors.systemBackground,
  },
  centerState: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 32,
    gap: 10,
  },
  emptyTitle: {
    color: IOSTheme.colors.label,
    fontSize: IOSTheme.typography.title2.fontSize,
    fontWeight: "700",
    marginTop: 6,
  },
  emptySubtitle: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.subhead.fontSize,
    lineHeight: IOSTheme.typography.subhead.lineHeight,
    textAlign: "center",
  },
});
