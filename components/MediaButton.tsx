import React, { ComponentProps } from "react";
import { StyledButton } from "./StyledButton";
import { StyleSheet, View, Text } from "react-native";

type StyledButtonProps = ComponentProps<typeof StyledButton> & {
  label?: string;
  timeLabel?: string;
};

export const MediaButton = React.memo<StyledButtonProps>(({ label, timeLabel, style, ...props }) => (
  <View style={styles.wrapper}>
    <StyledButton
      {...props}
      style={style ? [styles.mediaControlButton, style] : styles.mediaControlButton}
      variant="ghost"
    />
    {(label || timeLabel) && (
      <View style={styles.captionRow}>
        {label ? <Text style={styles.labelText}>{label}</Text> : null}
        {timeLabel ? <Text style={styles.timeLabel}>{timeLabel}</Text> : null}
      </View>
    )}
  </View>
));

MediaButton.displayName = "MediaButton";

const styles = StyleSheet.create({
  wrapper: {
    alignItems: "center",
  },
  mediaControlButton: {
    padding: 12,
    minWidth: 80,
  },
  captionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    marginTop: 4,
  },
  labelText: {
    color: "#E5E7EB",
    fontSize: 12,
    fontWeight: "600",
  },
  timeLabel: {
    color: "#34D399",
    fontSize: 12,
    fontWeight: "700",
    backgroundColor: "rgba(0,0,0,0.65)",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
});
