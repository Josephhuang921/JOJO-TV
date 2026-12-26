import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Text, StyleSheet, Image, ScrollView, ActivityIndicator, TouchableOpacity, TextStyle, ViewStyle } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Play, ArrowLeft, Check } from "lucide-react-native";
import { LinearGradient } from "expo-linear-gradient";
import { useSingleNodeHandle } from "@/hooks/useNodeHandles";
import { ThemedView } from "@/components/ThemedView";
import { ThemedText } from "@/components/ThemedText";
import { StyledButton } from "@/components/StyledButton";
import VideoLoadingAnimation from "@/components/VideoLoadingAnimation";
import useDetailStore, {
  SearchResultWithResolution,
  getSourceFailureStatus,
} from "@/stores/detailStore";
import { FontAwesome } from "@expo/vector-icons";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { getCommonResponsiveStyles } from "@/utils/ResponsiveStyles";
import ResponsiveNavigation from "@/components/navigation/ResponsiveNavigation";
import ResponsiveHeader from "@/components/navigation/ResponsiveHeader";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { PlayRecord, PlayRecordManager } from "@/services/storage";

const DETAIL_EPISODE_GROUP_SIZE = 30;

interface TvEpisodeButtonProps {
  index: number;
  isLastWatched: boolean;
  resumePositionMs?: number;
  fontSize: number;
  lineHeight: number;
  onPlay: (episodeIndex: number, resumePositionMs?: number) => void;
}

const TvEpisodeButton = React.memo<TvEpisodeButtonProps>(
  ({ index, isLastWatched, resumePositionMs, fontSize, lineHeight, onPlay }) => {
    const handlePress = useCallback(() => {
      onPlay(index, isLastWatched ? resumePositionMs : undefined);
    }, [onPlay, index, isLastWatched, resumePositionMs]);

    const textStyle = useMemo<TextStyle>(
      () => ({
        fontSize,
        lineHeight,
        color: isLastWatched ? "#FFFFFF" : Colors.dark.text,
      }),
      [fontSize, lineHeight, isLastWatched]
    );

    return (
      <StyledButton
        isSelected={isLastWatched}
        style={tvStyles.episodeButton}
        onPress={handlePress}
        text={isLastWatched ? `第 ${index + 1} 集 · 上次` : `第 ${index + 1} 集`}
        textStyle={textStyle}
      />
    );
  }
);
TvEpisodeButton.displayName = "TvEpisodeButton";

interface MobileEpisodePillProps {
  index: number;
  isLastWatched: boolean;
  resumePositionMs?: number;
  onPlay: (episodeIndex: number, resumePositionMs?: number) => void;
}

const MobileEpisodePill = React.memo<MobileEpisodePillProps>(
  ({ index, isLastWatched, resumePositionMs, onPlay }) => {
    const handlePress = useCallback(() => {
      onPlay(index, isLastWatched ? resumePositionMs : undefined);
    }, [onPlay, index, isLastWatched, resumePositionMs]);

    return (
      <TouchableOpacity
        style={[
          mobileDetailStyles.episodePill,
          isLastWatched && mobileDetailStyles.episodePillSelected,
        ]}
        onPress={handlePress}
        activeOpacity={0.75}
        accessibilityRole="button"
      >
        <Text
          style={[
            mobileDetailStyles.episodePillText,
            isLastWatched && mobileDetailStyles.episodePillTextSelected,
          ]}
          numberOfLines={1}
        >
          {isLastWatched ? `第 ${index + 1} 集 · 上次` : `第 ${index + 1} 集`}
        </Text>
      </TouchableOpacity>
    );
  }
);
MobileEpisodePill.displayName = "MobileEpisodePill";

interface TabletEpisodeButtonProps {
  index: number;
  buttonStyle: ViewStyle;
  textStyle: TextStyle;
  onPlay: (episodeIndex: number) => void;
}

const TabletEpisodeButton = React.memo<TabletEpisodeButtonProps>(
  ({ index, buttonStyle, textStyle, onPlay }) => {
    const handlePress = useCallback(() => {
      onPlay(index);
    }, [onPlay, index]);

    return (
      <StyledButton
        style={buttonStyle}
        onPress={handlePress}
        text={`第 ${index + 1} 集`}
        textStyle={textStyle}
      />
    );
  }
);
TabletEpisodeButton.displayName = "TabletEpisodeButton";

function DetailScreenInner() {
  const { q, source, id } = useLocalSearchParams<{ q: string; source?: string; id?: string }>();
  const router = useRouter();

  const responsiveConfig = useResponsiveLayout();
  const commonStyles = getCommonResponsiveStyles(responsiveConfig);
  const { deviceType, spacing } = responsiveConfig;
  const tvLayout = useTvLayout();
  const isTV = deviceType === "tv";
  const [backHandle, backBtnRef] = useSingleNodeHandle({ enabled: isTV });
  const [primaryActionHandle, primaryActionRef] = useSingleNodeHandle({ enabled: isTV });
  const [playRecordState, setPlayRecordState] = useState<{
    ownerKey: string;
    record: PlayRecord;
  } | null>(null);
  const [selectedEpisodeGroup, setSelectedEpisodeGroup] = useState(0);
  const [failedPosterUri, setFailedPosterUri] = useState<string | null>(null);

  const detail = useDetailStore((s) => s.detail);
  const searchResults = useDetailStore((s) => s.searchResults);
  const loading = useDetailStore((s) => s.loading);
  const error = useDetailStore((s) => s.error);
  const allSourcesLoaded = useDetailStore((s) => s.allSourcesLoaded);
  const init = useDetailStore((s) => s.init);
  const setDetail = useDetailStore((s) => s.setDetail);
  const abort = useDetailStore((s) => s.abort);
  const isFavorited = useDetailStore((s) => s.isFavorited);
  const toggleFavorite = useDetailStore((s) => s.toggleFavorite);
  const failedSources = useDetailStore((s) => s.failedSources);
  const failedSourceDetails = useDetailStore((s) => s.failedSourceDetails);

  const handleRetry = useCallback(() => {
    if (q) {
      setPlayRecordState(null);
      setSelectedEpisodeGroup(0);
      init(q, source, id);
    }
  }, [q, source, id, init]);

  const detailOwnerKey =
    detail?.source && detail.id != null ? `${detail.source}+${detail.id.toString()}` : "";

  const handleSelectSource = useCallback(
    (item: SearchResultWithResolution) => {
      // Clear previous source's playRecord immediately so it never leaks to the newly selected source
      setPlayRecordState(null);
      setSelectedEpisodeGroup(0);
      setDetail(item);
    },
    [setDetail]
  );

  useEffect(() => {
    if (q) {
      setPlayRecordState(null);
      setSelectedEpisodeGroup(0);
      init(q, source, id);
    }
    return () => {
      abort();
    };
  }, [abort, init, q, source, id]);

  useEffect(() => {
    let active = true;
    // Immediately clear stale playRecord on source/id change before async lookup completes
    setPlayRecordState(null);
    const loadRecord = async () => {
      if (!detail?.source || detail.id == null) {
        return;
      }
      const ownerKey = `${detail.source}+${detail.id.toString()}`;
      try {
        const record = await PlayRecordManager.get(detail.source, detail.id.toString());
        if (active) {
          setPlayRecordState(record ? { ownerKey, record } : null);
        }
      } catch {
        if (active) setPlayRecordState(null);
      }
    };
    loadRecord();
    return () => {
      active = false;
    };
  }, [detail?.source, detail?.id]);

  const playRecord =
    playRecordState && playRecordState.ownerKey === detailOwnerKey ? playRecordState.record : null;

  const posterUri = detail?.poster?.trim() || "";
  const isPosterFailed = Boolean(posterUri && failedPosterUri === posterUri);

  const totalEpisodes = Array.isArray(detail?.episodes) ? detail.episodes.length : 0;

  const lastWatchedEpisodeIndex =
    detail &&
    playRecord &&
    typeof playRecord.index === "number" &&
    playRecord.index >= 1 &&
    playRecord.index <= totalEpisodes
      ? playRecord.index - 1
      : null;

  const episodeGroupCount = Math.max(1, Math.ceil(totalEpisodes / DETAIL_EPISODE_GROUP_SIZE));
  const clampedEpisodeGroup = Math.min(selectedEpisodeGroup, episodeGroupCount - 1);
  const groupStartIndex = clampedEpisodeGroup * DETAIL_EPISODE_GROUP_SIZE;
  const groupEndIndex = Math.min(totalEpisodes, groupStartIndex + DETAIL_EPISODE_GROUP_SIZE);

  // Auto-select the episode group containing lastWatchedEpisodeIndex when record/source loads
  useEffect(() => {
    if (lastWatchedEpisodeIndex !== null) {
      setSelectedEpisodeGroup(Math.floor(lastWatchedEpisodeIndex / DETAIL_EPISODE_GROUP_SIZE));
    } else {
      setSelectedEpisodeGroup(0);
    }
  }, [detailOwnerKey, lastWatchedEpisodeIndex]);

  const visibleEpisodeIndices = useMemo(() => {
    const indices: number[] = [];
    for (let i = groupStartIndex; i < groupEndIndex; i++) {
      indices.push(i);
    }
    return indices;
  }, [groupStartIndex, groupEndIndex]);

  const resumePositionMs = (playRecord?.play_time || 0) * 1000;

  const handlePlay = useCallback(
    (episodeIndex: number, resumeMs?: number) => {
      if (!detail || detail.id == null) return;
      abort();
      router.push({
        pathname: "/play",
        params: {
          q: detail.title,
          source: detail.source,
          id: detail.id.toString(),
          episodeIndex: episodeIndex.toString(),
          ...(resumeMs && resumeMs > 0 ? { position: Math.round(resumeMs).toString() } : {}),
        },
      });
    },
    [detail, abort, router]
  );

  if (loading) {
    if (deviceType === "mobile") {
      return (
        <ResponsiveNavigation>
          <ResponsiveHeader title="詳情" showBackButton />
          <View style={mobileDetailStyles.centerState}>
            <ActivityIndicator size="large" color={IOSTheme.colors.accent} />
          </View>
        </ResponsiveNavigation>
      );
    }
    return <VideoLoadingAnimation showProgressBar={false} />;
  }

  if (error) {
    if (deviceType === "mobile") {
      return (
        <ResponsiveNavigation>
          <ResponsiveHeader title="詳情" showBackButton />
          <View style={mobileDetailStyles.centerState}>
            <Text style={mobileDetailStyles.errorText}>{error}</Text>
            {q ? (
              <TouchableOpacity
                style={mobileDetailStyles.retryButton}
                activeOpacity={0.8}
                onPress={handleRetry}
                accessibilityRole="button"
              >
                <Text style={mobileDetailStyles.retryButtonText}>重試</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </ResponsiveNavigation>
      );
    }
    const content = (
      <ThemedView style={[commonStyles.center, { flex: 1, paddingHorizontal: 24 }]}>
        <ThemedText
          type="subtitle"
          style={[commonStyles.textMedium, { textAlign: "center", marginBottom: 20 }]}
        >
          {error}
        </ThemedText>
        <View style={tvStyles.errorActions}>
          {q ? (
            <StyledButton
              text="重試"
              variant="primary"
              hasTVPreferredFocus={isTV}
              onPress={handleRetry}
              style={tvStyles.errorActionButton}
            />
          ) : null}
          {isTV && (
            <StyledButton
              text="返回"
              hasTVPreferredFocus={!q}
              onPress={() => router.back()}
              style={tvStyles.errorActionButton}
            />
          )}
        </View>
      </ThemedView>
    );

    if (isTV) {
      return <TvSafeArea>{content}</TvSafeArea>;
    }

    return (
      <ResponsiveNavigation>
        <ResponsiveHeader title="詳情" showBackButton />
        {content}
      </ResponsiveNavigation>
    );
  }

  if (!detail) {
    if (deviceType === "mobile") {
      return (
        <ResponsiveNavigation>
          <ResponsiveHeader title="詳情" showBackButton />
          <View style={mobileDetailStyles.centerState}>
            <Text style={mobileDetailStyles.errorText}>未找到詳情資訊</Text>
          </View>
        </ResponsiveNavigation>
      );
    }
    const content = (
      <ThemedView style={[commonStyles.center, { flex: 1 }]}>
        <ThemedText type="subtitle" style={{ marginBottom: 16 }}>
          未找到詳情資訊
        </ThemedText>
        {isTV && <StyledButton text="返回" variant="primary" hasTVPreferredFocus onPress={() => router.back()} />}
      </ThemedView>
    );

    if (isTV) {
      return <TvSafeArea>{content}</TvSafeArea>;
    }

    return (
      <ResponsiveNavigation>
        <ResponsiveHeader title="詳情" showBackButton />
        {content}
      </ResponsiveNavigation>
    );
  }

  // ==================== TV 10-foot Layout ====================
  if (isTV) {
    const posterW = Math.round(Math.min(260, Math.max(160, tvLayout.margins.contentWidth * 0.16)));
    const posterH = Math.round(posterW * 1.5);
    const metaItems = Array.from(
      new Set(
        [
          detail.year,
          detail.type_name,
          detail.class,
          detail.resolution,
          detail.source_name,
        ].filter(Boolean) as string[]
      )
    );

    const showPosterBg = Boolean(posterUri && !isPosterFailed);

    return (
      <TvSafeArea>
        {/* 效能考量：blurRadius 在低階 Android TV 機上盒具合成成本，
            僅於詳情頁渲染單張靜態海報，不套用動畫或列表項目；缺 URL 或載入失敗時不渲染。 */}
        {showPosterBg && (
          <View
            style={tvStyles.posterBgLayer}
            pointerEvents="none"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
          >
            <Image
              source={{ uri: posterUri }}
              style={tvStyles.posterBgImage}
              resizeMode="cover"
              resizeMethod="resize"
              blurRadius={24}
              fadeDuration={0}
              onError={() => setFailedPosterUri(posterUri)}
            />
            <LinearGradient
              colors={[
                "rgba(18, 20, 23, 0.22)",
                "rgba(18, 20, 23, 0.68)",
                "rgba(18, 20, 23, 0.96)",
                Colors.dark.background,
              ]}
              locations={[0, 0.35, 0.72, 1]}
              style={StyleSheet.absoluteFillObject}
            />
          </View>
        )}
        <View style={tvStyles.topBar}>
          <StyledButton
            ref={backBtnRef}
            variant="ghost"
            onPress={() => router.back()}
            nextFocusDown={primaryActionHandle}
            style={tvStyles.backButton}
          >
            <ArrowLeft size={18} color={Colors.dark.text} />
            <Text
              style={[
                tvStyles.actionText,
                { fontSize: tvLayout.typography.tag, lineHeight: tvLayout.typography.tagLineHeight },
              ]}
            >
              返回
            </Text>
          </StyledButton>
        </View>
        <ScrollView
          style={tvStyles.scroll}
          contentContainerStyle={[tvStyles.scrollContent, { gap: tvLayout.spacing.sectionGap }]}
          showsVerticalScrollIndicator={false}
        >
          {/* 上方左右分區：左海報、右資訊 */}
          <View style={[tvStyles.topRow, { gap: Math.round(tvLayout.spacing.scale * 28) }]}>
            {posterUri && !isPosterFailed ? (
              <Image
                source={{ uri: posterUri }}
                style={[tvStyles.poster, { width: posterW, height: posterH }]}
                resizeMode="cover"
                onError={() => setFailedPosterUri(posterUri)}
              />
            ) : (
              <View
                style={[
                  tvStyles.poster,
                  tvStyles.posterPlaceholder,
                  { width: posterW, height: posterH },
                ]}
              >
                <Text
                  style={[
                    tvStyles.posterPlaceholderText,
                    {
                      fontSize: tvLayout.typography.body,
                      lineHeight: tvLayout.typography.bodyLineHeight,
                    },
                  ]}
                  numberOfLines={4}
                  ellipsizeMode="tail"
                >
                  {detail.title}
                </Text>
              </View>
            )}
            <View style={tvStyles.infoCol}>
              <Text
                style={[
                  tvStyles.title,
                  {
                    fontSize: tvLayout.typography.pageTitle,
                    lineHeight: tvLayout.typography.pageTitleLineHeight,
                  },
                ]}
                numberOfLines={3}
              >
                {detail.title}
              </Text>

              {metaItems.length > 0 && (
                <View style={tvStyles.metaRow}>
                  {metaItems.map((item, idx) => (
                    <View key={`${item}-${idx}`} style={tvStyles.metaChip}>
                      <Text
                        style={[
                          tvStyles.metaChipText,
                          {
                            fontSize: tvLayout.typography.cardMeta,
                            lineHeight: tvLayout.typography.cardMetaLineHeight,
                          },
                        ]}
                      >
                        {item}
                      </Text>
                    </View>
                  ))}
                </View>
              )}

              <View style={tvStyles.actionRow}>
                {detail.episodes.length > 0 && (
                  <StyledButton
                    ref={primaryActionRef}
                    variant="primary"
                    hasTVPreferredFocus
                    nextFocusUp={backHandle}
                    onPress={() =>
                      lastWatchedEpisodeIndex !== null
                        ? handlePlay(lastWatchedEpisodeIndex, (playRecord?.play_time || 0) * 1000)
                        : handlePlay(0)
                    }
                    style={tvStyles.primaryAction}
                  >
                    <Play size={18} color="#FFFFFF" fill="#FFFFFF" />
                    <Text
                      style={[
                        tvStyles.actionText,
                        { fontSize: tvLayout.typography.body, lineHeight: tvLayout.typography.bodyLineHeight },
                      ]}
                    >
                      {lastWatchedEpisodeIndex !== null
                        ? `續播第 ${lastWatchedEpisodeIndex + 1} 集`
                        : "立即播放"}
                    </Text>
                  </StyledButton>
                )}

                <StyledButton
                  ref={detail.episodes.length === 0 ? primaryActionRef : undefined}
                  hasTVPreferredFocus={detail.episodes.length === 0}
                  nextFocusUp={backHandle}
                  onPress={toggleFavorite}
                  variant="default"
                  style={tvStyles.secondaryAction}
                >
                  <FontAwesome
                    name={isFavorited ? "heart" : "heart-o"}
                    size={18}
                    color={isFavorited ? "#FBBF24" : Colors.dark.text}
                  />
                  <Text
                    style={[
                      tvStyles.actionText,
                      { fontSize: tvLayout.typography.body, lineHeight: tvLayout.typography.bodyLineHeight },
                    ]}
                  >
                    {isFavorited ? "已收藏" : "加入收藏"}
                  </Text>
                </StyledButton>
              </View>

              {detail.desc ? (
                <Text
                  style={[
                    tvStyles.description,
                    {
                      fontSize: tvLayout.typography.body,
                      lineHeight: tvLayout.typography.bodyLineHeight,
                    },
                  ]}
                >
                  {detail.desc}
                </Text>
              ) : null}
            </View>
          </View>

          {/* 播放源 */}
          <View style={tvStyles.section}>
            <View style={tvStyles.sectionHeader}>
              <Text
                style={[
                  tvStyles.sectionTitle,
                  {
                    fontSize: tvLayout.typography.sectionTitle,
                    lineHeight: tvLayout.typography.sectionTitleLineHeight,
                  },
                ]}
              >
                選擇播放源（共 {searchResults.length} 個）
              </Text>
              {!allSourcesLoaded && <ActivityIndicator color={Colors.dark.primary} style={{ marginLeft: 10 }} />}
            </View>
            <View style={tvStyles.wrapGrid}>
              {searchResults.map((item, index) => {
                const isSelected = detail?.source === item.source;
                const failureStatus = getSourceFailureStatus(
                  item.source,
                  failedSources,
                  failedSourceDetails
                );
                const failureLabel =
                  failureStatus === "active"
                    ? "失效"
                    : failureStatus === "stale"
                    ? "曾失敗"
                    : null;
                return (
                  <StyledButton
                    key={`${item.source}-${index}`}
                    onPress={() => handleSelectSource(item)}
                    isSelected={isSelected}
                    style={[
                      tvStyles.sourceButton,
                      failureStatus === "active" && tvStyles.sourceButtonFailed,
                    ]}
                  >
                    <ThemedText
                      style={[
                        tvStyles.sourceButtonText,
                        { fontSize: tvLayout.typography.tag, lineHeight: tvLayout.typography.tagLineHeight },
                      ]}
                    >
                      {item.source_name}
                    </ThemedText>
                    {item.episodes.length > 1 && (
                      <View style={[tvStyles.badge, isSelected && tvStyles.selectedBadge]}>
                        <Text style={[tvStyles.badgeText, { fontSize: tvLayout.typography.cardMeta }]}>
                          {item.episodes.length > 99 ? "99+" : `${item.episodes.length}`} 集
                        </Text>
                      </View>
                    )}
                    {item.resolution && (
                      <View style={[tvStyles.badge, tvStyles.resBadge]}>
                        <Text style={[tvStyles.badgeText, { fontSize: tvLayout.typography.cardMeta }]}>
                          {item.resolution}
                        </Text>
                      </View>
                    )}
                    {failureLabel && (
                      <View
                        style={[
                          tvStyles.badge,
                          failureStatus === "active"
                            ? tvStyles.failedBadge
                            : tvStyles.staleFailedBadge,
                        ]}
                      >
                        <Text style={[tvStyles.badgeText, { fontSize: tvLayout.typography.cardMeta }]}>
                          {failureLabel}
                        </Text>
                      </View>
                    )}
                  </StyledButton>
                );
              })}
            </View>
          </View>

          {/* 選集格狀列表（超過 30 集自動分組 + memo 化按鈕） */}
          <View style={tvStyles.section}>
            <Text
              style={[
                tvStyles.sectionTitle,
                {
                  fontSize: tvLayout.typography.sectionTitle,
                  lineHeight: tvLayout.typography.sectionTitleLineHeight,
                },
              ]}
            >
              選集列表（{detail.episodes.length} 集）
            </Text>
            {episodeGroupCount > 1 && (
              <View style={tvStyles.wrapGrid}>
                {Array.from({ length: episodeGroupCount }, (_, gIdx) => {
                  const start = gIdx * DETAIL_EPISODE_GROUP_SIZE + 1;
                  const end = Math.min((gIdx + 1) * DETAIL_EPISODE_GROUP_SIZE, totalEpisodes);
                  return (
                    <StyledButton
                      key={`tv-ep-group-${gIdx}`}
                      isSelected={clampedEpisodeGroup === gIdx}
                      onPress={() => setSelectedEpisodeGroup(gIdx)}
                      text={`${start}-${end}`}
                      style={tvStyles.episodeGroupButton}
                      textStyle={{
                        fontSize: tvLayout.typography.cardMeta,
                        lineHeight: tvLayout.typography.cardMetaLineHeight,
                      }}
                    />
                  );
                })}
              </View>
            )}
            <View style={tvStyles.wrapGrid}>
              {visibleEpisodeIndices.map((index) => (
                <TvEpisodeButton
                  key={index}
                  index={index}
                  isLastWatched={lastWatchedEpisodeIndex === index}
                  resumePositionMs={resumePositionMs}
                  fontSize={tvLayout.typography.tag}
                  lineHeight={tvLayout.typography.tagLineHeight}
                  onPlay={handlePlay}
                />
              ))}
            </View>
          </View>
        </ScrollView>
      </TvSafeArea>
    );
  }

  // ==================== iOS Mobile Layout ====================
  if (deviceType === "mobile") {
    const metaItems = Array.from(
      new Set(
        [detail.year, detail.type_name, detail.class, detail.resolution].filter(Boolean) as string[]
      )
    );

    return (
      <ResponsiveNavigation>
        <ResponsiveHeader title={detail?.title || "詳情"} showBackButton />
        <ScrollView
          style={mobileDetailStyles.scroll}
          contentContainerStyle={mobileDetailStyles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Hero: 2:3 圓角海報 + 資訊與收藏 */}
          <View style={mobileDetailStyles.heroRow}>
            {posterUri && !isPosterFailed ? (
              <Image
                source={{ uri: posterUri }}
                style={mobileDetailStyles.poster}
                resizeMode="cover"
                onError={() => setFailedPosterUri(posterUri)}
              />
            ) : (
              <View style={[mobileDetailStyles.poster, tvStyles.posterPlaceholder]}>
                <Text
                  style={[tvStyles.posterPlaceholderText, { fontSize: 14, lineHeight: 20 }]}
                  numberOfLines={4}
                  ellipsizeMode="tail"
                >
                  {detail.title}
                </Text>
              </View>
            )}
            <View style={mobileDetailStyles.heroInfo}>
              <Text style={mobileDetailStyles.title} numberOfLines={3}>
                {detail.title}
              </Text>
              {metaItems.length > 0 && (
                <View style={mobileDetailStyles.metaRow}>
                  {metaItems.map((item, idx) => (
                    <View key={`${item}-${idx}`} style={mobileDetailStyles.metaChip}>
                      <Text style={mobileDetailStyles.metaChipText}>{item}</Text>
                    </View>
                  ))}
                </View>
              )}
              {detail.source_name ? (
                <Text style={mobileDetailStyles.sourceHint} numberOfLines={1}>
                  目前來源：{detail.source_name}
                </Text>
              ) : null}
              <TouchableOpacity
                onPress={toggleFavorite}
                style={[
                  mobileDetailStyles.favoriteBtn,
                  isFavorited && mobileDetailStyles.favoriteBtnActive,
                ]}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel={isFavorited ? "取消收藏" : "加入收藏"}
              >
                <FontAwesome
                  name={isFavorited ? "heart" : "heart-o"}
                  size={18}
                  color={isFavorited ? IOSTheme.colors.destructive : IOSTheme.colors.label}
                />
                <Text
                  style={[
                    mobileDetailStyles.favoriteBtnText,
                    isFavorited && { color: IOSTheme.colors.destructive },
                  ]}
                >
                  {isFavorited ? "已收藏" : "收藏"}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* 全寬藍色 pill 播放按鈕 */}
          {totalEpisodes > 0 && (
            <TouchableOpacity
              testID="mobile-play-button"
              style={mobileDetailStyles.playButton}
              activeOpacity={0.82}
              onPress={() =>
                lastWatchedEpisodeIndex !== null
                  ? handlePlay(lastWatchedEpisodeIndex, (playRecord?.play_time || 0) * 1000)
                  : handlePlay(0)
              }
              accessibilityRole="button"
            >
              <Play size={18} color={IOSTheme.colors.label} fill={IOSTheme.colors.label} />
              <Text style={mobileDetailStyles.playButtonText}>
                {lastWatchedEpisodeIndex !== null
                  ? `續播第 ${lastWatchedEpisodeIndex + 1} 集`
                  : "立即播放"}
              </Text>
            </TouchableOpacity>
          )}

          {/* 選集 Pill Chips（置於播放鈕正下方，超過 30 集自動分組 + memo 化按鈕） */}
          <View testID="mobile-episodes-section" style={mobileDetailStyles.section}>
            <Text style={mobileDetailStyles.sectionHeader}>
              選集（{totalEpisodes} 集）
            </Text>
            {totalEpisodes === 0 ? (
              <View testID="mobile-empty-episodes" style={mobileDetailStyles.emptyEpisodesCard}>
                <Text style={mobileDetailStyles.emptyEpisodesText}>
                  此來源暫無集數，請換播放源或重試
                </Text>
                {q ? (
                  <TouchableOpacity
                    testID="mobile-empty-episodes-retry"
                    style={mobileDetailStyles.emptyRetryButton}
                    activeOpacity={0.8}
                    onPress={handleRetry}
                    accessibilityRole="button"
                    accessibilityLabel="重試載入集數"
                  >
                    <Text style={mobileDetailStyles.emptyRetryButtonText}>重試</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : (
              <>
                {episodeGroupCount > 1 && (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={mobileDetailStyles.episodeGroupRow}
                  >
                    {Array.from({ length: episodeGroupCount }, (_, gIdx) => {
                      const start = gIdx * DETAIL_EPISODE_GROUP_SIZE + 1;
                      const end = Math.min((gIdx + 1) * DETAIL_EPISODE_GROUP_SIZE, totalEpisodes);
                      const isActiveGroup = clampedEpisodeGroup === gIdx;
                      return (
                        <TouchableOpacity
                          key={`mob-ep-group-${gIdx}`}
                          style={[
                            mobileDetailStyles.episodeGroupPill,
                            isActiveGroup && mobileDetailStyles.episodeGroupPillSelected,
                          ]}
                          onPress={() => setSelectedEpisodeGroup(gIdx)}
                          activeOpacity={0.75}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isActiveGroup }}
                        >
                          <Text
                            style={[
                              mobileDetailStyles.episodeGroupPillText,
                              isActiveGroup && mobileDetailStyles.episodeGroupPillTextSelected,
                            ]}
                          >
                            {start}-{end}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                )}
                <View style={mobileDetailStyles.episodeGrid}>
                  {visibleEpisodeIndices.map((index) => (
                    <MobileEpisodePill
                      key={index}
                      index={index}
                      isLastWatched={lastWatchedEpisodeIndex === index}
                      resumePositionMs={resumePositionMs}
                      onPlay={handlePlay}
                    />
                  ))}
                </View>
              </>
            )}
          </View>

          {/* 簡介 */}
          {detail.desc ? (
            <View testID="mobile-description-section" style={mobileDetailStyles.section}>
              <Text style={mobileDetailStyles.sectionHeader}>簡介</Text>
              <View style={mobileDetailStyles.groupedCard}>
                <Text style={mobileDetailStyles.description}>{detail.desc}</Text>
              </View>
            </View>
          ) : null}

          {/* 播放源（iOS Grouped List） */}
          <View testID="mobile-sources-section" style={mobileDetailStyles.section}>
            <View style={mobileDetailStyles.sectionHeaderRow}>
              <Text style={mobileDetailStyles.sectionHeader}>
                播放源（{searchResults.length}）
              </Text>
              {!allSourcesLoaded && (
                <ActivityIndicator size="small" color={IOSTheme.colors.accent} />
              )}
            </View>
            <View style={mobileDetailStyles.groupedCardPlain}>
              {searchResults.map((item, index) => {
                const isSelected = detail?.source === item.source;
                const isLast = index === searchResults.length - 1;
                const failureStatus = getSourceFailureStatus(
                  item.source,
                  failedSources,
                  failedSourceDetails
                );
                const failureLabel =
                  failureStatus === "active"
                    ? "失效"
                    : failureStatus === "stale"
                    ? "曾失敗"
                    : null;
                return (
                  <View key={`${item.source}-${index}`}>
                    <TouchableOpacity
                      onPress={() => handleSelectSource(item)}
                      style={[
                        mobileDetailStyles.sourceRow,
                        isSelected && mobileDetailStyles.sourceRowSelected,
                      ]}
                      activeOpacity={0.7}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isSelected }}
                    >
                      <View style={mobileDetailStyles.sourceRowLeft}>
                        <Text
                          style={[
                            mobileDetailStyles.sourceRowName,
                            isSelected && mobileDetailStyles.sourceRowNameSelected,
                          ]}
                          numberOfLines={1}
                        >
                          {item.source_name}
                        </Text>
                        <View style={mobileDetailStyles.sourceBadges}>
                          {item.episodes.length > 1 && (
                            <Text style={mobileDetailStyles.sourceMeta}>
                              {item.episodes.length > 99 ? "99+" : item.episodes.length} 集
                            </Text>
                          )}
                          {item.resolution ? (
                            <View style={mobileDetailStyles.resBadge}>
                              <Text style={mobileDetailStyles.resBadgeText}>{item.resolution}</Text>
                            </View>
                          ) : null}
                          {failureLabel ? (
                            <View
                              style={[
                                mobileDetailStyles.resBadge,
                                failureStatus === "active"
                                  ? tvStyles.failedBadge
                                  : tvStyles.staleFailedBadge,
                              ]}
                            >
                              <Text style={mobileDetailStyles.resBadgeText}>{failureLabel}</Text>
                            </View>
                          ) : null}
                        </View>
                      </View>
                      {isSelected && (
                        <Check size={20} color={IOSTheme.colors.accent} strokeWidth={2.4} />
                      )}
                    </TouchableOpacity>
                    {!isLast && <View style={mobileDetailStyles.rowSeparator} />}
                  </View>
                );
              })}
            </View>
          </View>
        </ScrollView>
      </ResponsiveNavigation>
    );
  }

  // ==================== Tablet Layout (preserved) ====================
  const dynamicStyles = createResponsiveStyles(deviceType, spacing);

  const renderDetailContent = () => {
    // Tablet horizontal layout
    return (
      <ScrollView style={dynamicStyles.scrollContainer}>
        <View style={dynamicStyles.topContainer}>
          {posterUri && !isPosterFailed ? (
            <Image
              source={{ uri: posterUri }}
              style={dynamicStyles.poster}
              onError={() => setFailedPosterUri(posterUri)}
            />
          ) : (
            <View style={[dynamicStyles.poster, tvStyles.posterPlaceholder]}>
              <Text
                style={[tvStyles.posterPlaceholderText, { fontSize: 15, lineHeight: 22 }]}
                numberOfLines={4}
                ellipsizeMode="tail"
              >
                {detail.title}
              </Text>
            </View>
          )}
          <View style={dynamicStyles.infoContainer}>
            <View style={dynamicStyles.titleContainer}>
              <ThemedText style={dynamicStyles.title} numberOfLines={2} ellipsizeMode="tail">
                {detail.title}
              </ThemedText>
              <StyledButton onPress={toggleFavorite} variant="ghost" style={dynamicStyles.favoriteButton}>
                <FontAwesome
                  name={isFavorited ? "heart" : "heart-o"}
                  size={24}
                  color={isFavorited ? "#feff5f" : "#ccc"}
                />
              </StyledButton>
            </View>
            <View style={dynamicStyles.metaContainer}>
              <ThemedText style={dynamicStyles.metaText}>{detail.year}</ThemedText>
              <ThemedText style={dynamicStyles.metaText}>{detail.type_name}</ThemedText>
            </View>

            <ScrollView style={dynamicStyles.descriptionScrollView}>
              <ThemedText style={dynamicStyles.description}>{detail.desc}</ThemedText>
            </ScrollView>
          </View>
        </View>

        <View style={dynamicStyles.bottomContainer}>
          <View style={dynamicStyles.sourcesContainer}>
            <View style={dynamicStyles.sourcesTitleContainer}>
              <ThemedText style={dynamicStyles.sourcesTitle}>選擇播放源 共 {searchResults.length} 個</ThemedText>
              {!allSourcesLoaded && <ActivityIndicator style={{ marginLeft: 10 }} />}
            </View>
            <View style={dynamicStyles.sourceList}>
              {searchResults.map((item, index) => {
                const isSelected = detail?.source === item.source;
                return (
                  <StyledButton
                    key={index}
                    onPress={() => handleSelectSource(item)}
                    isSelected={isSelected}
                    style={dynamicStyles.sourceButton}
                  >
                    <ThemedText style={dynamicStyles.sourceButtonText}>{item.source_name}</ThemedText>
                    {item.episodes.length > 1 && (
                      <View style={[dynamicStyles.badge, isSelected && dynamicStyles.selectedBadge]}>
                        <Text style={dynamicStyles.badgeText}>
                          {item.episodes.length > 99 ? "99+" : `${item.episodes.length}`} 集
                        </Text>
                      </View>
                    )}
                    {item.resolution && (
                      <View style={[dynamicStyles.badge, { backgroundColor: "#666" }, isSelected && dynamicStyles.selectedBadge]}>
                        <Text style={dynamicStyles.badgeText}>{item.resolution}</Text>
                      </View>
                    )}
                  </StyledButton>
                );
              })}
            </View>
          </View>
          <View style={dynamicStyles.episodesContainer}>
            <ThemedText style={dynamicStyles.episodesTitle}>播放列表</ThemedText>
            {episodeGroupCount > 1 && (
              <View style={dynamicStyles.episodeList}>
                {Array.from({ length: episodeGroupCount }, (_, gIdx) => {
                  const start = gIdx * DETAIL_EPISODE_GROUP_SIZE + 1;
                  const end = Math.min((gIdx + 1) * DETAIL_EPISODE_GROUP_SIZE, totalEpisodes);
                  return (
                    <StyledButton
                      key={`tab-ep-group-${gIdx}`}
                      isSelected={clampedEpisodeGroup === gIdx}
                      onPress={() => setSelectedEpisodeGroup(gIdx)}
                      text={`${start}-${end}`}
                      style={dynamicStyles.episodeButton}
                      textStyle={dynamicStyles.episodeButtonText}
                    />
                  );
                })}
              </View>
            )}
            <View style={dynamicStyles.episodeList}>
              {visibleEpisodeIndices.map((index) => (
                <TabletEpisodeButton
                  key={index}
                  index={index}
                  buttonStyle={dynamicStyles.episodeButton}
                  textStyle={dynamicStyles.episodeButtonText}
                  onPlay={handlePlay}
                />
              ))}
            </View>
          </View>
        </View>
      </ScrollView>
    );
  };

  return (
    <ResponsiveNavigation>
      <ResponsiveHeader title={detail?.title || "詳情"} showBackButton />
      <ThemedView style={[commonStyles.container, { paddingTop: 0 }]}>
        {renderDetailContent()}
      </ThemedView>
    </ResponsiveNavigation>
  );
}

export default function DetailScreen() {
  const router = useRouter();
  return (
    <AppErrorBoundary scope="detail" onGoHome={() => router.replace("/")}>
      <DetailScreenInner />
    </AppErrorBoundary>
  );
}

const tvStyles = StyleSheet.create({
  posterBgLayer: {
    ...StyleSheet.absoluteFillObject,
    overflow: "hidden",
  },
  posterBgImage: {
    ...StyleSheet.absoluteFillObject,
    opacity: 0.35,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
  },
  backButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  scroll: {
    flex: 1,
    overflow: "visible",
  },
  scrollContent: {
    paddingVertical: 8,
    paddingHorizontal: 6,
    paddingBottom: 32,
  },
  topRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },
  poster: {
    borderRadius: 12,
    backgroundColor: Colors.dark.surface,
    flexShrink: 0,
  },
  posterPlaceholder: {
    backgroundColor: Colors.dark.surface,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 16,
  },
  posterPlaceholderText: {
    color: Colors.dark.textMuted,
    fontWeight: "600",
    textAlign: "center",
  },
  infoCol: {
    flex: 1,
    minWidth: 0,
    gap: 12,
  },
  title: {
    color: "#FFFFFF",
    fontWeight: "800",
  },
  metaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  metaChip: {
    backgroundColor: Colors.dark.surface,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  metaChipText: {
    color: Colors.dark.textMuted,
    fontWeight: "600",
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap",
    paddingVertical: 4,
  },
  primaryAction: {
    minWidth: 148,
  },
  secondaryAction: {
    minWidth: 140,
  },
  actionText: {
    color: "#FFFFFF",
    fontWeight: "700",
    marginLeft: 8,
  },
  description: {
    color: "#D1D5DB",
  },
  section: {
    gap: 10,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
  },
  sectionTitle: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  wrapGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    paddingVertical: 4,
    paddingHorizontal: 2,
    overflow: "visible",
  },
  sourceButton: {
    minHeight: 46,
  },
  sourceButtonFailed: {
    opacity: 0.72,
  },
  sourceButtonText: {
    color: "#FFFFFF",
    fontWeight: "600",
  },
  badge: {
    backgroundColor: "rgba(255,255,255,0.16)",
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    marginLeft: 8,
  },
  resBadge: {
    backgroundColor: "rgba(59, 130, 246, 0.35)",
  },
  failedBadge: {
    backgroundColor: "rgba(239, 68, 68, 0.45)",
  },
  staleFailedBadge: {
    backgroundColor: "rgba(245, 158, 11, 0.4)",
  },
  selectedBadge: {
    backgroundColor: "rgba(0,0,0,0.28)",
  },
  badgeText: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  errorActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  errorActionButton: {
    minWidth: 120,
  },
  episodeGroupButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 38,
  },
  episodeButton: {
    minWidth: 108,
    minHeight: 44,
  },
});

const createResponsiveStyles = (deviceType: string, spacing: number) => {
  const isTablet = deviceType === 'tablet';
  const isMobile = deviceType === 'mobile';

  return StyleSheet.create({
    scrollContainer: {
      flex: 1,
    },
    mobileTopContainer: {
      paddingHorizontal: spacing,
      paddingTop: spacing,
      paddingBottom: spacing / 2,
    },
    mobilePoster: {
      width: '100%',
      height: 280,
      borderRadius: 8,
      alignSelf: 'center',
      marginBottom: spacing,
    },
    mobileInfoContainer: {
      flex: 1,
    },
    descriptionContainer: {
      paddingHorizontal: spacing,
      paddingBottom: spacing,
    },
    topContainer: {
      flexDirection: "row",
      padding: spacing,
    },
    poster: {
      width: 160,
      height: 240,
      borderRadius: 8,
    },
    infoContainer: {
      flex: 1,
      marginLeft: spacing,
      justifyContent: "flex-start",
    },
    descriptionScrollView: {
      height: 150,
    },
    titleContainer: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: spacing / 2,
    },
    title: {
      paddingTop: 12,
      fontSize: isMobile ? 20 : isTablet ? 24 : 28,
      fontWeight: "bold",
      flexShrink: 1,
      color: 'white',
    },
    favoriteButton: {
      padding: 10,
      marginLeft: 10,
      backgroundColor: "transparent",
    },
    metaContainer: {
      flexDirection: "row",
      marginBottom: spacing / 2,
    },
    metaText: {
      color: "#aaa",
      marginRight: spacing / 2,
      fontSize: isMobile ? 12 : 14,
    },
    description: {
      fontSize: isMobile ? 13 : 14,
      color: "#ccc",
      lineHeight: isMobile ? 18 : 22,
    },
    bottomContainer: {
      paddingHorizontal: spacing,
    },
    sourcesContainer: {
      marginTop: spacing,
    },
    sourcesTitleContainer: {
      flexDirection: "row",
      alignItems: "center",
      marginBottom: spacing / 2,
    },
    sourcesTitle: {
      fontSize: isMobile ? 16 : isTablet ? 18 : 20,
      fontWeight: "bold",
      color: 'white',
    },
    sourceList: {
      flexDirection: "row",
      flexWrap: "wrap",
    },
    sourceButton: {
      margin: isMobile ? 4 : 8,
      minHeight: isMobile ? 36 : 44,
    },
    sourceButtonText: {
      color: "white",
      fontSize: isMobile ? 14 : 16,
    },
    badge: {
      backgroundColor: "#666",
      borderRadius: 10,
      paddingHorizontal: 6,
      paddingVertical: 2,
      marginLeft: 8,
    },
    badgeText: {
      color: "#fff",
      fontSize: isMobile ? 10 : 12,
      fontWeight: "bold",
      paddingBottom: 2.5,
    },
    selectedBadge: {
      backgroundColor: "#4c4c4c",
    },
    episodesContainer: {
      marginTop: spacing,
      paddingBottom: spacing * 2,
    },
    episodesTitle: {
      fontSize: isMobile ? 16 : isTablet ? 18 : 20,
      fontWeight: "bold",
      marginBottom: spacing / 2,
      color: 'white',
    },
    episodeList: {
      flexDirection: "row",
      flexWrap: "wrap",
    },
    episodeButton: {
      margin: isMobile ? 3 : 5,
      minHeight: isMobile ? 32 : 36,
    },
    episodeButtonText: {
      color: "white",
      fontSize: isMobile ? 12 : 14,
    },
  });
};

const mobileDetailStyles = StyleSheet.create({
  scroll: {
    flex: 1,
    backgroundColor: IOSTheme.colors.systemBackground,
  },
  scrollContent: {
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    paddingTop: 16,
    paddingBottom: 32,
  },
  centerState: {
    flex: 1,
    backgroundColor: IOSTheme.colors.systemBackground,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  errorText: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.subhead.fontSize,
    textAlign: "center",
  },
  retryButton: {
    marginTop: 18,
    minWidth: 120,
    height: 44,
    paddingHorizontal: 24,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.accent,
    justifyContent: "center",
    alignItems: "center",
  },
  retryButtonText: {
    color: IOSTheme.colors.label,
    fontSize: IOSTheme.typography.headline.fontSize,
    fontWeight: "600",
  },
  heroRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 16,
    marginBottom: 18,
  },
  poster: {
    width: 120,
    height: 180,
    borderRadius: 14,
    backgroundColor: IOSTheme.colors.groupedBackground,
    flexShrink: 0,
  },
  heroInfo: {
    flex: 1,
    minWidth: 0,
    gap: 8,
  },
  title: {
    ...IOSTheme.typography.title2,
    color: IOSTheme.colors.label,
  },
  metaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  metaChip: {
    backgroundColor: IOSTheme.colors.secondaryBackground,
    borderRadius: IOSTheme.radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  metaChipText: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.caption1.fontSize,
    fontWeight: "500",
  },
  sourceHint: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.footnote.fontSize,
  },
  favoriteBtn: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.secondaryBackground,
    marginTop: 4,
  },
  favoriteBtnActive: {
    backgroundColor: "rgba(255, 69, 58, 0.16)",
  },
  favoriteBtnText: {
    color: IOSTheme.colors.label,
    fontSize: 14,
    fontWeight: "600",
  },
  playButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 50,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.accent,
    marginBottom: 22,
  },
  playButtonText: {
    color: IOSTheme.colors.label,
    fontSize: IOSTheme.typography.headline.fontSize,
    fontWeight: "600",
  },
  section: {
    marginBottom: 22,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  sectionHeader: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.footnote.fontSize,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  groupedCard: {
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderRadius: IOSTheme.radii.group,
    padding: 16,
  },
  groupedCardPlain: {
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderRadius: IOSTheme.radii.group,
    overflow: "hidden",
  },
  emptyEpisodesCard: {
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderRadius: IOSTheme.radii.group,
    paddingHorizontal: 16,
    paddingVertical: 18,
    alignItems: "center",
    gap: 12,
  },
  emptyEpisodesText: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.subhead.fontSize,
    lineHeight: 20,
    textAlign: "center",
  },
  emptyRetryButton: {
    minWidth: 108,
    height: 40,
    paddingHorizontal: 20,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.accent,
    justifyContent: "center",
    alignItems: "center",
  },
  emptyRetryButtonText: {
    color: IOSTheme.colors.label,
    fontSize: IOSTheme.typography.subhead.fontSize,
    fontWeight: "600",
  },
  description: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.subhead.fontSize,
    lineHeight: 22,
  },
  sourceRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: IOSTheme.spacing.settingsRowMinHeight,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  sourceRowSelected: {
    backgroundColor: IOSTheme.colors.accentMuted,
  },
  sourceRowLeft: {
    flex: 1,
    minWidth: 0,
    paddingRight: 12,
    gap: 3,
  },
  sourceRowName: {
    color: IOSTheme.colors.label,
    fontSize: 16,
    fontWeight: "500",
  },
  sourceRowNameSelected: {
    color: IOSTheme.colors.accent,
    fontWeight: "600",
  },
  sourceBadges: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  sourceMeta: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.caption1.fontSize,
  },
  resBadge: {
    backgroundColor: IOSTheme.colors.secondaryBackground,
    borderRadius: IOSTheme.radii.pill,
    paddingHorizontal: 7,
    paddingVertical: 1,
  },
  resBadgeText: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: 11,
    fontWeight: "600",
  },
  rowSeparator: {
    height: IOSTheme.hairlineWidth,
    backgroundColor: IOSTheme.colors.separator,
    marginLeft: 16,
  },
  episodeGroupRow: {
    gap: 8,
    paddingBottom: 10,
  },
  episodeGroupPill: {
    height: 32,
    paddingHorizontal: 12,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.groupedBackground,
    justifyContent: "center",
    alignItems: "center",
  },
  episodeGroupPillSelected: {
    backgroundColor: IOSTheme.colors.accentMuted,
  },
  episodeGroupPillText: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: 13,
    fontWeight: "500",
  },
  episodeGroupPillTextSelected: {
    color: IOSTheme.colors.accent,
    fontWeight: "600",
  },
  episodeGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  episodePill: {
    minWidth: 78,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.secondaryBackground,
    justifyContent: "center",
    alignItems: "center",
  },
  episodePillSelected: {
    backgroundColor: IOSTheme.colors.accent,
  },
  episodePillText: {
    color: IOSTheme.colors.label,
    fontSize: 14,
    fontWeight: "500",
  },
  episodePillTextSelected: {
    color: IOSTheme.colors.label,
    fontWeight: "600",
  },
});
