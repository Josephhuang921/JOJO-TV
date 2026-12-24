import React, { useEffect, useRef, useCallback, memo, useMemo, useState } from "react";
import { StyleSheet, TouchableOpacity, BackHandler, AppState, AppStateStatus, View } from "react-native";
import Toast from "react-native-toast-message";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Video } from "expo-av";
import { useKeepAwake } from "expo-keep-awake";
import { ThemedView } from "@/components/ThemedView";
import { ThemedText } from "@/components/ThemedText";
import { StyledButton } from "@/components/StyledButton";
import { Colors } from "@/constants/Colors";
import { PlayerControls } from "@/components/PlayerControls";
import { EpisodeSelectionModal } from "@/components/EpisodeSelectionModal";
import { SourceSelectionModal } from "@/components/SourceSelectionModal";
import { SpeedSelectionModal } from "@/components/SpeedSelectionModal";
import { SeekingBar } from "@/components/SeekingBar";
import VideoLoadingAnimation from "@/components/VideoLoadingAnimation";
import useDetailStore from "@/stores/detailStore";
import { useTVRemoteHandler } from "@/hooks/useTVRemoteHandler";
import usePlayerStore, { selectPlayableEpisodeUrl } from "@/stores/playerStore";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { useVideoHandlers } from "@/hooks/useVideoHandlers";
import { TvSafeArea } from "@/components/TvSafeArea";
import { adFilterService } from "@/services/adFilterService";
import {
  acquireAudioVolumeSession,
  applyAudioVolumeMode,
  releaseAudioVolumeSession,
} from "@/services/audioVolume";
import { useSettingsStore } from "@/stores/settingsStore";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import {
  PLAYBACK_WATCHDOG_TIMEOUT_MS,
  PlaybackWatchdogController,
  resolvePlayBackAction,
} from "@/utils/playbackWatchdog";
import { parseSafeNonNegativeInt, shouldShowVideoLoadingOverlay } from "@/utils/playbackHelpers";
import Logger from "@/utils/Logger";

const logger = Logger.withTag("PlayScreen");

// 不可聚焦且不攔截觸控/遙控事件
const LoadingContainer = memo(
  ({ style, hasPlayableUrl }: { style: any; hasPlayableUrl: boolean }) => {
    logger.info(
      `[PERF] Video component NOT rendered - waiting for valid URL. hasPlayableUrl: ${hasPlayableUrl}`
    );
    return (
      <View
        style={style}
        pointerEvents="none"
        focusable={false}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
      >
        <VideoLoadingAnimation showProgressBar />
      </View>
    );
  }
);

LoadingContainer.displayName = "LoadingContainer";

const createResponsiveStyles = (deviceType: string) => {
  const isMobile = deviceType === "mobile";
  const isTablet = deviceType === "tablet";

  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: "black",
      ...(isMobile || isTablet ? { paddingTop: 0 } : {}),
    },
    videoContainer: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "black",
      ...(isMobile || isTablet ? { zIndex: 1 } : {}),
    },
    videoSurfaceWrapper: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "black",
    },
    videoPlayer: {
      width: "100%",
      height: "100%",
    },
    loadingContainer: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: "rgba(0, 0, 0, 0.8)",
      justifyContent: "center",
      alignItems: "center",
      zIndex: 10,
    },
    errorContainer: {
      flex: 1,
      backgroundColor: Colors.dark.background,
      justifyContent: "center",
      alignItems: "center",
      paddingHorizontal: 32,
    },
    errorTitle: {
      color: Colors.dark.text,
      fontSize: 24,
      fontWeight: "bold",
      marginBottom: 12,
      textAlign: "center",
    },
    errorText: {
      color: Colors.dark.textMuted,
      fontSize: 16,
      marginBottom: 24,
      textAlign: "center",
    },
    errorActions: {
      flexDirection: "row",
      gap: 16,
    },
    errorButton: {
      minWidth: 120,
    },
  });
};

const formatAdFilterFallbackReason = (reason?: string): string => {
  if (!reason) return "暫時無法處理";
  if (reason === "http_404") return "清單不存在（404）";
  if (reason.startsWith("http_")) return `HTTP ${reason.slice(5)}`;
  if (reason === "timeout") return "解析逾時";
  if (reason === "self_check_failed") return "本機清單驗證失敗";
  if (reason === "validation_failed") return "清單格式驗證失敗";
  if (reason === "live") return "直播串流不支援";
  return "暫時無法處理";
};

function PlayScreenInner() {
  const videoRef = useRef<Video>(null);
  const router = useRouter();
  useKeepAwake();

  const { deviceType } = useResponsiveLayout();

  const {
    episodeIndex: episodeIndexStr,
    position: positionStr,
    source: sourceStr,
    id: videoId,
    title: videoTitle,
  } = useLocalSearchParams<{
    episodeIndex?: string;
    position?: string;
    source?: string;
    id?: string;
    title?: string;
  }>();
  const episodeIndex = parseSafeNonNegativeInt(episodeIndexStr, 0);
  const position =
    positionStr !== undefined && positionStr !== ""
      ? parseSafeNonNegativeInt(positionStr, 0)
      : undefined;

  const { detail, loading: detailLoading, error: detailError } = useDetailStore();
  const source = sourceStr || detail?.source;
  const id = videoId || (detail?.id != null ? detail.id.toString() : undefined);
  const title = videoTitle || detail?.title;

  const {
    isLoading,
    isResolvingAdFilter,
    resolvedEpisodeUrl,
    currentEpisodeIndex,
    playbackError,
    playbackAttemptId,
    status,
    showControls,
    showEpisodeModal,
    showSourceModal,
    showSpeedModal,
    initialPosition,
    introEndTime,
    playbackRate,
    setVideoRef,
    handlePlaybackStatusUpdate,
    setShowControls,
    setShowEpisodeModal,
    setShowSourceModal,
    setShowSpeedModal,
    reset,
    loadVideo,
  } = usePlayerStore();
  // Primitive string selector — guaranteed Object.is stable under Zustand v5 useSyncExternalStore.
  const playableUrl = usePlayerStore(selectPlayableEpisodeUrl);
  const episodesCount = usePlayerStore((s) => s.episodes.length);
  const adFilterStatus = usePlayerStore((s) => s.adFilterStatus);
  const audioVolumeMode = useSettingsStore((s) => s.audioVolumeMode);
  const lastAdFilterToastKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!adFilterStatus) {
      return;
    }
    const toastKey = `${detail?.source || source || ""}|${id || ""}|${adFilterStatus.episodeIndex}`;
    if (lastAdFilterToastKeyRef.current === toastKey) {
      return;
    }
    lastAdFilterToastKeyRef.current = toastKey;

    if (adFilterStatus.reason === "skipped") {
      return;
    }

    if ((adFilterStatus.discontinuityStripped ?? 0) > 0) {
      Toast.show({
        type: "info",
        text1: `實驗模式：已移除 ${adFilterStatus.discontinuityStripped} 個分段標記`,
        visibilityTime: 2500,
      });
    } else if (adFilterStatus.filtered && adFilterStatus.removedBlocks > 0) {
      Toast.show({
        type: "success",
        text1: `已去廣告 ${adFilterStatus.removedBlocks} 段`,
        visibilityTime: 2500,
      });
    } else if (
      (adFilterStatus.filtered && adFilterStatus.removedBlocks === 0) ||
      adFilterStatus.reason === "unchanged" ||
      adFilterStatus.reason === "master"
    ) {
      Toast.show({
        type: "info",
        text1: "此來源未偵測到廣告段",
        visibilityTime: 2500,
      });
    } else {
      Toast.show({
        type: "info",
        text1: "此來源無法去廣告",
        text2: formatAdFilterFallbackReason(adFilterStatus.reason),
        visibilityTime: 3000,
      });
    }
  }, [adFilterStatus, detail?.source, source, id]);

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

  const [hasStartedPlayback, setHasStartedPlayback] = useState(false);
  const watchdogRef = useRef<PlaybackWatchdogController | null>(null);
  const lastWatchdogKeyRef = useRef<string | null>(null);

  const hasPlayableUrl = Boolean(playableUrl);
  const isWaitingToPlay =
    !playbackError && !hasStartedPlayback && (isLoading || isResolvingAdFilter || !hasPlayableUrl);
  const anyModalOpen = showEpisodeModal || showSourceModal || showSpeedModal;
  const hasDetail = Boolean(detail);

  // Reset first-frame flag whenever a new playback attempt or URL starts.
  useEffect(() => {
    setHasStartedPlayback(false);
  }, [playbackAttemptId, playableUrl]);

  // Also flip hasStartedPlayback when Expo status reports isPlaying.
  useEffect(() => {
    if (status?.isLoaded && status.isPlaying) {
      setHasStartedPlayback(true);
    }
  }, [status]);

  const handleFirstFrame = useCallback(() => {
    setHasStartedPlayback(true);
  }, []);

  const { videoProps } = useVideoHandlers({
    videoRef,
    playableUrl,
    initialPosition,
    introEndTime,
    playbackRate,
    handlePlaybackStatusUpdate,
    deviceType,
    detail: detail || undefined,
    onFirstFrame: handleFirstFrame,
  });

  const tvRemoteHandler = useTVRemoteHandler();
  const dynamicStyles = useMemo(() => createResponsiveStyles(deviceType), [deviceType]);

  useEffect(() => {
    const perfStart = performance.now();
    logger.info(`[PERF] PlayScreen useEffect START - source: ${source}, id: ${id}, title: ${title}`);

    setVideoRef(videoRef);
    if (source && id && title) {
      logger.info(`[PERF] Calling loadVideo with episodeIndex: ${episodeIndex}, position: ${position}`);
      loadVideo({ source, id, episodeIndex, position, title });
    } else {
      logger.info(`[PERF] Missing required params - source: ${!!source}, id: ${!!id}, title: ${!!title}`);
    }

    const perfEnd = performance.now();
    logger.info(`[PERF] PlayScreen useEffect END - took ${(perfEnd - perfStart).toFixed(2)}ms`);

    return () => {
      logger.info(`[PERF] PlayScreen unmounting - saving progress and calling reset()`);
      usePlayerStore.getState()._savePlayRecord({}, { immediate: true });
      reset();
    };
  }, [episodeIndex, source, position, setVideoRef, reset, loadVideo, id, title]);

  const onScreenPress = useCallback(() => {
    if (deviceType === "tv") {
      tvRemoteHandler.onScreenPress();
    } else {
      setShowControls(!showControls);
    }
  }, [deviceType, tvRemoteHandler, setShowControls, showControls]);

  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (nextAppState === "background" || nextAppState === "inactive") {
        usePlayerStore.getState()._savePlayRecord({}, { immediate: true });
        videoRef.current?.pauseAsync()?.catch(() => {});
      }
    };

    const subscription = AppState.addEventListener("change", handleAppStateChange);
    return () => {
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    const backAction = () => {
      const action = resolvePlayBackAction({
        showEpisodeModal,
        showSourceModal,
        showSpeedModal,
        hasError: Boolean(
          playbackError || (!detail && !detailLoading && (Boolean(detailError) || !isLoading))
        ),
        isLoading,
        isResolvingAdFilter,
        hasPlayableUrl,
        showControls,
      });

      switch (action) {
        case "close_episode_modal":
          setShowEpisodeModal(false);
          return true;
        case "close_source_modal":
          setShowSourceModal(false);
          return true;
        case "close_speed_modal":
          setShowSpeedModal(false);
          return true;
        case "hide_controls":
          setShowControls(false);
          return true;
        case "navigate_back":
        default:
          router.back();
          return true;
      }
    };

    const backHandler = BackHandler.addEventListener("hardwareBackPress", backAction);
    return () => backHandler.remove();
  }, [
    showEpisodeModal,
    showSourceModal,
    showSpeedModal,
    showControls,
    playbackError,
    detail,
    detailLoading,
    detailError,
    isLoading,
    isResolvingAdFilter,
    hasPlayableUrl,
    setShowEpisodeModal,
    setShowSourceModal,
    setShowSpeedModal,
    setShowControls,
    router,
  ]);

  // Playback watchdog: bounded, never pauses/stops video, never covers playing frames.
  useEffect(() => {
    if (!watchdogRef.current) {
      watchdogRef.current = new PlaybackWatchdogController({
        timeoutMs: PLAYBACK_WATCHDOG_TIMEOUT_MS,
        getIsPaused: () => {
          const st = usePlayerStore.getState().status;
          return Boolean(st?.isLoaded && !st.isPlaying && st.shouldPlay === false);
        },
        onAction: (action) => {
          const store = usePlayerStore.getState();
          if (action.type === "cancel_resolve_to_original") {
            store.watchdogFallbackToOriginal("resolve_timeout");
          } else if (action.type === "fallback_to_original") {
            store.watchdogFallbackToOriginal("timeout");
          } else if (action.type === "show_error") {
            store.setPlaybackError(
              action.message,
              action.stage === "detail" ? "detail" : "watchdog_timeout"
            );
          }
        },
      });
    }

    return () => {
      lastWatchdogKeyRef.current = null;
      watchdogRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    const watchdog = watchdogRef.current;
    if (!watchdog) return;

    if (playbackError || hasStartedPlayback) {
      if (playbackError) {
        lastWatchdogKeyRef.current = null;
      }
      watchdog.reset();
      return;
    }

    const store = usePlayerStore.getState();
    const isDetailPhase = !hasDetail || episodesCount === 0 || currentEpisodeIndex < 0;

    if (isDetailPhase) {
      const key = `detail|${playbackAttemptId}|${source || ""}|${id || ""}`;
      if (lastWatchdogKeyRef.current === key) return;
      lastWatchdogKeyRef.current = key;
      watchdog.start({
        stage: "detail",
        url: null,
        isLocalFiltered: false,
        isResolving: false,
      });
      return;
    }

    const activeUrl = isResolvingAdFilter
      ? null
      : resolvedEpisodeUrl || store.episodes[currentEpisodeIndex]?.url || null;
    const stage = isResolvingAdFilter ? "resolve" : "play";
    const key = `${stage}|${playbackAttemptId}|${currentEpisodeIndex}|${activeUrl || ""}`;
    if (lastWatchdogKeyRef.current === key) return;
    lastWatchdogKeyRef.current = key;

    watchdog.start({
      stage,
      url: activeUrl,
      isLocalFiltered: activeUrl ? adFilterService.isLocalFilteredUrl(activeUrl) : false,
      isResolving: isResolvingAdFilter,
      initialPositionMillis: store.initialPosition || store.introEndTime || 0,
    });
  }, [
    playbackAttemptId,
    hasDetail,
    episodesCount,
    currentEpisodeIndex,
    resolvedEpisodeUrl,
    isResolvingAdFilter,
    playbackError,
    hasStartedPlayback,
    source,
    id,
  ]);

  useEffect(() => {
    watchdogRef.current?.onPlaybackStatus(status);
  }, [status, playbackAttemptId]);

  const handleRetryLoad = useCallback(() => {
    lastWatchdogKeyRef.current = null;
    setHasStartedPlayback(false);
    usePlayerStore.getState().setPlaybackError(null);
    if (source && id && title) {
      loadVideo({
        source,
        id,
        episodeIndex: currentEpisodeIndex >= 0 ? currentEpisodeIndex : episodeIndex,
        position,
        title,
      });
    }
  }, [source, id, title, currentEpisodeIndex, episodeIndex, position, loadVideo]);

  const handleSwitchSource = useCallback(() => {
    const store = usePlayerStore.getState();
    if (useDetailStore.getState().detail) {
      const failedUrl =
        store.resolvedEpisodeUrl || store.episodes[store.currentEpisodeIndex]?.url || "";
      store.handleVideoError("other", failedUrl);
    } else {
      handleRetryLoad();
    }
  }, [handleRetryLoad]);

  if (playbackError) {
    return (
      <TvSafeArea>
        <ThemedView style={dynamicStyles.errorContainer}>
          <ThemedText style={dynamicStyles.errorTitle}>無法播放影片</ThemedText>
          <ThemedText style={dynamicStyles.errorText}>{playbackError}</ThemedText>
          <View style={dynamicStyles.errorActions}>
            <StyledButton
              text="換源"
              variant="primary"
              hasTVPreferredFocus={!showSourceModal}
              onPress={handleSwitchSource}
              style={dynamicStyles.errorButton}
            />
            <StyledButton text="重試" onPress={handleRetryLoad} style={dynamicStyles.errorButton} />
            <StyledButton text="返回" onPress={() => router.back()} style={dynamicStyles.errorButton} />
          </View>
        </ThemedView>
        <SourceSelectionModal />
      </TvSafeArea>
    );
  }

  if (!detail) {
    const showError = !detailLoading && (Boolean(detailError) || !isLoading);
    if (showError) {
      return (
        <TvSafeArea>
          <ThemedView style={dynamicStyles.errorContainer}>
            <ThemedText style={dynamicStyles.errorTitle}>無法載入影片</ThemedText>
            <ThemedText style={dynamicStyles.errorText}>
              {detailError || "找不到影片詳情，請稍後重試"}
            </ThemedText>
            <View style={dynamicStyles.errorActions}>
              {source && id && title && (
                <StyledButton
                  text="重試"
                  variant="primary"
                  hasTVPreferredFocus
                  onPress={handleRetryLoad}
                  style={dynamicStyles.errorButton}
                />
              )}
              <StyledButton
                text="返回"
                hasTVPreferredFocus={!(source && id && title)}
                onPress={() => router.back()}
                style={dynamicStyles.errorButton}
              />
            </View>
          </ThemedView>
        </TvSafeArea>
      );
    }
    return (
      <ThemedView
        focusable
        hasTVPreferredFocus={deviceType === "tv"}
        style={dynamicStyles.container}
      >
        <View
          style={dynamicStyles.loadingContainer}
          pointerEvents="none"
          focusable={false}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
        >
          <VideoLoadingAnimation showProgressBar />
        </View>
      </ThemedView>
    );
  }

  const showLoadingOverlay = shouldShowVideoLoadingOverlay({
    hasPlayableUrl,
    isLoading,
    hasStartedPlayback,
    playbackError,
  });

  const videoLayer =
    playableUrl && !isResolvingAdFilter ? (
      <View style={dynamicStyles.videoSurfaceWrapper} collapsable={false}>
        <Video ref={videoRef} style={dynamicStyles.videoPlayer} {...videoProps} />
      </View>
    ) : (
      <LoadingContainer style={dynamicStyles.loadingContainer} hasPlayableUrl={hasPlayableUrl} />
    );

  return (
    <ThemedView
      focusable
      hasTVPreferredFocus={deviceType === "tv" && isWaitingToPlay && !showControls && !anyModalOpen}
      style={dynamicStyles.container}
    >
      {deviceType === "tv" ? (
        <View style={dynamicStyles.videoContainer} collapsable={false}>
          {videoLayer}

          {showControls && (
            <PlayerControls showControls={showControls} setShowControls={setShowControls} />
          )}

          <SeekingBar />

          {showLoadingOverlay && (
            <View
              style={dynamicStyles.loadingContainer}
              pointerEvents="none"
              focusable={false}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
            >
              <VideoLoadingAnimation showProgressBar />
            </View>
          )}
        </View>
      ) : (
        <TouchableOpacity
          activeOpacity={1}
          style={dynamicStyles.videoContainer}
          onPress={onScreenPress}
          disabled={showControls}
        >
          {videoLayer}

          <SeekingBar />

          {showLoadingOverlay && (
            <View
              style={dynamicStyles.loadingContainer}
              pointerEvents="none"
              focusable={false}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
            >
              <VideoLoadingAnimation showProgressBar />
            </View>
          )}
        </TouchableOpacity>
      )}

      <EpisodeSelectionModal />
      <SourceSelectionModal />
      <SpeedSelectionModal />
    </ThemedView>
  );
}

export default function PlayScreen() {
  const router = useRouter();
  return (
    <AppErrorBoundary scope="play" onGoHome={() => router.replace("/")}>
      <PlayScreenInner />
    </AppErrorBoundary>
  );
}
