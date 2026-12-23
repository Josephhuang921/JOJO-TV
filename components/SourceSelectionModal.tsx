import React from "react";
import { View, Text, StyleSheet, Modal, FlatList } from "react-native";
import Toast from "react-native-toast-message";
import { StyledButton } from "./StyledButton";
import useDetailStore from "@/stores/detailStore";
import usePlayerStore from "@/stores/playerStore";
import { Colors } from "@/constants/Colors";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";
import { getSourceAdFilterBadge } from "@/utils/sourceAdFilter";
import Logger from '@/utils/Logger';

const logger = Logger.withTag('SourceSelectionModal');

export const SourceSelectionModal: React.FC = () => {
  const { showSourceModal, setShowSourceModal, loadVideo, currentEpisodeIndex, status } = usePlayerStore();
  const { searchResults, detail, setDetail, failedSources } = useDetailStore();
  const { margins, typography, spacing } = useTvLayout();

  const onSelectSource = (index: number) => {
    const newDetail = searchResults[index];
    logger.debug("onSelectSource", index, newDetail?.source, detail?.source);
    if (newDetail && newDetail.source !== detail?.source) {
      const episodesLength = newDetail.episodes?.length || 0;
      if (episodesLength === 0) {
        Toast.show({
          type: "error",
          text1: "此來源無可用集數",
          text2: `已保留目前來源 ${detail?.source_name || ""}`,
        });
        setShowSourceModal(false);
        return;
      }

      let targetEpisodeIndex = currentEpisodeIndex;
      let targetPosition: number | undefined = status?.isLoaded ? status.positionMillis : undefined;
      if (currentEpisodeIndex >= episodesLength) {
        targetEpisodeIndex = Math.max(0, episodesLength - 1);
        targetPosition = 0;
        Toast.show({
          type: "info",
          text1: "來源集數較少",
          text2: `已自動切換至第 ${targetEpisodeIndex + 1} 集`,
        });
      }

      setDetail(newDetail);

      loadVideo({
        source: newDetail.source,
        id: newDetail.id.toString(),
        episodeIndex: targetEpisodeIndex,
        title: newDetail.title,
        position: targetPosition,
      });
    }
    setShowSourceModal(false);
  };

  const onClose = () => {
    setShowSourceModal(false);
  };

  const maxWidth = Math.min(380, Math.max(260, Math.round(margins.contentWidth * 0.32)));
  const maxHeight = Math.round(margins.contentHeight * 0.92);
  const pad = Math.min(20, spacing.modalPadding);
  const itemGap = 10;
  const cellWidth = Math.max(180, maxWidth - pad * 2 - 12);

  if (!showSourceModal) {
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
                選擇播放源（共 {searchResults.length} 個）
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
              data={searchResults}
              contentContainerStyle={[styles.sourceList, { gap: itemGap }]}
              keyExtractor={(item, index) => `source-${item.source}-${index}`}
              renderItem={({ item, index }) => {
                const isSelected = detail?.source === item.source;
                const isFailed = failedSources.has(item.source);
                const adBadge = getSourceAdFilterBadge(item.source_name);
                return (
                  <StyledButton
                    onPress={() => onSelectSource(index)}
                    isSelected={isSelected}
                    hasTVPreferredFocus={isSelected}
                    style={[styles.sourceItem, { width: cellWidth }, isFailed && styles.sourceItemFailed]}
                  >
                    <View style={styles.sourceItemContent}>
                      <View style={styles.sourceTitleRow}>
                        <Text
                          style={[
                            styles.sourceItemText,
                            { fontSize: typography.tag, lineHeight: typography.tagLineHeight },
                            isFailed && styles.sourceItemTextFailed,
                          ]}
                          numberOfLines={1}
                        >
                          {item.source_name}
                        </Text>
                        {adBadge && (
                          <View
                            style={[
                              styles.adBadge,
                              adBadge === "可去廣告" ? styles.adBadgeFriendly : styles.adBadgeHard,
                            ]}
                          >
                            <Text
                              style={[
                                styles.adBadgeText,
                                adBadge === "可去廣告"
                                  ? styles.adBadgeTextFriendly
                                  : styles.adBadgeTextHard,
                              ]}
                              numberOfLines={1}
                            >
                              {adBadge}
                            </Text>
                          </View>
                        )}
                      </View>
                      {(item.resolution || isFailed) && (
                        <Text
                          style={[
                            styles.sourceMetaText,
                            { fontSize: typography.cardMeta, lineHeight: typography.cardMetaLineHeight },
                            isFailed && styles.sourceFailedBadgeText,
                          ]}
                          numberOfLines={1}
                        >
                          {isFailed ? "失效" : item.resolution}
                          {isFailed && item.resolution ? ` · ${item.resolution}` : ""}
                        </Text>
                      )}
                    </View>
                  </StyledButton>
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
    justifyContent: "center",
    alignItems: "flex-end",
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
  sourceList: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  sourceItem: {
    paddingVertical: 8,
    minHeight: 56,
  },
  sourceItemFailed: {
    opacity: 0.55,
  },
  sourceItemContent: {
    alignItems: "center",
    justifyContent: "center",
    maxWidth: "100%",
  },
  sourceTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    maxWidth: "100%",
  },
  sourceItemText: {
    color: "#FFFFFF",
    fontWeight: "600",
    flexShrink: 1,
  },
  adBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    flexShrink: 0,
  },
  adBadgeFriendly: {
    backgroundColor: "rgba(16, 185, 129, 0.18)",
    borderColor: "rgba(52, 211, 153, 0.6)",
  },
  adBadgeHard: {
    backgroundColor: "rgba(245, 158, 11, 0.18)",
    borderColor: "rgba(251, 191, 36, 0.55)",
  },
  adBadgeText: {
    fontSize: 11,
    fontWeight: "600",
  },
  adBadgeTextFriendly: {
    color: "#6EE7B7",
  },
  adBadgeTextHard: {
    color: "#FCD34D",
  },
  sourceItemTextFailed: {
    color: "#9CA3AF",
  },
  sourceMetaText: {
    color: "#93C5FD",
    marginTop: 2,
  },
  sourceFailedBadgeText: {
    color: "#F87171",
    fontWeight: "600",
  },
});
