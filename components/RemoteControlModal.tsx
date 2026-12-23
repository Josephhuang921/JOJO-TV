import React from "react";
import { Modal, View, StyleSheet, ScrollView } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { useRemoteControlStore } from "@/stores/remoteControlStore";
import { ThemedView } from "./ThemedView";
import { ThemedText } from "./ThemedText";
import { StyledButton } from "./StyledButton";
import { Colors } from "@/constants/Colors";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";

export const RemoteControlModal: React.FC = () => {
  const { isModalVisible, hideModal, serverUrl, error } = useRemoteControlStore();
  const { isTV, margins, typography } = useTvLayout();

  const qrSize = isTV ? Math.min(220, Math.max(150, Math.round(margins.contentHeight * 0.36))) : 200;

  if (!isModalVisible) {
    return null;
  }

  return (
    <Modal animationType="fade" transparent={true} visible={true} onRequestClose={hideModal}>
      <View style={styles.backdrop}>
        <TvSafeArea transparent style={styles.safeCenter}>
          <ScrollView
            contentContainerStyle={styles.scrollCenter}
            showsVerticalScrollIndicator={false}
          >
            <ThemedView
              style={[
                styles.modalContent,
                isTV && { maxWidth: Math.min(460, margins.contentWidth), maxHeight: margins.contentHeight },
              ]}
            >
              <ThemedText
                style={[
                  styles.title,
                  isTV && { fontSize: typography.sectionTitle, lineHeight: typography.sectionTitleLineHeight },
                ]}
              >
                手機掃碼輸入
              </ThemedText>
              <View style={[styles.qrContainer, { width: qrSize + 20, height: qrSize + 20 }]}>
                {serverUrl ? (
                  <QRCode value={serverUrl} size={qrSize} backgroundColor="white" color="black" />
                ) : (
                  <ThemedText style={styles.statusText}>
                    {error ? `錯誤：${error}` : "正在產生 QR Code..."}
                  </ThemedText>
                )}
              </View>
              <ThemedText
                style={[
                  styles.instructions,
                  isTV && { fontSize: typography.body, lineHeight: typography.bodyLineHeight },
                ]}
              >
                使用手機掃描上方 QR Code，即可在瀏覽器中向電視傳送文字，或直接開啟：{serverUrl}
              </ThemedText>
              <StyledButton text="關閉" onPress={hideModal} style={styles.button} variant="primary" hasTVPreferredFocus />
            </ThemedView>
          </ScrollView>
        </TvSafeArea>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(10, 12, 14, 0.78)",
  },
  safeCenter: {
    justifyContent: "center",
    alignItems: "center",
  },
  scrollCenter: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: 8,
  },
  modalContent: {
    width: "88%",
    maxWidth: 440,
    padding: 24,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    backgroundColor: Colors.dark.surface,
    alignItems: "center",
  },
  title: {
    fontSize: 22,
    fontWeight: "bold",
    marginBottom: 14,
  },
  qrContainer: {
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#f0f0f0",
    borderRadius: 10,
    marginBottom: 18,
  },
  statusText: {
    textAlign: "center",
    fontSize: 15,
    color: "#111827",
    paddingHorizontal: 10,
  },
  instructions: {
    textAlign: "center",
    marginBottom: 20,
    fontSize: 15,
    lineHeight: 22,
    color: Colors.dark.textMuted,
  },
  button: {
    width: "100%",
  },
});
