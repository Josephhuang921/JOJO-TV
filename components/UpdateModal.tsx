import React from "react";
import { Modal, View, StyleSheet, ActivityIndicator, Platform, ScrollView } from "react-native";
import { useUpdateStore } from "../stores/updateStore";
import { Colors } from "../constants/Colors";
import { StyledButton } from "./StyledButton";
import { ThemedText } from "./ThemedText";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";

export function UpdateModal() {
  const {
    showUpdateModal,
    currentVersion,
    remoteVersion,
    downloading,
    downloadProgress,
    error,
    setShowUpdateModal,
    startDownload,
    installUpdate,
    skipThisVersion,
    downloadedPath,
  } = useUpdateStore();

  const updateButtonRef = React.useRef<View>(null);
  const laterButtonRef = React.useRef<View>(null);
  const skipButtonRef = React.useRef<View>(null);
  const { isTV, margins } = useTvLayout();

  async function handleUpdate() {
    if (!downloading && !downloadedPath) {
      // 开始下载
      await startDownload();
    } else if (downloadedPath) {
      // 已下载完成，安装
      await installUpdate();
    }
  }

  function handleLater() {
    setShowUpdateModal(false);
  }

  async function handleSkip() {
    await skipThisVersion();
  }

  React.useEffect(() => {
    if (showUpdateModal && Platform.isTV) {
      // TV平台自动聚焦到更新按钮
      setTimeout(() => {
        updateButtonRef.current?.focus();
      }, 100);
    }
  }, [showUpdateModal]);

  const getButtonText = () => {
    if (downloading) {
      return `下載中 ${downloadProgress}%`;
    } else if (downloadedPath) {
      return "立即安裝";
    } else {
      return "立即更新";
    }
  };

  if (!showUpdateModal) {
    return null;
  }

  return (
    <Modal visible={true} transparent animationType="fade" onRequestClose={handleLater}>
      <View style={styles.overlay}>
        <TvSafeArea transparent style={styles.safeCenter}>
          <ScrollView contentContainerStyle={styles.scrollCenter} showsVerticalScrollIndicator={false}>
            <View
              style={[
                styles.container,
                isTV && { width: Math.min(520, margins.contentWidth), maxHeight: margins.contentHeight },
              ]}
            >
              <ThemedText style={styles.title}>發現新版本</ThemedText>

              <View style={styles.versionInfo}>
                <ThemedText style={styles.versionText}>目前版本: v{currentVersion}</ThemedText>
                <ThemedText style={styles.arrow}>→</ThemedText>
                <ThemedText style={[styles.versionText, styles.newVersion]}>新版本: v{remoteVersion}</ThemedText>
              </View>

              {downloading && (
                <View style={styles.progressContainer}>
                  <View style={styles.progressBar}>
                    <View style={[styles.progressFill, { width: `${downloadProgress}%` }]} />
                  </View>
                  <ThemedText style={styles.progressText}>{downloadProgress}%</ThemedText>
                </View>
              )}

              {error && <ThemedText style={styles.errorText}>{error}</ThemedText>}

              <View style={styles.buttonContainer}>
                <StyledButton
                  ref={updateButtonRef}
                  onPress={handleUpdate}
                  disabled={downloading && !downloadedPath}
                  variant="primary"
                  style={styles.button}
                >
                  {downloading && !downloadedPath ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <ThemedText style={styles.buttonText}>{getButtonText()}</ThemedText>
                  )}
                </StyledButton>

                {!downloading && !downloadedPath && (
                  <>
                    <StyledButton ref={laterButtonRef} onPress={handleLater} variant="default" style={styles.button}>
                      <ThemedText style={styles.buttonText}>稍後再說</ThemedText>
                    </StyledButton>

                    <StyledButton ref={skipButtonRef} onPress={handleSkip} variant="ghost" style={styles.button}>
                      <ThemedText style={styles.buttonText}>略過此版本</ThemedText>
                    </StyledButton>
                  </>
                )}
              </View>
            </View>
          </ScrollView>
        </TvSafeArea>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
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
  container: {
    backgroundColor: Colors.dark.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    padding: 24,
    width: Platform.isTV ? 500 : "90%",
    maxWidth: 520,
    alignItems: "center",
  },
  title: {
    fontSize: Platform.isTV ? 28 : 24,
    fontWeight: "bold",
    color: Colors.dark.text,
    marginBottom: 20,
    paddingTop: 12,
  },
  versionInfo: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 24,
  },
  versionText: {
    fontSize: Platform.isTV ? 18 : 16,
    color: Colors.dark.text,
  },
  newVersion: {
    color: Colors.dark.primary || "#00bb5e",
    fontWeight: "bold",
  },
  arrow: {
    fontSize: Platform.isTV ? 20 : 18,
    color: Colors.dark.text,
    marginHorizontal: 12,
  },
  progressContainer: {
    width: "100%",
    marginBottom: 20,
  },
  progressBar: {
    height: 6,
    backgroundColor: Colors.dark.border,
    borderRadius: 3,
    overflow: "hidden",
    marginBottom: 8,
  },
  progressFill: {
    height: "100%",
    backgroundColor: Colors.dark.primary || "#00bb5e",
  },
  progressText: {
    fontSize: Platform.isTV ? 16 : 14,
    color: Colors.dark.text,
    textAlign: "center",
  },
  errorText: {
    fontSize: Platform.isTV ? 16 : 14,
    color: "#ff4444",
    marginBottom: 16,
    textAlign: "center",
  },
  buttonContainer: {
    width: "100%",
    gap: 12,
    justifyContent: "center", // 居中对齐
    alignItems: "center",
  },
  button: {
    width: "80%",
  },

  buttonText: {
    fontSize: Platform.isTV ? 18 : 16,
    fontWeight: "600",
    color: "#fff",
  },
});
