import React, { useState, useEffect, useCallback, useRef, forwardRef, useMemo } from "react";
import { View, Text, Image, StyleSheet, Pressable, TouchableOpacity, Alert, Animated, Platform } from "react-native";
import { useRouter } from "expo-router";
import { Star, Play } from "lucide-react-native";
import { PlayRecordManager } from "@/services/storage";
import { API } from "@/services/api";
import { ThemedText } from "@/components/ThemedText";
import { Colors } from "@/constants/Colors";
import {
  TV_CARD_FOCUS_SCALE,
  TV_CARD_FRAME_OVERHEAD,
  TV_POSTER_ASPECT_RATIO,
} from "@/constants/TvLayout";
import { useTvLayout } from "@/components/TvSafeArea";
import Logger from '@/utils/Logger';

const logger = Logger.withTag('VideoCardTV');

interface VideoCardProps extends React.ComponentProps<typeof TouchableOpacity> {
  id: string;
  source: string;
  title: string;
  poster: string;
  year?: string;
  rate?: string;
  typeName?: string;
  sourceName?: string;
  progress?: number; // 播放進度，0-1 之間的小數
  playTime?: number; // 播放時間（秒）
  episodeIndex?: number; // 集數索引
  totalEpisodes?: number; // 總集數
  cardWidth?: number; // 海報寬（由版面函式計算）
  cardHeight?: number; // 海報高（2:3）
  nextFocusUp?: number;
  nextFocusDown?: number;
  nextFocusLeft?: number;
  nextFocusRight?: number;
  onFocus?: () => void;
  onPressBeforeNavigate?: () => void;
  onRecordDeleted?: () => void;
  api: API;
}

const VideoCard = React.memo(
  forwardRef<View, VideoCardProps>(
    (
    {
      id,
      source,
      title,
      poster,
      year,
      rate,
      typeName,
      sourceName,
      progress,
      episodeIndex,
      cardWidth: propCardWidth,
      cardHeight: propCardHeight,
      nextFocusUp,
      nextFocusDown,
      nextFocusLeft,
      nextFocusRight,
      onFocus,
      onPressBeforeNavigate,
      onRecordDeleted,
      hasTVPreferredFocus,
      api,
      playTime = 0,
    }: VideoCardProps,
    ref
  ) => {
    const router = useRouter();
    const [isFocused, setIsFocused] = useState(false);
    const [failedPosterUri, setFailedPosterUri] = useState<string | null>(null);
    const fadeAnim = useRef(new Animated.Value(0)).current;
    const longPressTriggered = useRef(false);
    const longPressResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scale = useRef(new Animated.Value(1)).current;

    const clearLongPressResetTimer = useCallback(() => {
      if (longPressResetTimerRef.current !== null) {
        clearTimeout(longPressResetTimerRef.current);
        longPressResetTimerRef.current = null;
      }
    }, []);

    const handlePressIn = useCallback(() => {
      clearLongPressResetTimer();
      longPressTriggered.current = false;
    }, [clearLongPressResetTimer]);

    const handlePressOut = useCallback(() => {
      if (!longPressTriggered.current) return;
      clearLongPressResetTimer();
      longPressResetTimerRef.current = setTimeout(() => {
        longPressTriggered.current = false;
        longPressResetTimerRef.current = null;
      }, 0);
    }, [clearLongPressResetTimer]);

    const posterUri = useMemo(
      () => (poster && poster.trim() ? api.getImageProxyUrl(poster) : ""),
      [api, poster]
    );
    const posterSource = useMemo(
      () => (posterUri ? { uri: posterUri } : null),
      [posterUri]
    );

    const imageError = Boolean(posterUri && failedPosterUri === posterUri);

    const handleImageError = useCallback(() => {
      setFailedPosterUri(posterUri || null);
    }, [posterUri]);

    const { isTV, fullGrid, typography } = useTvLayout();
    const cardWidth = propCardWidth ?? fullGrid.cardWidth;
    const cardHeight = propCardHeight ?? Math.round(cardWidth * TV_POSTER_ASPECT_RATIO);
    const slotWidth = cardWidth + TV_CARD_FRAME_OVERHEAD;

    const animatedStyle = {
      transform: [{ scale }],
    };

    const handlePress = () => {
      if (longPressTriggered.current) {
        longPressTriggered.current = false;
        return;
      }
      onPressBeforeNavigate?.();
      // 若有播放進度，直接續播
      if (progress !== undefined && episodeIndex !== undefined) {
        router.push({
          pathname: "/play",
          params: { source, id, episodeIndex: episodeIndex - 1, title, position: playTime * 1000 },
        });
      } else {
        router.push({
          pathname: "/detail",
          params: source && source !== "douban" && id ? { source, q: title, id } : { source, q: title },
        });
      }
    };

    const handleFocus = useCallback(() => {
      setIsFocused(true);
      Animated.spring(scale, {
        toValue: TV_CARD_FOCUS_SCALE,
        damping: 16,
        stiffness: 240,
        useNativeDriver: true,
      }).start();
      onFocus?.();
    }, [scale, onFocus]);

    const handleBlur = useCallback(() => {
      setIsFocused(false);
      Animated.spring(scale, {
        toValue: 1.0,
        useNativeDriver: true,
      }).start();
    }, [scale]);

    useEffect(() => {
      const anim = Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 240,
        useNativeDriver: true,
      });
      anim.start();
      return () => {
        anim.stop();
        scale.stopAnimation();
        clearLongPressResetTimer();
        longPressTriggered.current = false;
      };
    }, [fadeAnim, scale, clearLongPressResetTimer]);

    const handleLongPress = () => {
      if (progress === undefined) return;
      clearLongPressResetTimer();
      longPressTriggered.current = true;

      Alert.alert(
        "刪除觀看紀錄",
        `確定要刪除「${title}」的觀看紀錄嗎？`,
        [
          {
            text: "取消",
            style: "cancel",
            onPress: () => {
              longPressTriggered.current = false;
            },
          },
          {
            text: "刪除",
            style: "destructive",
            onPress: async () => {
              longPressTriggered.current = false;
              try {
                await PlayRecordManager.remove(source, id);
                if (onRecordDeleted) {
                  onRecordDeleted();
                } else if (router.canGoBack()) {
                  router.replace("/");
                }
              } catch (error) {
                logger.info("Failed to delete play record:", error);
                Alert.alert("錯誤", "刪除觀看紀錄失敗，請重試");
              }
            },
          },
        ],
        {
          cancelable: true,
          onDismiss: () => {
            longPressTriggered.current = false;
          },
        }
      );
    };

    const isContinueWatching = progress !== undefined && progress > 0 && progress < 1;

    const metaParts = useMemo(() => {
      const parts: { text: string; isRate?: boolean }[] = [];
      if (year) parts.push({ text: year });
      if (rate) parts.push({ text: rate, isRate: true });
      if (typeName) parts.push({ text: typeName });
      return parts;
    }, [year, rate, typeName]);

    const titleFontSize = typography.cardTitle;
    const titleLineHeight = typography.cardTitleLineHeight;
    const titleMinHeight = typography.cardTitleMinHeight;
    const metaFontSize = typography.cardMeta;
    const metaLineHeight = typography.cardMetaLineHeight;
    const starSize = Math.max(10, Math.round(metaFontSize * 0.85));

    return (
      <Animated.View
        style={[
          styles.wrapper,
          {
            width: slotWidth,
            opacity: fadeAnim,
            zIndex: isFocused ? 30 : 1,
          },
          animatedStyle,
        ]}
      >
        <Pressable
          ref={ref}
          focusable={true}
          hasTVPreferredFocus={hasTVPreferredFocus}
          nextFocusUp={nextFocusUp}
          nextFocusDown={nextFocusDown}
          nextFocusLeft={nextFocusLeft}
          nextFocusRight={nextFocusRight}
          android_ripple={Platform.isTV || !isTV ? { color: "transparent" } : { color: Colors.dark.link }}
          onPress={handlePress}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          onLongPress={handleLongPress}
          onFocus={handleFocus}
          onBlur={handleBlur}
          style={({ pressed, focused }) => [
            styles.pressable,
            {
              width: slotWidth,
              zIndex: pressed || focused || isFocused ? 999 : 1,
            },
          ]}
          delayLongPress={1000}
        >
          <View style={[styles.cardFrame, isFocused && styles.cardFrameFocused]}>
            <View style={[styles.card, { width: cardWidth, height: cardHeight }]}>
              {posterSource && !imageError ? (
                <Image
                  source={posterSource}
                  style={styles.poster}
                  resizeMode="cover"
                  resizeMethod="resize"
                  fadeDuration={0}
                  onError={handleImageError}
                />
              ) : (
                <View style={styles.posterPlaceholder}>
                  <Text
                    style={[
                      styles.posterPlaceholderText,
                      { fontSize: titleFontSize, lineHeight: titleLineHeight },
                    ]}
                    numberOfLines={3}
                    ellipsizeMode="tail"
                  >
                    {title}
                  </Text>
                </View>
              )}
              {isFocused && (
                <View style={styles.overlay}>
                  {isContinueWatching && (
                    <View style={styles.continueWatchingBadge}>
                      <Play size={Math.max(12, Math.round(metaFontSize))} color="#ffffff" fill="#ffffff" />
                      <ThemedText
                        style={[
                          styles.continueWatchingText,
                          { fontSize: metaFontSize, lineHeight: metaLineHeight },
                        ]}
                      >
                        繼續觀看
                      </ThemedText>
                    </View>
                  )}
                </View>
              )}

              {/* 進度條 */}
              {isContinueWatching && (
                <View style={styles.progressContainer}>
                  <View style={[styles.progressBar, { width: `${Math.min(100, Math.max(0, (progress || 0) * 100))}%` }]} />
                </View>
              )}

              {sourceName && (
                <View style={styles.sourceNameBadge}>
                  <Text style={[styles.badgeText, { fontSize: Math.max(10, metaFontSize - 1) }]} numberOfLines={1}>
                    {sourceName}
                  </Text>
                </View>
              )}
            </View>
          </View>

          <View style={[styles.infoContainer, { width: slotWidth }]}>
            <ThemedText
              style={[
                styles.title,
                {
                  fontSize: titleFontSize,
                  lineHeight: titleLineHeight,
                  height: titleMinHeight,
                },
                isFocused && styles.titleFocused,
              ]}
              numberOfLines={2}
              ellipsizeMode="tail"
            >
              {title}
            </ThemedText>

            <View style={[styles.infoRow, { height: metaLineHeight }]}>
              {isContinueWatching ? (
                <ThemedText
                  style={[
                    styles.continueLabel,
                    { fontSize: metaFontSize, lineHeight: metaLineHeight },
                  ]}
                  numberOfLines={1}
                >
                  第{episodeIndex}集 · 已看 {Math.round((progress || 0) * 100)}%
                </ThemedText>
              ) : metaParts.length > 0 ? (
                <View style={styles.metaLine}>
                  {metaParts.map((part, idx) => (
                    <React.Fragment key={`${part.text}-${idx}`}>
                      {idx > 0 && (
                        <Text
                          style={[
                            styles.metaSeparator,
                            { fontSize: metaFontSize, lineHeight: metaLineHeight },
                          ]}
                        >
                          {" · "}
                        </Text>
                      )}
                      {part.isRate ? (
                        <View style={styles.metaRateInline}>
                          <Star size={starSize} color="#FFD700" fill="#FFD700" />
                          <Text
                            style={[
                              styles.metaRateText,
                              { fontSize: metaFontSize, lineHeight: metaLineHeight },
                            ]}
                            numberOfLines={1}
                          >
                            {part.text}
                          </Text>
                        </View>
                      ) : (
                        <Text
                          style={[
                            styles.metaText,
                            { fontSize: metaFontSize, lineHeight: metaLineHeight },
                          ]}
                          numberOfLines={1}
                        >
                          {part.text}
                        </Text>
                      )}
                    </React.Fragment>
                  ))}
                </View>
              ) : null}
            </View>
          </View>
        </Pressable>
      </Animated.View>
    );
  }
  )
);

VideoCard.displayName = "VideoCard";

export default VideoCard;

const styles = StyleSheet.create({
  wrapper: {
    overflow: "visible",
  },
  pressable: {
    justifyContent: "flex-start",
    alignItems: "center",
    overflow: "visible",
  },
  cardFrame: {
    borderRadius: 12,
    borderWidth: 3,
    borderColor: "transparent",
    padding: 1,
    overflow: "visible",
    backgroundColor: "transparent",
  },
  cardFrameFocused: {
    borderColor: Colors.dark.focusBorder,
    backgroundColor: Colors.dark.surfaceElevated,
    elevation: 10,
    shadowColor: Colors.dark.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.78,
    shadowRadius: 14,
  },
  card: {
    borderRadius: 8,
    backgroundColor: Colors.dark.surface,
    overflow: "hidden",
  },
  poster: {
    width: "100%",
    height: "100%",
  },
  posterPlaceholder: {
    width: "100%",
    height: "100%",
    backgroundColor: Colors.dark.surface,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 12,
  },
  posterPlaceholderText: {
    color: Colors.dark.textMuted,
    fontWeight: "600",
    textAlign: "center",
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0,0,0,0.28)",
    justifyContent: "center",
    alignItems: "center",
  },
  infoContainer: {
    marginTop: 7,
    alignItems: "flex-start",
    paddingHorizontal: 3,
  },
  title: {
    width: "100%",
    color: Colors.dark.text,
    fontWeight: "600",
    textAlign: "left",
  },
  titleFocused: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    width: "100%",
    marginTop: 3,
    overflow: "hidden",
  },
  metaLine: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "nowrap",
    width: "100%",
    overflow: "hidden",
  },
  metaText: {
    color: Colors.dark.textMuted,
    fontWeight: "500",
  },
  metaSeparator: {
    color: "#6B7280",
  },
  metaRateInline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  metaRateText: {
    color: "#FBBF24",
    fontWeight: "700",
  },
  sourceNameBadge: {
    position: "absolute",
    top: 6,
    left: 6,
    maxWidth: "85%",
    backgroundColor: "rgba(0, 0, 0, 0.78)",
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeText: {
    color: "#F3F4F6",
    fontWeight: "600",
  },
  progressContainer: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    height: 4,
    backgroundColor: "rgba(0, 0, 0, 0.85)",
  },
  progressBar: {
    height: 4,
    backgroundColor: Colors.dark.focusBorder,
  },
  continueWatchingBadge: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.dark.primary,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  continueWatchingText: {
    color: "#FFFFFF",
    marginLeft: 5,
    fontWeight: "700",
  },
  continueLabel: {
    color: Colors.dark.focusBorder,
    fontWeight: "600",
  },
});
