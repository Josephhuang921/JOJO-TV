import React from "react";
import { View, Text, StyleSheet, Modal, FlatList } from "react-native";
import { StyledButton } from "./StyledButton";
import usePlayerStore from "@/stores/playerStore";
import { Colors } from "@/constants/Colors";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";

interface SpeedOption {
  rate: number;
  label: string;
}

const SPEED_OPTIONS: SpeedOption[] = [
  { rate: 0.5, label: "0.5x" },
  { rate: 0.75, label: "0.75x" },
  { rate: 1.0, label: "1x" },
  { rate: 1.25, label: "1.25x" },
  { rate: 1.5, label: "1.5x" },
  { rate: 1.75, label: "1.75x" },
  { rate: 2.0, label: "2x" },
];

export const SpeedSelectionModal: React.FC = () => {
  const { showSpeedModal, setShowSpeedModal, playbackRate, setPlaybackRate } = usePlayerStore();
  const { margins, typography, spacing } = useTvLayout();

  const onSelectSpeed = (rate: number) => {
    setPlaybackRate(rate);
    setShowSpeedModal(false);
  };

  const onClose = () => {
    setShowSpeedModal(false);
  };

  const numColumns = 7;
  const maxWidth = Math.min(820, margins.contentWidth);
  const maxHeight = Math.round(margins.contentHeight * 0.36);
  const pad = Math.min(20, spacing.modalPadding);
  const itemGap = 10;
  const cellWidth = Math.max(
    74,
    Math.floor((maxWidth - pad * 2 - 12 - itemGap * (numColumns - 1)) / numColumns)
  );

  if (!showSpeedModal) {
    return null;
  }

  return (
    <Modal visible={true} transparent={true} animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <TvSafeArea transparent style={styles.safeCenter}>
          <View
            style={[
              styles.dialog,
              {
                width: maxWidth,
                maxHeight,
                padding: pad,
              },
            ]}
          >
            <View style={styles.header}>
              <Text
                style={[
                  styles.modalTitle,
                  { fontSize: typography.sectionTitle, lineHeight: typography.sectionTitleLineHeight },
                ]}
              >
                播放速度
              </Text>
              <StyledButton
                text="關閉"
                onPress={onClose}
                variant="ghost"
                style={styles.closeButton}
                textStyle={{ fontSize: typography.tag }}
              />
            </View>

            <FlatList
              data={SPEED_OPTIONS}
              numColumns={numColumns}
              columnWrapperStyle={{ gap: itemGap, marginBottom: itemGap }}
              contentContainerStyle={styles.speedList}
              keyExtractor={(item) => `speed-${item.rate}`}
              renderItem={({ item }) => (
                <StyledButton
                  text={item.label}
                  onPress={() => onSelectSpeed(item.rate)}
                  isSelected={playbackRate === item.rate}
                  hasTVPreferredFocus={playbackRate === item.rate}
                  style={[styles.speedItem, { width: cellWidth }]}
                  textStyle={{ fontSize: typography.body, fontWeight: "700" }}
                />
              )}
            />
          </View>
        </TvSafeArea>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.32)",
  },
  safeCenter: {
    justifyContent: "flex-end",
    alignItems: "center",
  },
  dialog: {
    backgroundColor: "rgba(18, 21, 26, 0.90)",
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 14,
  },
  modalTitle: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  closeButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  speedList: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  speedItem: {
    paddingVertical: 12,
    minHeight: 52,
  },
});
