import React, { useState, useEffect, useRef, forwardRef, useCallback, useMemo } from "react";
import { View, Text, Image, StyleSheet, TouchableOpacity, Alert } from "react-native";
import { useRouter } from "expo-router";
import { Star, Play, Film } from "lucide-react-native";
import { PlayRecordManager } from "@/services/storage";
import { API } from "@/services/api";
import { IOSTheme } from "@/constants/IOSTheme";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import Logger from "@/utils/Logger";

const logger = Logger.withTag("VideoCardMobile");

interface VideoCardMobileProps extends React.ComponentProps<typeof TouchableOpacity> {
  id: string;
  source: string;
  title: string;
  poster: string;
  year?: string;
  rate?: string;
  sourceName?: string;
  progress?: number;
  playTime?: number;
  episodeIndex?: number;
  totalEpisodes?: number;
  cardWidth?: number;
  cardHeight?: number;
  onFocus?: () => void;
  onPressBeforeNavigate?: () => void;
  onRecordDeleted?: () => void;
  api: API;
}

const VideoCardMobile = React.memo(
  forwardRef<View, VideoCardMobileProps>(
    (
    {
      id,
      source,
      title,
      poster,
      year,
      rate,
      sourceName,
      progress,
      episodeIndex,
      cardWidth: propCardWidth,
      cardHeight: propCardHeight,
      onPressBeforeNavigate,
      onRecordDeleted,
      api,
      playTime = 0,
    }: VideoCardMobileProps,
    ref
  ) => {
    const router = useRouter();
    const layout = useResponsiveLayout();
    const cardWidth = propCardWidth ?? layout.cardWidth;
    const cardHeight = propCardHeight ?? layout.cardHeight;
    const [failedPosterUri, setFailedPosterUri] = useState<string | null>(null);

    const longPressTriggered = useRef(false);
    const longPressResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

    const handlePress = () => {
      if (longPressTriggered.current) {
        longPressTriggered.current = false;
        return;
      }

      onPressBeforeNavigate?.();

      if (progress !== undefined && episodeIndex !== undefined) {
        router.push({
          pathname: "/play",
          params: { source, id, episodeIndex: episodeIndex - 1, title, position: playTime * 1000 },
        });
      } else {
        router.push({
          pathname: "/detail",
          params: { source, q: title },
        });
      }
    };

    useEffect(() => {
      return () => {
        clearLongPressResetTimer();
        longPressTriggered.current = false;
      };
    }, [clearLongPressResetTimer]);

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
                onRecordDeleted?.();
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

    const posterUri = useMemo(
      () => (poster ? api.getImageProxyUrl(poster) : ""),
      [api, poster]
    );
    const posterSource = useMemo(
      () => (posterUri ? { uri: posterUri } : undefined),
      [posterUri]
    );
    const handleImageError = useCallback(() => {
      if (posterUri) {
        setFailedPosterUri(posterUri);
      }
    }, [posterUri]);
    const showPlaceholder = !posterUri || failedPosterUri === posterUri;

    const isContinueWatching = progress !== undefined && progress > 0 && progress < 1;
    const metaParts = [year, sourceName].filter(Boolean) as string[];
    const metaLine = metaParts.join(" · ");

    return (
      <View style={[styles.wrapper, { width: cardWidth }]} ref={ref}>
        <TouchableOpacity
          onPress={handlePress}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          onLongPress={handleLongPress}
          style={styles.pressable}
          activeOpacity={0.8}
          delayLongPress={650}
        >
          <View style={[styles.posterFrame, { width: cardWidth, height: cardHeight }]}>
            {showPlaceholder ? (
              <View style={styles.placeholder}>
                <Film size={24} color={IOSTheme.colors.tertiaryLabel} />
                <Text style={styles.placeholderTitle} numberOfLines={2}>
                  {title}
                </Text>
              </View>
            ) : (
              <Image
                source={posterSource}
                style={styles.poster}
                resizeMethod="resize"
                fadeDuration={0}
                onError={handleImageError}
              />
            )}

            {/* 評分 badge（iOS 毛玻璃感深底小 pill） */}
            {rate ? (
              <View style={styles.ratingPill}>
                <Star size={10} color={IOSTheme.colors.warning} fill={IOSTheme.colors.warning} />
                <Text style={styles.ratingText} numberOfLines={1}>
                  {rate}
                </Text>
              </View>
            ) : null}

            {/* 繼續觀看標識 */}
            {isContinueWatching && (
              <View style={styles.continuePill}>
                <Play size={9} color={IOSTheme.colors.accent} fill={IOSTheme.colors.accent} />
                <Text style={styles.continuePillText}>繼續</Text>
              </View>
            )}

            {/* 底部細圓角藍色進度條 */}
            {isContinueWatching && (
              <View style={styles.progressTrack}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${Math.min(100, Math.max(4, (progress || 0) * 100))}%` },
                  ]}
                />
              </View>
            )}
          </View>

          <View style={[styles.infoContainer, { width: cardWidth }]}>
            <Text numberOfLines={2} style={styles.title}>
              {title}
            </Text>
            <View style={styles.metaRow}>
              {isContinueWatching ? (
                <Text style={styles.continueLabel} numberOfLines={1}>
                  第 {episodeIndex} 集 · {Math.round((progress || 0) * 100)}%
                </Text>
              ) : metaLine ? (
                <Text style={styles.metaText} numberOfLines={1}>
                  {metaLine}
                </Text>
              ) : null}
            </View>
          </View>
        </TouchableOpacity>
      </View>
    );
  }
  )
);

VideoCardMobile.displayName = "VideoCardMobile";

const styles = StyleSheet.create({
  wrapper: {
    marginBottom: 0,
  },
  pressable: {
    alignItems: "flex-start",
  },
  posterFrame: {
    borderRadius: IOSTheme.radii.poster,
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255, 255, 255, 0.1)",
    overflow: "hidden",
  },
  poster: {
    width: "100%",
    height: "100%",
    resizeMode: "cover",
  },
  placeholder: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
    gap: 8,
    backgroundColor: IOSTheme.colors.secondaryBackground,
  },
  placeholderTitle: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: 11,
    lineHeight: 15,
    textAlign: "center",
    fontWeight: "500",
  },
  ratingPill: {
    position: "absolute",
    top: 6,
    right: 6,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(18, 18, 22, 0.78)",
    borderRadius: IOSTheme.radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255, 255, 255, 0.16)",
    paddingHorizontal: 6,
    paddingVertical: 3,
    gap: 3,
  },
  ratingText: {
    color: IOSTheme.colors.label,
    fontSize: 10,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  continuePill: {
    position: "absolute",
    top: 6,
    left: 6,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(18, 18, 22, 0.78)",
    borderRadius: IOSTheme.radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(10, 132, 255, 0.4)",
    paddingHorizontal: 6,
    paddingVertical: 3,
    gap: 3,
  },
  continuePillText: {
    color: IOSTheme.colors.label,
    fontSize: 10,
    fontWeight: "600",
  },
  progressTrack: {
    position: "absolute",
    left: 6,
    right: 6,
    bottom: 6,
    height: 3.5,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: "rgba(255, 255, 255, 0.25)",
    overflow: "hidden",
  },
  progressFill: {
    height: 3.5,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.accent,
  },
  infoContainer: {
    marginTop: 7,
    paddingHorizontal: 1,
  },
  title: {
    fontSize: 13,
    lineHeight: 17,
    height: 34,
    fontWeight: "600",
    color: IOSTheme.colors.label,
    letterSpacing: -0.15,
  },
  metaRow: {
    marginTop: 2,
    height: IOSTheme.typography.caption1.lineHeight,
    justifyContent: "center",
    overflow: "hidden",
    width: "100%",
  },
  metaText: {
    fontSize: IOSTheme.typography.caption1.fontSize,
    lineHeight: IOSTheme.typography.caption1.lineHeight,
    color: IOSTheme.colors.secondaryLabel,
  },
  continueLabel: {
    fontSize: IOSTheme.typography.caption1.fontSize,
    lineHeight: IOSTheme.typography.caption1.lineHeight,
    color: IOSTheme.colors.accent,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
});

export default VideoCardMobile;
