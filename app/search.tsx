import React, { useState, useRef, useEffect, useCallback } from "react";
import { View, Text, TextInput, StyleSheet, Alert, Keyboard, ScrollView, TouchableOpacity, ActivityIndicator } from "react-native";
import { ThemedView } from "@/components/ThemedView";
import { ThemedText } from "@/components/ThemedText";
import VideoCard from "@/components/VideoCard";
import VideoLoadingAnimation from "@/components/VideoLoadingAnimation";
import { api, SearchResult } from "@/services/api";
import { generateSearchVariants } from "@/services/searchVariants";
import { SearchHistoryManager } from "@/services/storage";
import { Search, QrCode, X } from "lucide-react-native";
import { StyledButton } from "@/components/StyledButton";
import { useRemoteControlStore } from "@/stores/remoteControlStore";
import { RemoteControlModal } from "@/components/RemoteControlModal";
import { useSettingsStore } from "@/stores/settingsStore";
import { useFocusEffect, useRouter } from "expo-router";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import CustomScrollView, { CustomScrollViewRenderItemInfo } from "@/components/CustomScrollView";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { getCommonResponsiveStyles } from "@/utils/ResponsiveStyles";
import ResponsiveNavigation from "@/components/navigation/ResponsiveNavigation";
import ResponsiveHeader from "@/components/navigation/ResponsiveHeader";
import { DeviceUtils } from "@/utils/DeviceUtils";
import { useListStateStore } from "@/stores/listStateStore";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";
import { TvTopNav, TvTopNavHandles } from "@/components/TvTopNav";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { useSingleNodeHandle } from "@/hooks/useNodeHandles";
import Logger from '@/utils/Logger';

const logger = Logger.withTag('SearchScreen');
const SEARCH_RESTORE_KEY = "search:results";
const SEARCH_EXPAND_MAX_VARIANTS = 5;
const SEARCH_EXPAND_TIMEOUT_MS = 12_000;

function SearchScreenInner() {
  const initialSnapshot = useListStateStore.getState().searchSnapshot;
  const [keyword, setKeyword] = useState(initialSnapshot.keyword);
  const [results, setResults] = useState<SearchResult[]>(initialSnapshot.results as SearchResult[]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<"empty" | "error" | null>(null);
  const [lastSearchedTerm, setLastSearchedTerm] = useState(initialSnapshot.keyword);
  const [expandedFromTerm, setExpandedFromTerm] = useState<string | null>(null);
  const searchRequestIdRef = useRef(0);
  const [searchHistory, setSearchHistory] = useState<string[]>([]);
  const [focusRestoreSignal, setFocusRestoreSignal] = useState(0);
  const textInputRef = useRef<TextInput>(null);
  const [isInputFocused, setIsInputFocused] = useState(false);
  const [navHandles, setNavHandles] = useState<TvTopNavHandles>({});
  const [firstResultHandle, setFirstResultHandle] = useState<number | undefined>(undefined);
  const handleFirstResultHandle = useCallback((h: number | undefined) => {
    setFirstResultHandle((prev) => (prev === h ? prev : h));
  }, []);
  const showRemoteModal = useRemoteControlStore((s) => s.showModal);
  const lastMessage = useRemoteControlStore((s) => s.lastMessage);
  const targetPage = useRemoteControlStore((s) => s.targetPage);
  const clearMessage = useRemoteControlStore((s) => s.clearMessage);
  const remoteInputEnabled = useSettingsStore((s) => s.remoteInputEnabled);
  const router = useRouter();

  const responsiveConfig = useResponsiveLayout();
  const commonStyles = getCommonResponsiveStyles(responsiveConfig);
  const { deviceType, spacing } = responsiveConfig;
  const tvLayout = useTvLayout();
  const isTV = deviceType === "tv";

  const [inputHandle, inputRef] = useSingleNodeHandle({ enabled: isTV, externalRef: textInputRef });
  const [clearBtnHandle, clearBtnRef] = useSingleNodeHandle({ enabled: isTV });
  const [searchBtnHandle, searchBtnRef] = useSingleNodeHandle({ enabled: isTV });
  const [qrBtnHandle, qrBtnRef] = useSingleNodeHandle({ enabled: isTV });

  const loadSearchHistory = useCallback(async () => {
    try {
      const history = await SearchHistoryManager.get();
      if (Array.isArray(history)) {
        setSearchHistory(history);
      }
    } catch (err) {
      logger.debug("Failed to load search history:", err);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setFocusRestoreSignal((s) => s + 1);
      loadSearchHistory();
    }, [loadSearchHistory])
  );

  useEffect(() => {
    if (lastMessage && targetPage === 'search') {
      logger.debug("Received remote input:", lastMessage);
      const realMessage = lastMessage.split("_")[0];
      setKeyword(realMessage);
      handleSearch(realMessage);
      clearMessage();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastMessage, targetPage]);

  const handleSearch = async (searchText?: string) => {
    const rawTerm = typeof searchText === "string" ? searchText : keyword;
    const term = rawTerm.trim();
    if (!term) {
      Keyboard.dismiss();
      return;
    }
    if (typeof searchText === "string") {
      setKeyword(term);
    }
    setLastSearchedTerm(term);
    setExpandedFromTerm(null);
    const requestId = ++searchRequestIdRef.current;
    Keyboard.dismiss();
    setLoading(true);
    setError(null);
    setErrorKind(null);
    try {
      const response = await api.searchVideos(term);
      if (requestId !== searchRequestIdRef.current) return;
      let safeResults = Array.isArray(response?.results) ? response.results : [];
      let matchedVariant: string | null = null;

      if (safeResults.length === 0) {
        const fallbackVariants = generateSearchVariants(term, {
          maxVariants: SEARCH_EXPAND_MAX_VARIANTS,
        }).slice(1);
        const deadline = Date.now() + SEARCH_EXPAND_TIMEOUT_MS;
        for (const variant of fallbackVariants) {
          if (requestId !== searchRequestIdRef.current || Date.now() >= deadline) break;
          const variantResponse = await api.searchVideos(variant);
          if (requestId !== searchRequestIdRef.current) return;
          const variantResults = Array.isArray(variantResponse?.results)
            ? variantResponse.results
            : [];
          if (variantResults.length > 0) {
            safeResults = variantResults;
            matchedVariant = variant;
            break;
          }
        }
      }

      if (requestId !== searchRequestIdRef.current) return;

      if (safeResults.length > 0) {
        setResults(safeResults);
        setExpandedFromTerm(matchedVariant);
        useListStateStore.getState().saveSearchSnapshot(term, safeResults);
        useListStateStore.getState().clearListState(SEARCH_RESTORE_KEY);
        try {
          await SearchHistoryManager.add(term);
          setSearchHistory((prev) => [term, ...prev.filter((k) => k !== term)].slice(0, 20));
        } catch (historyErr) {
          logger.debug("Failed to save search history:", historyErr);
        }
      } else {
        setResults([]);
        setExpandedFromTerm(null);
        useListStateStore.getState().saveSearchSnapshot(term, []);
        setError("沒有找到相關內容");
        setErrorKind("empty");
      }
    } catch (err) {
      if (requestId !== searchRequestIdRef.current) return;
      setExpandedFromTerm(null);
      setError("搜尋失敗，請檢查網路後重試");
      setErrorKind("error");
      logger.info("Search failed:", err);
    } finally {
      if (requestId === searchRequestIdRef.current) {
        setLoading(false);
      }
    }
  };

  const handleClearInput = () => {
    setKeyword("");
    setError(null);
    setErrorKind(null);
    textInputRef.current?.focus();
  };

  const handleClearHistory = async () => {
    try {
      await SearchHistoryManager.clear();
      setSearchHistory([]);
    } catch (err) {
      logger.debug("Failed to clear search history:", err);
    }
  };

  const onSearchPress = () => handleSearch();

  const handleQrPress = () => {
    if (!remoteInputEnabled) {
      Alert.alert("遠端輸入未啟用", "請先在設定頁面啟用遠端輸入功能", [
        { text: "取消", style: "cancel" },
        { text: "前往設定", onPress: () => router.push("/settings") },
      ]);
      return;
    }
    showRemoteModal('search');
  };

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
    }: CustomScrollViewRenderItemInfo<SearchResult>) => (
      <VideoCard
        ref={registerRef}
        id={item?.id != null ? item.id.toString() : ""}
        source={item.source}
        title={item.title}
        poster={item.poster}
        year={item.year}
        typeName={item.type_name}
        sourceName={item.source_name}
        cardWidth={cardWidth}
        cardHeight={cardHeight}
        nextFocusUp={nextFocusUp}
        nextFocusDown={nextFocusDown}
        nextFocusLeft={nextFocusLeft}
        nextFocusRight={nextFocusRight}
        hasTVPreferredFocus={hasTVPreferredFocus}
        onFocus={onItemFocus}
        onPressBeforeNavigate={onPressBeforeNavigate}
        api={api}
      />
    ),
    []
  );

  const keyExtractor = useCallback((item: SearchResult) => `${item.source}+${item.id}`, []);

  const dynamicStyles = createResponsiveStyles(deviceType, spacing, isTV ? tvLayout.typography.body : undefined);

  const savedSearchFocusKey = useListStateStore.getState().getListState(SEARCH_RESTORE_KEY).focusedKey;
  const hasValidSavedSearchFocus = Boolean(
    savedSearchFocusKey &&
      !loading &&
      !error &&
      results.some((item) => `${item.source}+${item.id}` === savedSearchFocusKey)
  );

  const navSearchHandle = navHandles.search ?? navHandles.active;
  const searchBarDownTarget = results.length > 0 ? firstResultHandle : undefined;

  const renderSearchContent = () => (
    <>
      <View style={dynamicStyles.searchContainer}>
        <View
          style={[
            dynamicStyles.inputContainer,
            {
              borderColor: isInputFocused ? Colors.dark.focusBorder : Colors.dark.border,
            },
          ]}
        >
          <TextInput
            ref={inputRef}
            style={dynamicStyles.input}
            placeholder="搜尋電影、劇集..."
            placeholderTextColor="#888"
            value={keyword}
            onChangeText={setKeyword}
            onSubmitEditing={onSearchPress}
            onFocus={() => setIsInputFocused(true)}
            onBlur={() => setIsInputFocused(false)}
            nextFocusUp={isTV ? navSearchHandle : undefined}
            nextFocusDown={isTV ? searchBarDownTarget : undefined}
            nextFocusRight={isTV ? (keyword.length > 0 ? clearBtnHandle ?? searchBtnHandle : searchBtnHandle) : undefined}
            nextFocusLeft={isTV ? inputHandle : undefined}
            returnKeyType="search"
          />
        </View>
        {keyword.length > 0 && (
          <StyledButton
            ref={isTV ? clearBtnRef : undefined}
            style={dynamicStyles.clearButton}
            onPress={handleClearInput}
            variant="ghost"
            nextFocusUp={isTV ? navSearchHandle : undefined}
            nextFocusDown={isTV ? searchBarDownTarget : undefined}
            nextFocusLeft={isTV ? inputHandle : undefined}
            nextFocusRight={isTV ? searchBtnHandle : undefined}
            accessibilityLabel="清除輸入"
          >
            <X size={deviceType === 'mobile' ? 18 : 22} color={Colors.dark.textMuted} />
          </StyledButton>
        )}
        <StyledButton
          ref={isTV ? searchBtnRef : undefined}
          style={dynamicStyles.searchButton}
          onPress={onSearchPress}
          hasTVPreferredFocus={isTV && !hasValidSavedSearchFocus}
          nextFocusUp={isTV ? navSearchHandle : undefined}
          nextFocusDown={isTV ? searchBarDownTarget : undefined}
          nextFocusLeft={isTV ? (keyword.length > 0 ? clearBtnHandle ?? inputHandle : inputHandle) : undefined}
          nextFocusRight={isTV ? qrBtnHandle ?? searchBtnHandle : undefined}
        >
          <Search size={deviceType === 'mobile' ? 20 : 24} color="white" />
        </StyledButton>
        {deviceType !== 'mobile' && (
          <StyledButton
            ref={isTV ? qrBtnRef : undefined}
            style={dynamicStyles.qrButton}
            onPress={handleQrPress}
            nextFocusUp={isTV ? navSearchHandle : undefined}
            nextFocusDown={isTV ? searchBarDownTarget : undefined}
            nextFocusLeft={isTV ? searchBtnHandle : undefined}
            nextFocusRight={isTV ? qrBtnHandle : undefined}
          >
            <QrCode size={deviceType === 'tv' ? 24 : 20} color="white" />
          </StyledButton>
        )}
      </View>

      {searchHistory.length > 0 && !loading && (results.length === 0 || Boolean(error)) && (
        <View style={dynamicStyles.historyContainer}>
          <View style={dynamicStyles.historyHeader}>
            <ThemedText style={dynamicStyles.historyTitle}>最近搜尋</ThemedText>
            <StyledButton
              text="清除"
              onPress={handleClearHistory}
              variant="ghost"
              style={dynamicStyles.historyClearButton}
              textStyle={dynamicStyles.historyClearText}
            />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={dynamicStyles.historyList}
          >
            {searchHistory.map((item) => (
              <StyledButton
                key={item}
                text={item}
                onPress={() => handleSearch(item)}
                style={dynamicStyles.historyChip}
                textStyle={dynamicStyles.historyChipText}
              />
            ))}
          </ScrollView>
        </View>
      )}

      {loading ? (
        <VideoLoadingAnimation showProgressBar={false} />
      ) : error ? (
        <View style={[commonStyles.center, { flex: 1 }]}>
          <ThemedText
            style={[
              dynamicStyles.errorText,
              errorKind === "empty" && dynamicStyles.emptyText,
            ]}
          >
            {error}
          </ThemedText>
          {errorKind === "error" && (
            <StyledButton
              text="重試"
              variant="primary"
              onPress={() => handleSearch(lastSearchedTerm || keyword)}
              style={dynamicStyles.retryButton}
            />
          )}
        </View>
      ) : (
        <>
          {results.length > 0 && (
            <ThemedText style={dynamicStyles.resultCountText}>
              {expandedFromTerm
                ? `找到 ${results.length} 筆結果（已自動改以「${expandedFromTerm}」擴大搜尋）`
                : `找到 ${results.length} 筆結果`}
            </ThemedText>
          )}
          <CustomScrollView
            data={results}
            renderItem={renderItem}
            keyExtractor={keyExtractor}
            restoreKey={SEARCH_RESTORE_KEY}
            focusRestoreSignal={focusRestoreSignal}
            topRowNextFocusUp={isTV ? searchBtnHandle ?? inputHandle ?? navSearchHandle : undefined}
            onFirstItemHandle={isTV ? handleFirstResultHandle : undefined}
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
            emptyMessage="輸入關鍵字開始搜尋"
            clipOverflow={true}
          />
        </>
      )}
      <RemoteControlModal />
    </>
  );

  if (isTV) {
    return (
      <TvSafeArea>
        <TvTopNav
          activeRoute="search"
          downTargetHandle={searchBtnHandle ?? inputHandle}
          onHandlesChange={setNavHandles}
          rightLabel={results.length > 0 ? `找到 ${results.length} 筆結果` : "搜尋影片"}
        />
        {renderSearchContent()}
      </TvSafeArea>
    );
  }

  const isMobile = deviceType === "mobile";

  if (isMobile) {
    return (
      <ResponsiveNavigation>
        <ResponsiveHeader title="搜尋" />
        <View style={mobileSearchStyles.container}>
          {/* iOS Pill Search Bar */}
          <View style={mobileSearchStyles.searchRow}>
            <View
              style={[
                mobileSearchStyles.searchPill,
                isInputFocused && mobileSearchStyles.searchPillFocused,
              ]}
            >
              <Search size={18} color={IOSTheme.colors.secondaryLabel} strokeWidth={2} />
              <TextInput
                ref={textInputRef}
                style={mobileSearchStyles.input}
                placeholder="搜尋電影、劇集..."
                placeholderTextColor={IOSTheme.colors.secondaryLabel}
                value={keyword}
                onChangeText={setKeyword}
                onSubmitEditing={onSearchPress}
                onFocus={() => setIsInputFocused(true)}
                onBlur={() => setIsInputFocused(false)}
                returnKeyType="search"
              />
              {keyword.length > 0 && (
                <TouchableOpacity
                  onPress={handleClearInput}
                  style={mobileSearchStyles.clearTouch}
                  activeOpacity={0.7}
                  accessibilityLabel="清除輸入"
                >
                  <View style={mobileSearchStyles.clearCircle}>
                    <X size={13} color={IOSTheme.colors.label} strokeWidth={2.5} />
                  </View>
                </TouchableOpacity>
              )}
            </View>
            <TouchableOpacity
              style={mobileSearchStyles.searchAction}
              onPress={onSearchPress}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="搜尋"
            >
              <Text style={mobileSearchStyles.searchActionText}>搜尋</Text>
            </TouchableOpacity>
          </View>

          {/* 最近搜尋 Pill Chips */}
          {searchHistory.length > 0 && !loading && (results.length === 0 || Boolean(error)) && (
            <View style={mobileSearchStyles.historyContainer}>
              <View style={mobileSearchStyles.historyHeader}>
                <Text style={mobileSearchStyles.historyTitle}>最近搜尋</Text>
                <TouchableOpacity
                  onPress={handleClearHistory}
                  style={mobileSearchStyles.historyClearBtn}
                  activeOpacity={0.7}
                >
                  <Text style={mobileSearchStyles.historyClearText}>清除</Text>
                </TouchableOpacity>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={mobileSearchStyles.historyList}
              >
                {searchHistory.map((item) => (
                  <TouchableOpacity
                    key={item}
                    onPress={() => handleSearch(item)}
                    style={mobileSearchStyles.historyChip}
                    activeOpacity={0.75}
                    hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                  >
                    <Text style={mobileSearchStyles.historyChipText} numberOfLines={1}>
                      {item}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          )}

          {loading ? (
            <View style={mobileSearchStyles.centerState}>
              <ActivityIndicator size="large" color={IOSTheme.colors.accent} />
              <Text style={mobileSearchStyles.stateSubtitle}>搜尋中...</Text>
            </View>
          ) : error ? (
            <View style={mobileSearchStyles.centerState}>
              <Search size={48} color={IOSTheme.colors.tertiaryLabel} strokeWidth={1.6} />
              <Text style={mobileSearchStyles.stateTitle}>{error}</Text>
              {errorKind === "error" && (
                <TouchableOpacity
                  style={mobileSearchStyles.retryPill}
                  activeOpacity={0.8}
                  onPress={() => handleSearch(lastSearchedTerm || keyword)}
                >
                  <Text style={mobileSearchStyles.retryPillText}>重試</Text>
                </TouchableOpacity>
              )}
            </View>
          ) : results.length === 0 ? (
            <View style={mobileSearchStyles.centerState}>
              <Search size={52} color={IOSTheme.colors.tertiaryLabel} strokeWidth={1.5} />
              <Text style={mobileSearchStyles.stateTitle}>搜尋影片</Text>
              <Text style={mobileSearchStyles.stateSubtitle}>輸入電影或劇集名稱開始探索</Text>
            </View>
          ) : (
            <>
              <Text style={mobileSearchStyles.resultCount}>
                {expandedFromTerm
                  ? `找到 ${results.length} 筆結果（已自動改以「${expandedFromTerm}」擴大搜尋）`
                  : `找到 ${results.length} 筆結果`}
              </Text>
              <CustomScrollView
                data={results}
                renderItem={renderItem}
                keyExtractor={keyExtractor}
                restoreKey={SEARCH_RESTORE_KEY}
                focusRestoreSignal={focusRestoreSignal}
                loading={loading}
                error={error}
                emptyMessage="輸入關鍵字開始搜尋"
                clipOverflow={true}
              />
            </>
          )}
          <RemoteControlModal />
        </View>
      </ResponsiveNavigation>
    );
  }

  return (
    <ResponsiveNavigation>
      <ResponsiveHeader title="搜尋" showBackButton />
      <ThemedView style={[commonStyles.container, dynamicStyles.container]}>
        {renderSearchContent()}
      </ThemedView>
    </ResponsiveNavigation>
  );
}

export default function SearchScreen() {
  const router = useRouter();
  return (
    <AppErrorBoundary scope="search" onGoHome={() => router.replace("/")}>
      <SearchScreenInner />
    </AppErrorBoundary>
  );
}

const createResponsiveStyles = (deviceType: string, spacing: number, tvBodyFontSize?: number) => {
  const isMobile = deviceType === 'mobile';
  const isTV = deviceType === 'tv';
  const minTouchTarget = DeviceUtils.getMinTouchTargetSize();

  return StyleSheet.create({
    container: {
      flex: 1,
      paddingTop: 0,
    },
    searchContainer: {
      flexDirection: "row",
      paddingHorizontal: isTV ? 4 : spacing,
      marginBottom: isTV ? 12 : spacing,
      alignItems: "center",
      paddingTop: isMobile ? spacing / 2 : 0,
      gap: isTV ? 10 : 0,
    },
    inputContainer: {
      flex: 1,
      height: isMobile ? minTouchTarget : isTV ? 54 : 50,
      backgroundColor: Colors.dark.surface,
      borderRadius: 10,
      marginRight: isTV ? 0 : spacing / 2,
      borderWidth: 2.5,
      borderColor: Colors.dark.border,
      justifyContent: "center",
    },
    input: {
      flex: 1,
      paddingHorizontal: spacing,
      color: Colors.dark.text,
      fontSize: isMobile ? 16 : isTV ? (tvBodyFontSize ?? 18) : 18,
    },
    searchButton: {
      width: isMobile ? minTouchTarget : 54,
      height: isMobile ? minTouchTarget : 54,
      justifyContent: "center",
      alignItems: "center",
      borderRadius: 10,
      marginRight: isTV ? 0 : deviceType !== 'mobile' ? spacing / 2 : 0,
    },
    clearButton: {
      width: isMobile ? minTouchTarget : 50,
      height: isMobile ? minTouchTarget : 50,
      justifyContent: "center",
      alignItems: "center",
      borderRadius: 10,
      marginRight: isTV ? 0 : spacing / 2,
    },
    qrButton: {
      width: isMobile ? minTouchTarget : 54,
      height: isMobile ? minTouchTarget : 54,
      justifyContent: "center",
      alignItems: "center",
      borderRadius: 10,
    },
    historyContainer: {
      paddingHorizontal: isTV ? 4 : spacing,
      marginBottom: isTV ? 10 : spacing / 2,
    },
    historyHeader: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      marginBottom: 6,
    },
    historyTitle: {
      color: Colors.dark.textMuted,
      fontSize: isMobile ? 14 : 16,
      fontWeight: "600",
    },
    historyClearButton: {
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    historyClearText: {
      color: Colors.dark.textMuted,
      fontSize: isMobile ? 13 : 14,
    },
    historyList: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 6,
      paddingHorizontal: 2,
    },
    historyChip: {
      paddingVertical: 4,
    },
    historyChipText: {
      fontSize: isMobile ? 13 : 15,
    },
    resultCountText: {
      color: Colors.dark.textMuted,
      fontSize: isMobile ? 13 : 15,
      paddingHorizontal: isTV ? 12 : spacing,
      marginBottom: 4,
    },
    errorText: {
      color: "#FBBF24",
      fontSize: isMobile ? 15 : 18,
      textAlign: "center",
      marginBottom: 16,
    },
    emptyText: {
      color: Colors.dark.textMuted,
    },
    retryButton: {
      minWidth: 120,
    },
  });
};

const mobileSearchStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: IOSTheme.colors.systemBackground,
  },
  searchRow: {
    backgroundColor: IOSTheme.colors.systemBackground,
    zIndex: 5,
    elevation: 2,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    paddingTop: 12,
    paddingBottom: 10,
    gap: 10,
  },
  searchPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    height: IOSTheme.spacing.minTouchTarget,
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderRadius: IOSTheme.radii.pill,
    paddingLeft: 14,
    paddingRight: 4,
    borderWidth: 1,
    borderColor: "transparent",
    gap: 8,
  },
  searchPillFocused: {
    borderColor: "rgba(10, 132, 255, 0.65)",
  },
  input: {
    flex: 1,
    color: IOSTheme.colors.label,
    fontSize: 16,
    paddingVertical: 0,
  },
  clearTouch: {
    width: 36,
    height: 36,
    justifyContent: "center",
    alignItems: "center",
  },
  clearCircle: {
    width: 22,
    height: 22,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.tertiaryBackground,
    justifyContent: "center",
    alignItems: "center",
  },
  searchAction: {
    minHeight: IOSTheme.spacing.minTouchTarget,
    paddingHorizontal: 6,
    justifyContent: "center",
    alignItems: "center",
  },
  searchActionText: {
    color: IOSTheme.colors.accent,
    fontSize: IOSTheme.typography.headline.fontSize,
    fontWeight: "600",
  },
  historyContainer: {
    marginBottom: 8,
  },
  historyHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    marginBottom: 6,
  },
  historyTitle: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.footnote.fontSize,
    fontWeight: "600",
  },
  historyClearBtn: {
    minHeight: 32,
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  historyClearText: {
    color: IOSTheme.colors.accent,
    fontSize: IOSTheme.typography.footnote.fontSize,
    fontWeight: "500",
  },
  historyList: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    gap: 8,
  },
  historyChip: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.secondaryBackground,
    justifyContent: "center",
    alignItems: "center",
  },
  historyChipText: {
    color: IOSTheme.colors.label,
    fontSize: 14,
    fontWeight: "500",
  },
  resultCount: {
    backgroundColor: IOSTheme.colors.systemBackground,
    zIndex: 5,
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.footnote.fontSize,
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    paddingTop: 2,
    paddingBottom: 4,
  },
  centerState: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 32,
    gap: 10,
  },
  stateTitle: {
    color: IOSTheme.colors.label,
    fontSize: IOSTheme.typography.title2.fontSize,
    fontWeight: "700",
    textAlign: "center",
    marginTop: 4,
  },
  stateSubtitle: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.subhead.fontSize,
    textAlign: "center",
  },
  retryPill: {
    marginTop: 8,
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
