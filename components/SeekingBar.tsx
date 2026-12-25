import React from "react";
import { View, StyleSheet, Text } from "react-native";
import usePlayerStore from "@/stores/playerStore";
import { formatDuration } from "@/utils/formatTime";
import { resolveEffectiveDurationMillis } from "@/utils/playbackHelpers";
import { useTvLayout } from "@/components/TvSafeArea";

export const SeekingBar = () => {
  const isSeeking = usePlayerStore((s) => s.isSeeking);
  const seekPosition = usePlayerStore((s) => s.seekPosition);
  const lastSeekTargetMs = usePlayerStore((s) => s.lastSeekTargetMs);
  const estimatedDurationMillis = usePlayerStore((s) => s.estimatedDurationMillis);
  const isLoaded = usePlayerStore((s) => Boolean(s.status?.isLoaded));
  const realDurationMillis = usePlayerStore((s) =>
    s.status?.isLoaded ? s.status.durationMillis || 0 : 0
  );
  const { isTV, margins } = useTvLayout();

  if (!isSeeking || !isLoaded) {
    return null;
  }

  const { millis: durationMillis, isEstimated } = resolveEffectiveDurationMillis(
    realDurationMillis,
    estimatedDurationMillis
  );
  const safeRatio = Number.isFinite(seekPosition)
    ? Math.min(1, Math.max(0, seekPosition))
    : 0;
  const currentPositionMillis =
    durationMillis > 0 ? safeRatio * durationMillis : lastSeekTargetMs;
  const durationLabel =
    durationMillis > 0
      ? isEstimated
        ? `~${formatDuration(durationMillis)}`
        : formatDuration(durationMillis)
      : "--:--";

  return (
    <View
      style={[
        styles.seekingContainer,
        isTV && {
          left: margins.horizontal,
          right: margins.horizontal,
          bottom: margins.vertical + 24,
        },
      ]}
    >
      <Text style={styles.timeText}>
        {formatDuration(currentPositionMillis)} / {durationLabel}
      </Text>
      <View style={styles.seekingBarContainer}>
        <View style={styles.seekingBarBackground} />
        <View
          style={[
            styles.seekingBarFilled,
            {
              width: `${safeRatio * 100}%`,
            },
          ]}
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  seekingContainer: {
    position: "absolute",
    bottom: 80,
    left: "5%",
    right: "5%",
    alignItems: "center",
  },
  timeText: {
    color: "white",
    fontSize: 18,
    fontWeight: "bold",
    backgroundColor: "rgba(0,0,0,0.6)",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    marginBottom: 10,
  },
  seekingBarContainer: {
    width: "100%",
    height: 5,
    backgroundColor: "rgba(255, 255, 255, 0.3)",
    borderRadius: 2.5,
  },
  seekingBarBackground: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(255, 255, 255, 0.3)",
    borderRadius: 2.5,
  },
  seekingBarFilled: {
    height: "100%",
    backgroundColor: "#fff",
    borderRadius: 2.5,
  },
});
