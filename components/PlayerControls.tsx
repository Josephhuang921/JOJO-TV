import React, { useCallback } from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { Pause, Play, SkipForward, FastForward, Rewind, List, Tv, ArrowDownToDot, ArrowUpFromDot, Gauge } from "lucide-react-native";
import { LinearGradient } from "expo-linear-gradient";
import { ThemedText } from "@/components/ThemedText";
import { MediaButton } from "@/components/MediaButton";

import usePlayerStore from "@/stores/playerStore";
import useDetailStore from "@/stores/detailStore";
import { useSources } from "@/stores/sourceStore";
import { formatDuration } from "@/utils/formatTime";
import { resolveEffectiveDurationMillis } from "@/utils/playbackHelpers";
import { useTvLayout } from "@/components/TvSafeArea";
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
const PlayerProgressSection = React.memo(() => {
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

  const { millis: durationMillis, isEstimated } = resolveEffectiveDurationMillis(
    realDurationMillis,
    estimatedDurationMillis
  );

  const rawProgress = isSeeking ? seekPosition : progressPosition;
  const progressRatio = Number.isFinite(rawProgress)
    ? Math.min(1, Math.max(0, rawProgress))
    : 0;
  const progressPercent = `${progressRatio * 100}%` as const;
  const displayedPositionMillis = isSeeking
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
  const showTimeText = isLoaded || isSeeking || durationMillis > 0;

  return (
    <>
      <View style={styles.progressBarContainer}>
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
            {
              left: progressPercent,
            },
          ]}
        />
        <Pressable style={styles.progressBarTouchable} focusable={false} accessible={false} />
      </View>

      <ThemedText style={styles.timeText}>
        {showTimeText
          ? `${formatDuration(displayedPositionMillis)} / ${durationLabel}`
          : "00:00 / --:--"}
      </ThemedText>
    </>
  );
});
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
            paddingHorizontal: margins.horizontal,
            paddingTop: margins.vertical,
            paddingBottom: 28,
          },
        ]}
      >
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.controlTitle,
            {
              fontSize: Math.max(20, typography.sectionTitle + 2),
              lineHeight: Math.max(28, typography.sectionTitleLineHeight + 2),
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
            paddingHorizontal: margins.horizontal,
            paddingBottom: margins.vertical,
            paddingTop: 32,
          },
        ]}
      >
        <PlayerProgressSection />

        <View style={styles.bottomControls}>
          <MediaButton
            onPress={setIntroEndTime}
            label="片頭"
            timeLabel={introEndTime ? formatDuration(introEndTime) : undefined}
            style={styles.compactMediaButton}
          >
            <ArrowDownToDot color="white" size={24} />
          </MediaButton>

          <MediaButton
            onPress={onSeekBackward}
            label="-30秒"
            disabled={!canSeek}
            style={styles.compactMediaButton}
          >
            <Rewind color={canSeek ? "white" : "#666"} size={24} />
          </MediaButton>

          <MediaButton
            onPress={togglePlayPause}
            label={isPlaying ? "暫停" : "播放"}
            hasTVPreferredFocus={showControls}
            style={styles.compactMediaButton}
          >
            {isPlaying ? (
              <Pause color="white" size={24} />
            ) : (
              <Play color="white" size={24} />
            )}
          </MediaButton>

          <MediaButton
            onPress={onSeekForward}
            label="+30秒"
            disabled={!canSeek}
            style={styles.compactMediaButton}
          >
            <FastForward color={canSeek ? "white" : "#666"} size={24} />
          </MediaButton>

          <MediaButton
            onPress={onPlayNextEpisode}
            label="下集"
            disabled={!hasNextEpisode}
            style={styles.compactMediaButton}
          >
            <SkipForward color={hasNextEpisode ? "white" : "#666"} size={24} />
          </MediaButton>

          <MediaButton
            onPress={setOutroStartTime}
            label="片尾"
            timeLabel={outroStartTime ? formatDuration(outroStartTime) : undefined}
            style={styles.compactMediaButton}
          >
            <ArrowUpFromDot color="white" size={24} />
          </MediaButton>

          <View
            style={styles.buttonGroupDivider}
            pointerEvents="none"
            accessible={false}
          />

          <MediaButton
            onPress={onOpenEpisodeModal}
            label="選集"
            style={styles.compactMediaButton}
          >
            <List color="white" size={24} />
          </MediaButton>

          <MediaButton
            onPress={onOpenSpeedModal}
            label="倍速"
            timeLabel={playbackRate !== 1.0 ? `${playbackRate}x` : undefined}
            style={styles.compactMediaButton}
          >
            <Gauge color="white" size={24} />
          </MediaButton>

          <MediaButton
            onPress={onOpenSourceModal}
            label="換源"
            style={styles.compactMediaButton}
          >
            <Tv color="white" size={24} />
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
  bottomControlsContainer: {
    width: "100%",
    alignItems: "center",
  },
  bottomControls: {
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "flex-start",
    gap: 10,
    flexWrap: "wrap",
    marginTop: 16,
  },
  buttonGroupDivider: {
    width: 1,
    height: 32,
    backgroundColor: "rgba(255, 255, 255, 0.24)",
    marginHorizontal: 10,
    marginTop: 10,
    alignSelf: "flex-start",
  },
  compactMediaButton: {
    minWidth: 68,
    padding: 10,
  },
  progressBarContainer: {
    width: "100%",
    height: 14,
    justifyContent: "center",
    position: "relative",
    marginTop: 10,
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
  progressBarTouchable: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 30,
    top: -8,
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
