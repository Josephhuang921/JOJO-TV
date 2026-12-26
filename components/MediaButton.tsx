import React, { ComponentProps } from "react";
import { StyledButton } from "./StyledButton";
import { StyleSheet, View, Text, StyleProp, TextStyle, ViewStyle } from "react-native";

type StyledButtonProps = ComponentProps<typeof StyledButton> & {
  label?: string;
  timeLabel?: string;
  buttonStyle?: StyleProp<ViewStyle>;
  labelStyle?: StyleProp<TextStyle>;
  timeLabelStyle?: StyleProp<TextStyle>;
};

export const MediaButton = React.memo<StyledButtonProps>(
  ({ label, timeLabel, style, buttonStyle, labelStyle, timeLabelStyle, ...props }) => (
    <View style={styles.wrapper}>
      <StyledButton
        {...props}
        style={style ? [styles.mediaControlButton, style] : styles.mediaControlButton}
        pressableStyle={buttonStyle}
        variant="ghost"
      />
      {(label || timeLabel) && (
        <View style={styles.captionRow}>
          {label ? <Text numberOfLines={1} style={[styles.labelText, labelStyle]}>{label}</Text> : null}
          {timeLabel ? <Text style={[styles.timeLabel, timeLabelStyle]}>{timeLabel}</Text> : null}
        </View>
      )}
    </View>
  )
);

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
