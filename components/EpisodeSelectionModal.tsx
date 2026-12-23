import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, Modal, FlatList } from "react-native";
import { StyledButton } from "./StyledButton";
import usePlayerStore from "@/stores/playerStore";
import { Colors } from "@/constants/Colors";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";

interface EpisodeSelectionModalProps {}

export const EpisodeSelectionModal: React.FC<EpisodeSelectionModalProps> = () => {
  const { showEpisodeModal, episodes, currentEpisodeIndex, playEpisode, setShowEpisodeModal } = usePlayerStore();
  const { margins, typography, spacing } = useTvLayout();

  const [episodeGroupSize] = useState(30);
  const [selectedEpisodeGroup, setSelectedEpisodeGroup] = useState(
    Math.max(0, Math.floor(currentEpisodeIndex / episodeGroupSize))
  );

  useEffect(() => {
    if (showEpisodeModal) {
      setSelectedEpisodeGroup(Math.max(0, Math.floor(currentEpisodeIndex / episodeGroupSize)));
    }
  }, [showEpisodeModal, currentEpisodeIndex, episodeGroupSize]);

  const onSelectEpisode = (index: number) => {
    playEpisode(index);
    setShowEpisodeModal(false);
  };

  const onClose = () => {
    setShowEpisodeModal(false);
  };

  const numColumns = 6;
  const maxWidth = margins.contentWidth;
  const maxHeight = Math.round(margins.contentHeight * 0.46);
  const pad = Math.min(20, spacing.modalPadding);
  const itemGap = 10;
  const cellWidth = Math.max(
    84,
    Math.floor((maxWidth - pad * 2 - 12 - itemGap * (numColumns - 1)) / numColumns)
  );

  if (!showEpisodeModal) {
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
                選擇劇集（共 {episodes.length} 集）
              </Text>
              <StyledButton
                text="關閉"
                onPress={onClose}
                variant="ghost"
                style={styles.closeButton}
                textStyle={{ fontSize: typography.tag }}
              />
            </View>

            {episodes.length > episodeGroupSize && (
              <View style={styles.episodeGroupContainer}>
                {Array.from({ length: Math.ceil(episodes.length / episodeGroupSize) }, (_, groupIndex) => (
                  <StyledButton
                    key={groupIndex}
                    text={`${groupIndex * episodeGroupSize + 1}-${Math.min(
                      (groupIndex + 1) * episodeGroupSize,
                      episodes.length
                    )}`}
                    onPress={() => setSelectedEpisodeGroup(groupIndex)}
                    isSelected={selectedEpisodeGroup === groupIndex}
                    style={styles.episodeGroupButton}
                    textStyle={{ fontSize: typography.cardMeta }}
                  />
                ))}
              </View>
            )}

            <FlatList
              data={episodes.slice(
                selectedEpisodeGroup * episodeGroupSize,
                (selectedEpisodeGroup + 1) * episodeGroupSize
              )}
              numColumns={numColumns}
              columnWrapperStyle={{ gap: itemGap, marginBottom: itemGap }}
              contentContainerStyle={styles.episodeList}
              keyExtractor={(_, index) => `episode-${selectedEpisodeGroup * episodeGroupSize + index}`}
              renderItem={({ item, index }) => {
                const absoluteIndex = selectedEpisodeGroup * episodeGroupSize + index;
                return (
                  <StyledButton
                    text={item.title || `第 ${absoluteIndex + 1} 集`}
                    onPress={() => onSelectEpisode(absoluteIndex)}
                    isSelected={currentEpisodeIndex === absoluteIndex}
                    hasTVPreferredFocus={currentEpisodeIndex === absoluteIndex}
                    style={[styles.episodeItem, { width: cellWidth }]}
                    textStyle={{ fontSize: typography.tag, lineHeight: typography.tagLineHeight }}
                  />
                );
              }}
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
    backgroundColor: "rgba(0, 0, 0, 0.34)",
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
  episodeList: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  episodeItem: {
    paddingVertical: 6,
    minHeight: 46,
  },
  episodeGroupContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-start",
    gap: 8,
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  episodeGroupButton: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
});
