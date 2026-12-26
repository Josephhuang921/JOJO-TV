import React, { useEffect, useState } from "react";
import { View, Text, StyleSheet, Modal, FlatList, ScrollView } from "react-native";
import { StyledButton } from "./StyledButton";
import usePlayerStore from "@/stores/playerStore";
import { Colors } from "@/constants/Colors";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";

interface EpisodeSelectionModalProps {}

export const EpisodeSelectionModal: React.FC<EpisodeSelectionModalProps> = () => {
  const { showEpisodeModal, episodes, currentEpisodeIndex, playEpisode, setShowEpisodeModal } = usePlayerStore();
  const { margins, typography, spacing } = useTvLayout();
  const { deviceType, isPortrait, screenWidth, screenHeight } = useResponsiveLayout();
  const isTV = deviceType === "tv";
  const isMobile = deviceType === "mobile";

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

  const numColumns = isTV
    ? 6
    : isMobile
    ? isPortrait
      ? 4
      : screenWidth >= 700
      ? 6
      : 5
    : isPortrait
    ? 5
    : 6;
  const maxWidth = isTV
    ? margins.contentWidth
    : Math.min(Math.max(0, screenWidth - 24), margins.contentWidth);
  const maxHeight = isTV
    ? Math.round(margins.contentHeight * 0.46)
    : Math.round(screenHeight * (isMobile ? (isPortrait ? 0.65 : 0.78) : isPortrait ? 0.55 : 0.68));
  const pad = isMobile ? 12 : Math.min(20, spacing.modalPadding);
  const itemGap = isMobile ? 8 : 10;
  const availableListWidth = Math.max(0, maxWidth - pad * 2 - 12 - itemGap * (numColumns - 1));
  const computedCellWidth = Math.floor(availableListWidth / numColumns);
  const cellWidth = isTV ? Math.max(84, computedCellWidth) : Math.max(52, computedCellWidth);
  const compactPressableStyle = isMobile ? styles.mobileItemPressable : undefined;

  if (!showEpisodeModal) {
    return null;
  }

  const groupButtons =
    episodes.length > episodeGroupSize
      ? Array.from({ length: Math.ceil(episodes.length / episodeGroupSize) }, (_, groupIndex) => (
          <StyledButton
            key={groupIndex}
            text={`${groupIndex * episodeGroupSize + 1}-${Math.min(
              (groupIndex + 1) * episodeGroupSize,
              episodes.length
            )}`}
            onPress={() => setSelectedEpisodeGroup(groupIndex)}
            isSelected={selectedEpisodeGroup === groupIndex}
            style={styles.episodeGroupButton}
            pressableStyle={compactPressableStyle}
            textStyle={{ fontSize: isMobile ? 12 : typography.cardMeta }}
          />
        ))
      : null;

  return (
    <Modal visible={true} transparent={true} animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <TvSafeArea transparent style={styles.safeCenter}>
          <View
            testID="episode-selection-dialog"
            style={[
              styles.dialog,
              {
                width: maxWidth,
                maxHeight,
                padding: pad,
              },
            ]}
          >
            <View style={[styles.header, isMobile && styles.mobileHeader]}>
              <Text
                style={[
                  styles.modalTitle,
                  { fontSize: isMobile ? 15 : typography.sectionTitle, lineHeight: isMobile ? 21 : typography.sectionTitleLineHeight },
                ]}
              >
                選擇劇集（共 {episodes.length} 集）
              </Text>
              <StyledButton
                text="關閉"
                onPress={onClose}
                variant="ghost"
                style={styles.closeButton}
                pressableStyle={compactPressableStyle}
                textStyle={{ fontSize: isMobile ? 13 : typography.tag }}
              />
            </View>

            {groupButtons &&
              (isTV ? (
                <View style={styles.episodeGroupContainer}>{groupButtons}</View>
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.mobileGroupScroll}
                  contentContainerStyle={styles.mobileGroupContainer}
                >
                  {groupButtons}
                </ScrollView>
              ))}

            <FlatList
              key={`episodes-grid-${numColumns}`}
              data={episodes.slice(
                selectedEpisodeGroup * episodeGroupSize,
                (selectedEpisodeGroup + 1) * episodeGroupSize
              )}
              numColumns={numColumns}
              columnWrapperStyle={{ gap: itemGap, marginBottom: itemGap }}
              contentContainerStyle={styles.episodeList}
              style={styles.episodeFlatList}
              keyExtractor={(_, index) => `episode-${selectedEpisodeGroup * episodeGroupSize + index}`}
              renderItem={({ item, index }) => {
                const absoluteIndex = selectedEpisodeGroup * episodeGroupSize + index;
                return (
                  <StyledButton
                    text={item.title || `第 ${absoluteIndex + 1} 集`}
                    onPress={() => onSelectEpisode(absoluteIndex)}
                    isSelected={currentEpisodeIndex === absoluteIndex}
                    hasTVPreferredFocus={isTV && currentEpisodeIndex === absoluteIndex}
                    style={[
                      isMobile ? styles.mobileEpisodeItem : styles.episodeItem,
                      { width: cellWidth },
                    ]}
                    pressableStyle={compactPressableStyle}
                    textStyle={{
                      fontSize: isMobile ? 12 : typography.tag,
                      lineHeight: isMobile ? 17 : typography.tagLineHeight,
                    }}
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
  mobileHeader: {
    marginBottom: 8,
  },
  modalTitle: {
    color: "#FFFFFF",
    fontWeight: "700",
    flexShrink: 1,
  },
  closeButton: {
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  episodeFlatList: {
    flexShrink: 1,
  },
  episodeList: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  episodeItem: {
    paddingVertical: 6,
    minHeight: 46,
  },
  mobileEpisodeItem: {
    paddingVertical: 2,
    minHeight: 38,
  },
  mobileItemPressable: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderWidth: 1.5,
    borderRadius: 8,
  },
  episodeGroupContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-start",
    gap: 8,
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  mobileGroupScroll: {
    flexGrow: 0,
    marginBottom: 8,
  },
  mobileGroupContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
  },
  episodeGroupButton: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
});
