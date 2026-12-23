import React from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { Pause, Play, SkipForward, FastForward, List, Tv, ArrowDownToDot, ArrowUpFromDot, Gauge } from "lucide-react-native";
import { LinearGradient } from "expo-linear-gradient";
import { ThemedText } from "@/components/ThemedText";
import { MediaButton } from "@/components/MediaButton";

import usePlayerStore from "@/stores/playerStore";
import useDetailStore from "@/stores/detailStore";
import { useSources } from "@/stores/sourceStore";
import { formatDuration } from "@/utils/formatTime";
import { useTvLayout } from "@/components/TvSafeArea";

interface PlayerControlsProps {
  showControls: boolean;
  setShowControls: (show: boolean) => void;
}

export const PlayerControls: React.FC<PlayerControlsProps> = ({ showControls, setShowControls }) => {
  const {
    currentEpisodeIndex,
    episodes,
    status,
    isSeeking,
    seekPosition,
    progressPosition,
    playbackRate,
    togglePlayPause,
    seek,
    playEpisode,
    setShowEpisodeModal,
    setShowSourceModal,
    setShowSpeedModal,
    setIntroEndTime,
    setOutroStartTime,
    introEndTime,
    outroStartTime,
  } = usePlayerStore();

  const { detail } = useDetailStore();
  const resources = useSources();
  const { margins, typography } = useTvLayout();

  const videoTitle = detail?.title || "";
  const currentEpisode = episodes[currentEpisodeIndex];
  const currentEpisodeTitle = currentEpisode?.title;
  const currentSource = resources.find((r) => r.source === detail?.source);
  const currentSourceName = currentSource?.source_name;
  const hasNextEpisode = currentEpisodeIndex < (episodes.length || 0) - 1;
  const canSeek = Boolean(status?.isLoaded && status.durationMillis);
  const episodeBadge =
    episodes.length > 1 ? `第 ${currentEpisodeIndex + 1} / ${episodes.length} 集` : undefined;

  const onPlayNextEpisode = () => {
    if (hasNextEpisode) {
      playEpisode(currentEpisodeIndex + 1);
    }
  };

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
          numberOfLines={2}
          ellipsizeMode="tail"
          style={[
            styles.controlTitle,
            {
              fontSize: Math.max(18, typography.sectionTitle),
              lineHeight: Math.max(25, typography.sectionTitleLineHeight),
            },
          ]}
        >
          {videoTitle}
          {currentEpisodeTitle ? ` - ${currentEpisodeTitle}` : ""}
          {episodeBadge && !currentEpisodeTitle?.includes(String(currentEpisodeIndex + 1))
            ? ` · ${episodeBadge}`
            : ""}
          {currentSourceName ? ` (${currentSourceName})` : ""}
        </Text>
      </LinearGradient>

      <LinearGradient
        colors={["transparent", "rgba(0, 0, 0, 0.56)", "rgba(0, 0, 0, 0.86)"]}
        style={[
          styles.bottomControlsContainer,
          {
            paddingHorizontal: margins.horizontal,
            paddingBottom: margins.vertical,
            paddingTop: 32,
          },
        ]}
      >
        <View style={styles.progressBarContainer}>
          <View style={styles.progressBarBackground} />
          <View
            style={[
              styles.progressBarFilled,
              {
                width: `${(isSeeking ? seekPosition : progressPosition) * 100}%`,
              },
            ]}
          />
          <Pressable style={styles.progressBarTouchable} focusable={false} accessible={false} />
        </View>

        <ThemedText style={styles.timeText}>
          {status?.isLoaded
            ? `${formatDuration(status.positionMillis)} / ${formatDuration(status.durationMillis || 0)}`
            : "00:00 / 00:00"}
        </ThemedText>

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
            onPress={togglePlayPause}
            label={status?.isLoaded && status.isPlaying ? "暫停" : "播放"}
            hasTVPreferredFocus={showControls}
            style={styles.compactMediaButton}
          >
            {status?.isLoaded && status.isPlaying ? (
              <Pause color="white" size={24} />
            ) : (
              <Play color="white" size={24} />
            )}
          </MediaButton>

          <MediaButton
            onPress={() => seek(30000)}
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

          <MediaButton
            onPress={() => setShowEpisodeModal(true)}
            label="選集"
            style={styles.compactMediaButton}
          >
            <List color="white" size={24} />
          </MediaButton>

          <MediaButton
            onPress={() => setShowSpeedModal(true)}
            label="倍速"
            timeLabel={playbackRate !== 1.0 ? `${playbackRate}x` : undefined}
            style={styles.compactMediaButton}
          >
            <Gauge color="white" size={24} />
          </MediaButton>

          <MediaButton
            onPress={() => setShowSourceModal(true)}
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
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  controlTitle: {
    color: "#F3F4F6",
    fontSize: 22,
    fontWeight: "bold",
    flex: 1,
    textAlign: "center",
    marginHorizontal: 16,
    textShadowColor: "rgba(0, 0, 0, 0.85)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 4,
  },
  timeText: {
    color: "#E5E7EB",
    fontSize: 16,
    fontWeight: "600",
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
  compactMediaButton: {
    minWidth: 68,
    padding: 10,
  },
  progressBarContainer: {
    width: "100%",
    height: 8,
    position: "relative",
    marginTop: 10,
  },
  progressBarBackground: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 8,
    backgroundColor: "rgba(255, 255, 255, 0.3)",
    borderRadius: 4,
  },
  progressBarFilled: {
    position: "absolute",
    left: 0,
    height: 8,
    backgroundColor: "#fff",
    borderRadius: 4,
  },
  progressBarTouchable: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 30,
    top: -10,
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
