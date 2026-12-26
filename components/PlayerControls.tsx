import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View, Text, StyleSheet, Pressable, PanResponder, LayoutChangeEvent } from "react-native";
import {
  Pause,
  Play,
  SkipForward,
  FastForward,
  Rewind,
  RotateCcw,
  List,
  Tv,
  ArrowDownToDot,
  ArrowUpFromDot,
  Gauge,
} from "lucide-react-native";
import { LinearGradient } from "expo-linear-gradient";
import { ThemedText } from "@/components/ThemedText";
import { MediaButton } from "@/components/MediaButton";

import usePlayerStore from "@/stores/playerStore";
import useDetailStore from "@/stores/detailStore";
import { useSources } from "@/stores/sourceStore";
import { formatDuration } from "@/utils/formatTime";
import { resolveEffectiveDurationMillis } from "@/utils/playbackHelpers";
import {
  clampProgressRatio,
  computeScrubTarget,
  locationXToProgressRatio,
  progressRatioToPositionMs,
} from "@/utils/progressScrub";
import { useTvLayout } from "@/components/TvSafeArea";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { Colors } from "@/constants/Colors";

interface PlayerControlsProps {
  showControls: boolean;
  setShowControls: (show: boolean) => void;
}

/**
 * Isolated progress bar + time display component.
 * Subscribes only to primitive playback progress fields so frequent position
 * updates never re-render the surrounding control bar or MediaButtons.
 */
const PlayerProgressSection = React.memo(
  ({ isMobile, isTV }: { isMobile: boolean; isTV: boolean }) => {
    const isSeeking = usePlayerStore((s) => s.isSeeking);
    const seekPosition = usePlayerStore((s) => s.seekPosition);
    const lastSeekTargetMs = usePlayerStore((s) => s.lastSeekTargetMs);
    const progressPosition = usePlayerStore((s) => s.progressPosition);
    const estimatedDurationMillis = usePlayerStore((s) => s.estimatedDurationMillis);
    const isLoaded = usePlayerStore((s) => Boolean(s.status?.isLoaded));
    const realDurationMillis = usePlayerStore((s) =>
      s.status?.isLoaded ? s.status.durationMillis || 0 : 0
    );
    const positionMillis = usePlayerStore((s) =>
      s.status?.isLoaded ? s.status.positionMillis || 0 : 0
    );
    const seekTo = usePlayerStore((s) => s.seekTo);
    const setIsScrubbing = usePlayerStore((s) => s.setIsScrubbing);

    const { millis: durationMillis, isEstimated } = resolveEffectiveDurationMillis(
      realDurationMillis,
      estimatedDurationMillis
    );
    const canScrub = !isTV && durationMillis > 0;

    const [scrubRatio, setScrubRatio] = useState<number | null>(null);
    const isLocalScrubbing = scrubRatio !== null;

    const trackWidthRef = useRef(0);
    const scrubStartXRef = useRef(0);
    const isLocalScrubbingRef = useRef(false);
    const canScrubRef = useRef(canScrub);
    const durationMillisRef = useRef(durationMillis);
    const seekToRef = useRef(seekTo);
    const setIsScrubbingRef = useRef(setIsScrubbing);

    canScrubRef.current = canScrub;
    durationMillisRef.current = durationMillis;
    seekToRef.current = seekTo;
    setIsScrubbingRef.current = setIsScrubbing;

    useEffect(() => {
      if (!canScrub && isLocalScrubbingRef.current) {
        isLocalScrubbingRef.current = false;
        setScrubRatio(null);
        setIsScrubbingRef.current(false);
      }
    }, [canScrub]);

    useEffect(() => {
      return () => {
        if (isLocalScrubbingRef.current) {
          isLocalScrubbingRef.current = false;
          setIsScrubbingRef.current(false);
        }
      };
    }, []);

    const handleTrackLayout = useCallback((event: LayoutChangeEvent) => {
      const width = event?.nativeEvent?.layout?.width;
      if (typeof width === "number" && Number.isFinite(width) && width >= 0) {
        trackWidthRef.current = width;
      }
    }, []);

    const panResponder = useMemo(
      () =>
        PanResponder.create({
          onStartShouldSetPanResponder: () =>
            canScrubRef.current && trackWidthRef.current > 0,
          onStartShouldSetPanResponderCapture: () =>
            canScrubRef.current && trackWidthRef.current > 0,
          onMoveShouldSetPanResponder: () =>
            canScrubRef.current && trackWidthRef.current > 0,
          onMoveShouldSetPanResponderCapture: () =>
            canScrubRef.current && trackWidthRef.current > 0,
          onPanResponderTerminationRequest: () => false,
          onShouldBlockNativeResponder: () => true,
          onPanResponderGrant: (evt) => {
            if (!canScrubRef.current || trackWidthRef.current <= 0) {
              return;
            }
            const rawLocationX = evt?.nativeEvent?.locationX;
            const startX =
              typeof rawLocationX === "number" && Number.isFinite(rawLocationX)
                ? rawLocationX
                : 0;
            scrubStartXRef.current = startX;
            const ratio = locationXToProgressRatio(startX, trackWidthRef.current);
            isLocalScrubbingRef.current = true;
            setScrubRatio(ratio);
            setIsScrubbingRef.current(true);
          },
          onPanResponderMove: (_evt, gestureState) => {
            if (!isLocalScrubbingRef.current || trackWidthRef.current <= 0) {
              return;
            }
            const dx = Number.isFinite(gestureState?.dx) ? gestureState.dx : 0;
            const ratio = locationXToProgressRatio(
              scrubStartXRef.current + dx,
              trackWidthRef.current
            );
            setScrubRatio(ratio);
          },
          onPanResponderRelease: (_evt, gestureState) => {
            if (!isLocalScrubbingRef.current) {
              return;
            }
            const dx = Number.isFinite(gestureState?.dx) ? gestureState.dx : 0;
            const shouldSeek =
              canScrubRef.current &&
              trackWidthRef.current > 0 &&
              durationMillisRef.current > 0;
            const { targetMs } = computeScrubTarget(
              scrubStartXRef.current + dx,
              trackWidthRef.current,
              durationMillisRef.current
            );
            isLocalScrubbingRef.current = false;
            setScrubRatio(null);
            setIsScrubbingRef.current(false);
            if (shouldSeek) {
              seekToRef.current(targetMs);
            }
          },
          onPanResponderTerminate: () => {
            if (!isLocalScrubbingRef.current) {
              return;
            }
            isLocalScrubbingRef.current = false;
            setScrubRatio(null);
            setIsScrubbingRef.current(false);
          },
        }),
      []
    );

    const rawProgress = isLocalScrubbing
      ? scrubRatio
      : isSeeking
      ? seekPosition
      : progressPosition;
    const progressRatio = clampProgressRatio(rawProgress);
    const progressPercent = `${progressRatio * 100}%` as const;
    const displayedPositionMillis = isLocalScrubbing
      ? progressRatioToPositionMs(progressRatio, durationMillis)
      : isSeeking
      ? durationMillis > 0
        ? progressRatio * durationMillis
        : lastSeekTargetMs
      : isLoaded
      ? positionMillis
      : 0;
    const durationLabel =
      durationMillis > 0
        ? isEstimated
          ? `~${formatDuration(durationMillis)}`
          : formatDuration(durationMillis)
        : "--:--";
    const showTimeText = isLocalScrubbing || isLoaded || isSeeking || durationMillis > 0;
    const isScrubDisabledVisual = !isTV && durationMillis <= 0;

    return (
      <>
        <View
          testID="progress-bar-container"
          onLayout={handleTrackLayout}
          style={[
            styles.progressBarContainer,
            isMobile && styles.mobileProgressBarContainer,
            isScrubDisabledVisual && styles.progressBarDisabled,
          ]}
        >
          <View style={styles.progressBarBackground} />
          <View
            style={[
              styles.progressBarFilled,
              {
                width: progressPercent,
              },
            ]}
          />
          <View
            pointerEvents="none"
            style={[
              styles.progressThumb,
              isLocalScrubbing && styles.progressThumbScrubbing,
              isScrubDisabledVisual && styles.progressThumbDisabled,
              {
                left: progressPercent,
              },
            ]}
          />
          {isTV ? (
            <Pressable style={styles.progressBarTouchable} focusable={false} accessible={false} />
          ) : (
            <View
              testID="progress-bar-scrubber"
              style={styles.touchProgressBarHitArea}
              focusable={false}
              accessible={false}
              {...(canScrub ? panResponder.panHandlers : {})}
            />
          )}
        </View>

        <ThemedText
          testID="progress-time-text"
          style={[
            styles.timeText,
            isMobile && styles.mobileTimeText,
            isLocalScrubbing && styles.timeTextScrubbing,
          ]}
        >
          {showTimeText
            ? `${isLocalScrubbing ? "拖曳至 " : ""}${formatDuration(displayedPositionMillis)} / ${durationLabel}`
            : "00:00 / --:--"}
        </ThemedText>
      </>
    );
  }
);
PlayerProgressSection.displayName = "PlayerProgressSection";

export const PlayerControls: React.FC<PlayerControlsProps> = ({ showControls }) => {
  const currentEpisodeIndex = usePlayerStore((s) => s.currentEpisodeIndex);
  const episodes = usePlayerStore((s) => s.episodes);
  const isPlaying = usePlayerStore((s) => Boolean(s.status?.isLoaded && s.status.isPlaying));
  const canSeek = usePlayerStore((s) =>
    Boolean(
      s.status?.isLoaded ||
        s.isSeeking ||
        s.estimatedDurationMillis > 0 ||
        (!s.isLoading && !s.isResolvingAdFilter && !s.playbackError && Boolean(s.resolvedEpisodeUrl))
    )
  );
  const playbackRate = usePlayerStore((s) => s.playbackRate);
  const introEndTime = usePlayerStore((s) => s.introEndTime);
  const outroStartTime = usePlayerStore((s) => s.outroStartTime);
  const togglePlayPause = usePlayerStore((s) => s.togglePlayPause);
  const seek = usePlayerStore((s) => s.seek);
  const playEpisode = usePlayerStore((s) => s.playEpisode);
  const setShowEpisodeModal = usePlayerStore((s) => s.setShowEpisodeModal);
  const setShowSourceModal = usePlayerStore((s) => s.setShowSourceModal);
  const setShowSpeedModal = usePlayerStore((s) => s.setShowSpeedModal);
  const setIntroEndTime = usePlayerStore((s) => s.setIntroEndTime);
  const setOutroStartTime = usePlayerStore((s) => s.setOutroStartTime);

  const detail = useDetailStore((s) => s.detail);
  const resources = useSources();
  const { margins, typography } = useTvLayout();
  const { deviceType, isPortrait } = useResponsiveLayout();
  const isTV = deviceType === "tv";
  const isMobile = deviceType === "mobile";
  const isTablet = deviceType === "tablet";
  const isMobileLandscape = isMobile && !isPortrait;
  const iconSize = isMobile ? 18 : isTablet ? 22 : 24;
  const mediaButtonStyle = isMobile
    ? styles.mobileMediaButton
    : isTablet
    ? styles.tabletMediaButton
    : styles.compactMediaButton;
  const mediaPressableStyle = isMobile
    ? styles.mobileMediaPressable
    : isTablet
    ? styles.tabletMediaPressable
    : styles.compactMediaPressable;
  const mediaLabelStyle = isMobile ? styles.mobileMediaLabel : undefined;
  const mediaTimeLabelStyle = isMobile ? styles.mobileMediaTimeLabel : undefined;
  // 原始值 selector，避免 Zustand v5 Object.is 比較產生新物件重繪迴圈
  const adFilterRemovedBlocks = usePlayerStore((s) =>
    s.adFilterStatus &&
    s.adFilterStatus.filtered &&
    s.adFilterStatus.episodeIndex === s.currentEpisodeIndex
      ? s.adFilterStatus.removedBlocks
      : 0
  );

  const videoTitle = detail?.title || "";
  const currentEpisode = episodes[currentEpisodeIndex];
  const currentEpisodeTitle = currentEpisode?.title?.trim();
  const currentSource = resources.find((r) => r.source === detail?.source);
  const currentSourceName = currentSource?.source_name || detail?.source_name;
  const hasNextEpisode = currentEpisodeIndex < (episodes.length || 0) - 1;
  const episodeNumberBadge =
    episodes.length > 1 && currentEpisodeIndex >= 0
      ? `第 ${currentEpisodeIndex + 1}/${episodes.length} 集`
      : undefined;
  const showEpisodeTitleBadge = Boolean(
    currentEpisodeTitle && currentEpisodeTitle !== videoTitle.trim()
  );
  const hasHeaderBadges = Boolean(
    showEpisodeTitleBadge || episodeNumberBadge || currentSourceName || adFilterRemovedBlocks > 0
  );

  const onSeekForward = useCallback(() => {
    seek(30000);
  }, [seek]);

  const onSeekBackward = useCallback(() => {
    seek(-30000);
  }, [seek]);

  const onSeekBackward10 = useCallback(() => {
    seek(-10000);
  }, [seek]);

  const onPlayNextEpisode = useCallback(() => {
    if (hasNextEpisode) {
      playEpisode(currentEpisodeIndex + 1);
    }
  }, [hasNextEpisode, playEpisode, currentEpisodeIndex]);

  const onOpenEpisodeModal = useCallback(() => {
    setShowEpisodeModal(true);
  }, [setShowEpisodeModal]);

  const onOpenSpeedModal = useCallback(() => {
    setShowSpeedModal(true);
  }, [setShowSpeedModal]);

  const onOpenSourceModal = useCallback(() => {
    setShowSourceModal(true);
  }, [setShowSourceModal]);

  return (
    <View style={styles.controlsOverlay} pointerEvents="box-none">
      <LinearGradient
        colors={["rgba(0, 0, 0, 0.78)", "rgba(0, 0, 0, 0.38)", "transparent"]}
        style={[
          styles.topControls,
          {
            paddingHorizontal: isMobile ? 14 : margins.horizontal,
            paddingTop: isMobile ? 10 : margins.vertical,
            paddingBottom: isMobile ? 14 : 28,
          },
        ]}
      >
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.controlTitle,
            {
              fontSize: isMobile ? 16 : Math.max(20, typography.sectionTitle + 2),
              lineHeight: isMobile ? 22 : Math.max(28, typography.sectionTitleLineHeight + 2),
            },
          ]}
        >
          {videoTitle}
        </Text>
        {hasHeaderBadges && (
          <View style={styles.badgeRow}>
            {showEpisodeTitleBadge && (
              <View style={styles.infoBadge}>
                <Text numberOfLines={1} style={styles.infoBadgeText}>
                  {currentEpisodeTitle}
                </Text>
              </View>
            )}
            {episodeNumberBadge && (
              <View style={styles.infoBadge}>
                <Text numberOfLines={1} style={styles.infoBadgeText}>
                  {episodeNumberBadge}
                </Text>
              </View>
            )}
            {currentSourceName && (
              <View style={styles.infoBadge}>
                <Text numberOfLines={1} style={styles.infoBadgeText}>
                  {currentSourceName}
                </Text>
              </View>
            )}
            {adFilterRemovedBlocks > 0 && (
              <View style={[styles.infoBadge, styles.adFilterBadge]}>
                <Text numberOfLines={1} style={[styles.infoBadgeText, styles.adFilterBadgeText]}>
                  {`已去廣告 ${adFilterRemovedBlocks} 段`}
                </Text>
              </View>
            )}
          </View>
        )}
      </LinearGradient>

      <LinearGradient
        colors={["transparent", "rgba(0, 0, 0, 0.72)", "rgba(0, 0, 0, 0.94)"]}
        style={[
          styles.bottomControlsContainer,
          {
            paddingHorizontal: isMobile ? 10 : margins.horizontal,
            paddingBottom: isMobile ? 10 : margins.vertical,
            paddingTop: isMobile ? 16 : 32,
          },
        ]}
      >
        <PlayerProgressSection isMobile={isMobile} isTV={isTV} />

        <View
          testID="player-controls-button-row"
          style={[
            styles.bottomControls,
            isMobile && styles.mobileBottomControls,
            isTablet && styles.tabletBottomControls,
            isMobileLandscape && styles.mobileLandscapeBottomControls,
          ]}
        >
          <MediaButton
            onPress={setIntroEndTime}
            label="片頭"
            timeLabel={introEndTime ? formatDuration(introEndTime) : undefined}
            style={mediaButtonStyle}
            buttonStyle={mediaPressableStyle}
            labelStyle={mediaLabelStyle}
            timeLabelStyle={mediaTimeLabelStyle}
          >
            <ArrowDownToDot color="white" size={iconSize} />
          </MediaButton>

          <MediaButton
            onPress={onSeekBackward}
            label="-30秒"
            disabled={!canSeek}
            style={mediaButtonStyle}
            buttonStyle={mediaPressableStyle}
            labelStyle={mediaLabelStyle}
            timeLabelStyle={mediaTimeLabelStyle}
          >
            <Rewind color={canSeek ? "white" : "#666"} size={iconSize} />
          </MediaButton>

          <MediaButton
            onPress={onSeekBackward10}
            label="-10秒"
            disabled={!canSeek}
            style={mediaButtonStyle}
            buttonStyle={mediaPressableStyle}
            labelStyle={mediaLabelStyle}
            timeLabelStyle={mediaTimeLabelStyle}
          >
            <RotateCcw color={canSeek ? "white" : "#666"} size={iconSize} />
          </MediaButton>

          <MediaButton
            onPress={togglePlayPause}
            label={isPlaying ? "暫停" : "播放"}
            hasTVPreferredFocus={isTV && showControls}
            style={mediaButtonStyle}
            buttonStyle={mediaPressableStyle}
            labelStyle={mediaLabelStyle}
            timeLabelStyle={mediaTimeLabelStyle}
          >
            {isPlaying ? (
              <Pause color="white" size={iconSize} />
            ) : (
              <Play color="white" size={iconSize} />
            )}
          </MediaButton>

          <MediaButton
            onPress={onSeekForward}
            label="+30秒"
            disabled={!canSeek}
            style={mediaButtonStyle}
            buttonStyle={mediaPressableStyle}
            labelStyle={mediaLabelStyle}
            timeLabelStyle={mediaTimeLabelStyle}
          >
            <FastForward color={canSeek ? "white" : "#666"} size={iconSize} />
          </MediaButton>

          <MediaButton
            onPress={onPlayNextEpisode}
            label="下集"
            disabled={!hasNextEpisode}
            style={mediaButtonStyle}
            buttonStyle={mediaPressableStyle}
            labelStyle={mediaLabelStyle}
            timeLabelStyle={mediaTimeLabelStyle}
          >
            <SkipForward color={hasNextEpisode ? "white" : "#666"} size={iconSize} />
          </MediaButton>

          <MediaButton
            onPress={setOutroStartTime}
            label="片尾"
            timeLabel={outroStartTime ? formatDuration(outroStartTime) : undefined}
            style={mediaButtonStyle}
            buttonStyle={mediaPressableStyle}
            labelStyle={mediaLabelStyle}
            timeLabelStyle={mediaTimeLabelStyle}
          >
            <ArrowUpFromDot color="white" size={iconSize} />
          </MediaButton>

          <View
            style={[
              styles.buttonGroupDivider,
              isMobile && styles.mobileButtonGroupDivider,
              isTablet && styles.tabletButtonGroupDivider,
            ]}
            pointerEvents="none"
            accessible={false}
          />

          <MediaButton
            onPress={onOpenEpisodeModal}
            label="選集"
            style={mediaButtonStyle}
            buttonStyle={mediaPressableStyle}
            labelStyle={mediaLabelStyle}
            timeLabelStyle={mediaTimeLabelStyle}
          >
            <List color="white" size={iconSize} />
          </MediaButton>

          <MediaButton
            onPress={onOpenSpeedModal}
            label="倍速"
            timeLabel={playbackRate !== 1.0 ? `${playbackRate}x` : undefined}
            style={mediaButtonStyle}
            buttonStyle={mediaPressableStyle}
            labelStyle={mediaLabelStyle}
            timeLabelStyle={mediaTimeLabelStyle}
          >
            <Gauge color="white" size={iconSize} />
          </MediaButton>

          <MediaButton
            onPress={onOpenSourceModal}
            label="換源"
            style={mediaButtonStyle}
            buttonStyle={mediaPressableStyle}
            labelStyle={mediaLabelStyle}
            timeLabelStyle={mediaTimeLabelStyle}
          >
            <Tv color="white" size={iconSize} />
          </MediaButton>
        </View>
      </LinearGradient>
    </View>
  );
};

const styles = StyleSheet.create({
  controlsOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "transparent",
    justifyContent: "space-between",
  },
  topControls: {
    flexDirection: "column",
    justifyContent: "flex-start",
    alignItems: "center",
    gap: 8,
  },
  controlTitle: {
    color: "#F3F4F6",
    fontSize: 22,
    fontWeight: "bold",
    maxWidth: "92%",
    textAlign: "center",
    textShadowColor: "rgba(0, 0, 0, 0.85)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
  },
  infoBadge: {
    backgroundColor: "rgba(255, 255, 255, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.22)",
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    maxWidth: 260,
  },
  infoBadgeText: {
    color: "#F3F4F6",
    fontSize: 12,
    fontWeight: "600",
  },
  adFilterBadge: {
    backgroundColor: "rgba(52, 211, 153, 0.18)",
    borderColor: "rgba(52, 211, 153, 0.48)",
  },
  adFilterBadgeText: {
    color: "#6EE7B7",
  },
  timeText: {
    color: "#E5E7EB",
    fontSize: 16,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
    marginTop: 8,
  },
  timeTextScrubbing: {
    color: "#6EE7B7",
    fontSize: 18,
    fontWeight: "700",
  },
  mobileTimeText: {
    fontSize: 13,
    marginTop: 4,
  },
  bottomControlsContainer: {
    width: "100%",
    alignItems: "center",
  },
  bottomControls: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "flex-start",
    gap: 6,
    flexWrap: "wrap",
    marginTop: 16,
  },
  mobileBottomControls: {
    gap: 3,
    marginTop: 8,
  },
  mobileLandscapeBottomControls: {
    flexWrap: "nowrap",
  },
  tabletBottomControls: {
    gap: 4,
    marginTop: 12,
  },
  buttonGroupDivider: {
    width: 1,
    height: 30,
    backgroundColor: "rgba(255, 255, 255, 0.24)",
    marginHorizontal: 6,
    marginTop: 8,
    alignSelf: "flex-start",
  },
  mobileButtonGroupDivider: {
    height: 22,
    marginHorizontal: 3,
    marginTop: 5,
  },
  tabletButtonGroupDivider: {
    height: 26,
    marginHorizontal: 4,
    marginTop: 7,
  },
  compactMediaButton: {
    minWidth: 56,
    padding: 0,
  },
  compactMediaPressable: {
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  mobileMediaButton: {
    minWidth: 40,
    padding: 0,
  },
  mobileMediaPressable: {
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderWidth: 1.5,
    borderRadius: 8,
  },
  mobileMediaLabel: {
    fontSize: 10,
  },
  mobileMediaTimeLabel: {
    fontSize: 10,
    paddingHorizontal: 3,
  },
  tabletMediaButton: {
    minWidth: 50,
    padding: 0,
  },
  tabletMediaPressable: {
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderWidth: 2,
    borderRadius: 8,
  },
  progressBarContainer: {
    width: "100%",
    height: 14,
    justifyContent: "center",
    position: "relative",
    marginTop: 10,
  },
  mobileProgressBarContainer: {
    marginTop: 6,
  },
  progressBarDisabled: {
    opacity: 0.45,
  },
  progressBarBackground: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 4,
    height: 6,
    backgroundColor: "rgba(255, 255, 255, 0.28)",
    borderRadius: 3,
  },
  progressBarFilled: {
    position: "absolute",
    left: 0,
    top: 4,
    height: 6,
    backgroundColor: Colors.dark.focusBorder,
    borderRadius: 3,
  },
  progressThumb: {
    position: "absolute",
    top: 0,
    width: 14,
    height: 14,
    borderRadius: 7,
    marginLeft: -7,
    backgroundColor: Colors.dark.focusBorder,
    borderWidth: 2,
    borderColor: "#FFFFFF",
    shadowColor: Colors.dark.focusBorder,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.7,
    shadowRadius: 4,
    elevation: 4,
  },
  progressThumbScrubbing: {
    top: -3,
    width: 20,
    height: 20,
    borderRadius: 10,
    marginLeft: -10,
    shadowOpacity: 0.95,
    shadowRadius: 6,
    elevation: 6,
  },
  progressThumbDisabled: {
    opacity: 0.6,
  },
  progressBarTouchable: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 30,
    top: -8,
    zIndex: 10,
  },
  touchProgressBarHitArea: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 44,
    top: -15,
    zIndex: 10,
  },
  controlButton: {
    padding: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  topRightContainer: {
    padding: 10,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 44, // Match TouchableOpacity default size for alignment
  },
  resolutionText: {
    color: "white",
    fontSize: 16,
    fontWeight: "bold",
    backgroundColor: "rgba(0,0,0,0.5)",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
});
