import React, { useRef, useState, useEffect, useMemo, useCallback } from "react";
import { View, StyleSheet, Text, ActivityIndicator } from "react-native";
import { Video, ResizeMode, AVPlaybackStatus } from "expo-av";
import { useKeepAwake } from "expo-keep-awake";
import { Colors } from "@/constants/Colors";
import { useTvLayout } from "@/components/TvSafeArea";
import {
  acquireAudioVolumeSession,
  applyAudioVolumeMode,
  releaseAudioVolumeSession,
} from "@/services/audioVolume";
import { useSettingsStore } from "@/stores/settingsStore";
import Logger from "@/utils/Logger";

const logger = Logger.withTag("LivePlayer");

export interface LiveChannelOverlayInfo {
  index: number; // 1-based sequence number
  total: number;
  name: string;
  group: string;
  prevName?: string;
  nextName?: string;
  epgNow?: string;
  epgNext?: string;
}

interface LivePlayerProps {
  streamUrl: string | null;
  channelTitle?: string | null;
  overlayInfo?: LiveChannelOverlayInfo | null;
  emptyMessage?: string;
  emptyHint?: string;
  emptyAction?: React.ReactNode;
  isLoadingList?: boolean;
  onPlaybackStatusUpdate: (status: AVPlaybackStatus) => void;
}

const PLAYBACK_TIMEOUT = 15000; // 15 seconds

export default function LivePlayer({
  streamUrl,
  channelTitle,
  overlayInfo,
  emptyMessage = "按 OK 鍵開啟頻道列表",
  emptyHint,
  emptyAction,
  isLoadingList = false,
  onPlaybackStatusUpdate,
}: LivePlayerProps) {
  const video = useRef<Video>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [hasStartedPlayback, setHasStartedPlayback] = useState(false);
  const [isTimeout, setIsTimeout] = useState(false);
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const isMountedRef = useRef(true);
  const { isTV, margins, typography } = useTvLayout();
  const audioVolumeMode = useSettingsStore((s) => s.audioVolumeMode);
  useKeepAwake();

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    applyAudioVolumeMode(audioVolumeMode)
      .then((result) => {
        if (!cancelled) {
          useSettingsStore.getState().setAudioVolumeEffectStatus(result);
        }
        logger.info(`[AudioVolume] Applied mode=${audioVolumeMode}, result=${result}`);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [audioVolumeMode]);

  useEffect(() => {
    acquireAudioVolumeSession();
    return () => {
      releaseAudioVolumeSession().catch(() => {});
    };
  }, []);

  const stableSource = useMemo(() => (streamUrl ? { uri: streamUrl } : undefined), [streamUrl]);

  useEffect(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    setHasStartedPlayback(false);

    if (streamUrl) {
      setIsLoading(true);
      setIsTimeout(false);
      timeoutRef.current = setTimeout(() => {
        setIsTimeout(true);
        setIsLoading(false);
      }, PLAYBACK_TIMEOUT);
    } else {
      setIsLoading(false);
      setIsTimeout(false);
    }

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, [streamUrl]);

  const handleLoad = useCallback(() => {
    // Re-apply after player load so native effects attach to the player's real audio session ID.
    const currentMode = useSettingsStore.getState().audioVolumeMode;
    applyAudioVolumeMode(currentMode)
      .then((result) => {
        if (isMountedRef.current) {
          useSettingsStore.getState().setAudioVolumeEffectStatus(result);
        }
        logger.info(`[AudioVolume] onLoad applied mode=${currentMode}, result=${result}`);
      })
      .catch(() => {});
  }, []);

  const handleReadyForDisplay = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }
    setHasStartedPlayback(true);
    setIsLoading(false);
    setIsTimeout(false);
  }, []);

  const handlePlaybackStatusUpdate = (status: AVPlaybackStatus) => {
    if (status.isLoaded) {
      if (status.isPlaying) {
        if (timeoutRef.current) {
          clearTimeout(timeoutRef.current);
        }
        setHasStartedPlayback(true);
        setIsLoading(false);
        setIsTimeout(false);
      } else if (status.isBuffering && !hasStartedPlayback) {
        setIsLoading(true);
      }
    } else if (status.error) {
      setIsLoading(false);
      setIsTimeout(true);
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    }
    onPlaybackStatusUpdate(status);
  };

  const showOverlay = Boolean(overlayInfo || channelTitle);

  const renderChannelInfoOverlay = () => {
    if (!showOverlay) return null;

    const padH = isTV ? margins.horizontal : 16;
    const padV = isTV ? margins.vertical : 16;

    if (overlayInfo && isTV) {
      return (
        <View pointerEvents="none" style={[styles.tvOverlayContainer, { paddingHorizontal: padH, paddingVertical: padV }]}>
          <View style={styles.tvInfoCard}>
            <View style={styles.tvInfoAccent} />
            <View style={styles.tvInfoBody}>
              <View style={styles.tvInfoMetaRow}>
                <View style={styles.indexBadge}>
                  <Text
                    style={[
                      styles.indexBadgeText,
                      { fontSize: typography.hint, lineHeight: typography.hintLineHeight },
                    ]}
                  >
                    第 {overlayInfo.index} / 共 {overlayInfo.total} 台
                  </Text>
                </View>
                {overlayInfo.group ? (
                  <View style={styles.groupBadge}>
                    <Text
                      style={[
                        styles.groupBadgeText,
                        { fontSize: typography.hint, lineHeight: typography.hintLineHeight },
                      ]}
                      numberOfLines={1}
                    >
                      {overlayInfo.group}
                    </Text>
                  </View>
                ) : null}
              </View>

              <Text
                style={[
                  styles.tvChannelName,
                  { fontSize: typography.pageTitle, lineHeight: typography.pageTitleLineHeight },
                ]}
                numberOfLines={2}
              >
                {overlayInfo.name}
              </Text>

              {(overlayInfo.epgNow || overlayInfo.epgNext) && (
                <View style={styles.epgOverlayBlock}>
                  {overlayInfo.epgNow ? (
                    <Text
                      style={[
                        styles.epgNowText,
                        { fontSize: typography.body, lineHeight: typography.bodyLineHeight },
                      ]}
                      numberOfLines={1}
                    >
                      現在：{overlayInfo.epgNow}
                    </Text>
                  ) : null}
                  {overlayInfo.epgNext ? (
                    <Text
                      style={[
                        styles.epgNextText,
                        { fontSize: typography.hint, lineHeight: typography.hintLineHeight },
                      ]}
                      numberOfLines={1}
                    >
                      接著：{overlayInfo.epgNext}
                    </Text>
                  ) : null}
                </View>
              )}

              {(overlayInfo.prevName || overlayInfo.nextName) && (
                <View style={styles.adjacentRow}>
                  {overlayInfo.prevName ? (
                    <Text
                      style={[
                        styles.adjacentText,
                        { fontSize: typography.hint, lineHeight: typography.hintLineHeight },
                      ]}
                      numberOfLines={1}
                    >
                      ↑ 上一台：{overlayInfo.prevName}
                    </Text>
                  ) : null}
                  {overlayInfo.nextName ? (
                    <Text
                      style={[
                        styles.adjacentText,
                        { fontSize: typography.hint, lineHeight: typography.hintLineHeight },
                      ]}
                      numberOfLines={1}
                    >
                      ↓ 下一台：{overlayInfo.nextName}
                    </Text>
                  ) : null}
                </View>
              )}
            </View>
          </View>

          <View style={styles.hintBar}>
            <Text
              style={[
                styles.hintBarText,
                { fontSize: typography.hint, lineHeight: typography.hintLineHeight },
              ]}
            >
              ↑↓ 切台 · OK 頻道列表 · 返回 離開
            </Text>
          </View>
        </View>
      );
    }

    // Mobile / tablet or simple fallback overlay
    return (
      <View
        pointerEvents="none"
        style={[
          styles.simpleOverlay,
          { top: padV, left: padH, right: padH },
        ]}
      >
        <Text style={styles.simpleTitle} numberOfLines={2}>
          {overlayInfo?.name || channelTitle}
        </Text>
      </View>
    );
  };

  if (isLoadingList) {
    return (
      <View style={styles.container}>
        <ActivityIndicator size="large" color={Colors.dark.primary} />
        <Text style={[styles.messageText, isTV && { fontSize: typography.body }]}>
          正在載入頻道清單...
        </Text>
      </View>
    );
  }

  if (!streamUrl) {
    return (
      <View
        style={[
          styles.container,
          isTV && { paddingHorizontal: margins.horizontal, paddingVertical: margins.vertical },
        ]}
      >
        <Text style={[styles.emptyTitle, isTV && { fontSize: typography.sectionTitle }]}>
          {emptyMessage}
        </Text>
        {emptyHint ? (
          <Text style={[styles.emptyHint, isTV && { fontSize: typography.body, lineHeight: typography.bodyLineHeight }]}>
            {emptyHint}
          </Text>
        ) : null}
        {emptyAction ? <View style={styles.emptyAction}>{emptyAction}</View> : null}
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {isTimeout ? (
        <View
          style={[
            styles.container,
            isTV && { paddingHorizontal: margins.horizontal, paddingVertical: margins.vertical },
          ]}
        >
          <Text style={[styles.emptyTitle, isTV && { fontSize: typography.sectionTitle }]}>
            頻道載入失敗，請切換其他頻道或重試
          </Text>
          {isTV && (
            <Text style={[styles.emptyHint, { fontSize: typography.hint, lineHeight: typography.hintLineHeight }]}>
              ↑↓ 切台 · OK 頻道列表 · 返回 離開
            </Text>
          )}
        </View>
      ) : (
        <View style={styles.videoWrapper} collapsable={false}>
          <Video
            ref={video}
            style={styles.video}
            source={stableSource}
            resizeMode={ResizeMode.CONTAIN}
            shouldPlay
            onLoad={handleLoad}
            onReadyForDisplay={handleReadyForDisplay}
            onPlaybackStatusUpdate={handlePlaybackStatusUpdate}
            onError={() => {
              setIsTimeout(true);
              setIsLoading(false);
            }}
          />
        </View>
      )}

      {isLoading && !isTimeout && !hasStartedPlayback && (
        <View
          style={styles.loadingOverlay}
          pointerEvents="none"
          focusable={false}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
        >
          <ActivityIndicator size="large" color={Colors.dark.primary} />
          <Text style={[styles.messageText, isTV && { fontSize: typography.body }]}>
            頻道載入中...
          </Text>
        </View>
      )}

      {renderChannelInfoOverlay()}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#000",
  },
  videoWrapper: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "#000",
  },
  video: {
    width: "100%",
    height: "100%",
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.55)",
  },
  tvOverlayContainer: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: "flex-end",
    alignItems: "flex-start",
  },
  tvInfoCard: {
    flexDirection: "row",
    alignItems: "stretch",
    backgroundColor: "rgba(18, 20, 23, 0.88)",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    maxWidth: "74%",
    overflow: "hidden",
    marginBottom: 12,
  },
  tvInfoAccent: {
    width: 6,
    backgroundColor: Colors.dark.primary,
  },
  tvInfoBody: {
    paddingHorizontal: 20,
    paddingVertical: 14,
    flexShrink: 1,
  },
  tvInfoMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 6,
    flexWrap: "wrap",
  },
  indexBadge: {
    backgroundColor: Colors.dark.primary,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  indexBadgeText: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  groupBadge: {
    backgroundColor: Colors.dark.surfaceElevated,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  groupBadgeText: {
    color: Colors.dark.text,
    fontWeight: "600",
  },
  tvChannelName: {
    color: "#FFFFFF",
    fontWeight: "800",
    marginBottom: 6,
  },
  epgOverlayBlock: {
    marginBottom: 6,
    gap: 2,
  },
  epgNowText: {
    color: Colors.dark.focusBorder,
    fontWeight: "600",
  },
  epgNextText: {
    color: Colors.dark.textMuted,
    fontWeight: "500",
  },
  adjacentRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 16,
    marginTop: 2,
  },
  adjacentText: {
    color: Colors.dark.textMuted,
    fontWeight: "500",
  },
  hintBar: {
    alignSelf: "center",
    backgroundColor: "rgba(18, 20, 23, 0.80)",
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  hintBarText: {
    color: Colors.dark.text,
    fontWeight: "600",
  },
  simpleOverlay: {
    position: "absolute",
    alignSelf: "flex-start",
    backgroundColor: "rgba(0, 0, 0, 0.65)",
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  simpleTitle: {
    color: "#fff",
    fontSize: 18,
    fontWeight: "600",
  },
  emptyTitle: {
    color: Colors.dark.text,
    fontSize: 20,
    fontWeight: "700",
    textAlign: "center",
    marginBottom: 8,
  },
  emptyHint: {
    color: Colors.dark.textMuted,
    fontSize: 15,
    textAlign: "center",
    maxWidth: 640,
  },
  emptyAction: {
    marginTop: 20,
    flexDirection: "row",
    gap: 14,
  },
  messageText: {
    color: "#fff",
    fontSize: 16,
    marginTop: 12,
    fontWeight: "500",
  },
});
