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
import { NativePlayerView } from "@/components/NativePlayerView";
import {
  PlaybackEngine,
  createNativePlayerVideoHandle,
  isNativePlayerAvailable,
  mapNativeStatusToAVStatus,
  nativePlayer,
} from "@/services/nativePlayer";
import {
  acquireAudioVolumeSession,
  applyAudioVolumeMode,
  releaseAudioVolumeSession,
} from "@/services/audioVolume";
import { useSettingsStore } from "@/stores/settingsStore";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import {
  MidPlaybackStallMonitor,
  PLAYBACK_WATCHDOG_TIMEOUT_MS,
  PlaybackWatchdogController,
  resolvePlayBackAction,
  shouldAutoSwitchOnWatchdogTimeout,
} from "@/utils/playbackWatchdog";
import {
  clampInitialSeekPosition,
  isPlaybackStatusUriMatch,
  normalizePlayableUri,
  parseSafeNonNegativeInt,
  shouldShowVideoLoadingOverlay,
} from "@/utils/playbackHelpers";
import { classifyPlaybackError, getPlaybackErrorUserMessage } from "@/utils/playbackError";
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
  if (reason === "size_limit") return "清單檔案過大";
  if (reason === "live") return "直播串流不支援";
  return "暫時無法處理";
};

function PlayScreenInner() {
  const videoRef = useRef<Video>(null);
  const router = useRouter();
  useKeepAwake();

  // Lock playback engine for the lifetime of this PlayScreen instance (re-enter to switch).
  const [activeEngine] = useState<PlaybackEngine>(
    () => useSettingsStore.getState().playbackEngine
  );
  const isNativeEngine = activeEngine === "native";
  const activeNativeUrlRef = useRef<string | undefined>(undefined);
  const activeNativeAttemptRef = useRef<number>(0);
  const nativeLoadedKeyRef = useRef<string | null>(null);
  const nativeEndedAttemptRef = useRef<number | null>(null);
  const nativeVideoHandleRef = useRef<{ current: any }>({
    current: createNativePlayerVideoHandle(() => ({
      url: activeNativeUrlRef.current,
      rate: usePlayerStore.getState().playbackRate,
    })),
  });
  const effectivePlayerRef = isNativeEngine ? nativeVideoHandleRef.current : videoRef;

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

  const detail = useDetailStore((s) => s.detail);
  const detailLoading = useDetailStore((s) => s.loading);
  const detailError = useDetailStore((s) => s.error);
  const source = sourceStr || detail?.source;
  const id = videoId || (detail?.id != null ? detail.id.toString() : undefined);
  const title = videoTitle || detail?.title;

  const isLoading = usePlayerStore((s) => s.isLoading);
  const isResolvingAdFilter = usePlayerStore((s) => s.isResolvingAdFilter);
  const resolvedEpisodeUrl = usePlayerStore((s) => s.resolvedEpisodeUrl);
  const currentEpisodeIndex = usePlayerStore((s) => s.currentEpisodeIndex);
  const playbackError = usePlayerStore((s) => s.playbackError);
  const playbackAttemptId = usePlayerStore((s) => s.playbackAttemptId);
  const status = usePlayerStore((s) => s.status);
  const isSeeking = usePlayerStore((s) => s.isSeeking);
  const seekSeq = usePlayerStore((s) => s.seekSeq);
  const lastSeekTargetMs = usePlayerStore((s) => s.lastSeekTargetMs);
  const showControls = usePlayerStore((s) => s.showControls);
  const showEpisodeModal = usePlayerStore((s) => s.showEpisodeModal);
  const showSourceModal = usePlayerStore((s) => s.showSourceModal);
  const showSpeedModal = usePlayerStore((s) => s.showSpeedModal);
  const initialPosition = usePlayerStore((s) => s.initialPosition);
  const introEndTime = usePlayerStore((s) => s.introEndTime);
  const playbackRate = usePlayerStore((s) => s.playbackRate);
  const setVideoRef = usePlayerStore((s) => s.setVideoRef);
  const handlePlaybackStatusUpdate = usePlayerStore((s) => s.handlePlaybackStatusUpdate);
  const setShowControls = usePlayerStore((s) => s.setShowControls);
  const setShowEpisodeModal = usePlayerStore((s) => s.setShowEpisodeModal);
  const setShowSourceModal = usePlayerStore((s) => s.setShowSourceModal);
  const setShowSpeedModal = usePlayerStore((s) => s.setShowSpeedModal);
  const reset = usePlayerStore((s) => s.reset);
  const loadVideo = usePlayerStore((s) => s.loadVideo);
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

    if (adFilterStatus.filtered && adFilterStatus.removedBlocks > 0) {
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
    if (isNativeEngine) {
      // Native Media3 engine (Batch 0+1) does not attach AudioVolume/AGC effects yet.
      return;
    }
    let cancelled = false;
    applyAudioVolumeMode(audioVolumeMode)
      .then((result) => {
        if (!cancelled && result !== "stale") {
          useSettingsStore.getState().setAudioVolumeEffectStatus(result);
        }
        logger.info(`[AudioVolume] Applied mode=${audioVolumeMode}, result=${result}`);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [audioVolumeMode, isNativeEngine]);

  useEffect(() => {
    if (isNativeEngine) {
      return;
    }
    acquireAudioVolumeSession();
    return () => {
      releaseAudioVolumeSession().catch(() => {});
    };
  }, [isNativeEngine]);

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

  // Also flip hasStartedPlayback when Expo status reports isPlaying for the active attempt & URI.
  useEffect(() => {
    if (!status?.isLoaded || !status.isPlaying || playbackError) {
      return;
    }
    if (
      typeof status.uri === "string" &&
      status.uri.trim() &&
      playableUrl &&
      !isPlaybackStatusUriMatch(status.uri, playableUrl)
    ) {
      return;
    }
    setHasStartedPlayback(true);
  }, [status, playbackError, playableUrl, playbackAttemptId]);

  const handleFirstFrame = useCallback((attemptId: number, uri: string | null) => {
    const store = usePlayerStore.getState();
    if (store.playbackAttemptId !== attemptId || store.playbackError) {
      return;
    }
    const activeUri = normalizePlayableUri(selectPlayableEpisodeUrl(store));
    if (uri && activeUri && uri !== activeUri) {
      return;
    }
    setHasStartedPlayback(true);
  }, []);

  const { videoProps } = useVideoHandlers({
    videoRef,
    playableUrl: isNativeEngine ? undefined : playableUrl,
    playbackAttemptId,
    initialPosition,
    introEndTime,
    playbackRate,
    handlePlaybackStatusUpdate,
    deviceType,
    detail: detail || undefined,
    onFirstFrame: handleFirstFrame,
  });

  // Track active native URL & attempt ID for event filtering and handle adapter.
  useEffect(() => {
    if (!isNativeEngine) return;
    activeNativeAttemptRef.current = playbackAttemptId;
    activeNativeUrlRef.current =
      playableUrl && !isResolvingAdFilter ? playableUrl : undefined;
  }, [isNativeEngine, playbackAttemptId, playableUrl, isResolvingAdFilter]);

  // Native Media3 event subscriptions (onStatus / onError / onEnded) + cleanup release.
  useEffect(() => {
    if (!isNativeEngine) return;
    if (!isNativePlayerAvailable()) {
      return;
    }

    const statusSub = nativePlayer.onStatus((nativeStatus) => {
      const store = usePlayerStore.getState();
      const attemptId = activeNativeAttemptRef.current;
      const activeUrl = activeNativeUrlRef.current;
      if (!activeUrl || store.playbackAttemptId !== attemptId || store.playbackError) {
        return;
      }
      if (store.isResolvingAdFilter || store._isSwitchingEpisode) {
        return;
      }
      const avStatus = mapNativeStatusToAVStatus(nativeStatus, activeUrl, store.playbackRate);
      if (nativeStatus.state === "ended") {
        nativeEndedAttemptRef.current = attemptId;
      }
      handlePlaybackStatusUpdate(avStatus, { attemptId, expectedUri: activeUrl });
      if (nativeStatus.isPlaying) {
        setHasStartedPlayback(true);
      }
    });

    const errorSub = nativePlayer.onError((nativeError) => {
      const store = usePlayerStore.getState();
      const attemptId = activeNativeAttemptRef.current;
      const activeUrl = activeNativeUrlRef.current;
      if (!activeUrl || store.playbackAttemptId !== attemptId) {
        return;
      }
      const classified = classifyPlaybackError(
        `${nativeError.code}: ${nativeError.message}`
      );
      if (
        useSettingsStore.getState().adFilterEnabled &&
        adFilterService.isLocalFilteredUrl(activeUrl)
      ) {
        logger.warn("[ADFILTER_FALLBACK] Native playback error on local filtered playlist");
        adFilterService.recordPlaybackFallback?.(classified.subType || classified.type);
        store.handleVideoError("other", activeUrl, classified.rawMessage, {
          attemptId,
          expectedUrl: activeUrl,
        });
        return;
      }
      Toast.show({
        type: "error",
        text1: getPlaybackErrorUserMessage(classified.type, classified.subType),
        text2: "請稍候",
      });
      store.handleVideoError(classified.type, activeUrl, classified.rawMessage, {
        attemptId,
        expectedUrl: activeUrl,
      });
    });

    const endedSub = nativePlayer.onEnded(() => {
      const store = usePlayerStore.getState();
      const attemptId = activeNativeAttemptRef.current;
      const activeUrl = activeNativeUrlRef.current;
      if (
        !activeUrl ||
        store.playbackAttemptId !== attemptId ||
        store.playbackError ||
        store.isResolvingAdFilter ||
        store._isSwitchingEpisode ||
        nativeEndedAttemptRef.current === attemptId
      ) {
        return;
      }
      nativeEndedAttemptRef.current = attemptId;
      const lastPos =
        store.status?.isLoaded && typeof store.status.positionMillis === "number"
          ? store.status.positionMillis
          : 0;
      const lastDur =
        store.status?.isLoaded && typeof store.status.durationMillis === "number"
          ? store.status.durationMillis
          : -1;
      const avStatus = mapNativeStatusToAVStatus(
        {
          state: "ended",
          positionMs: lastPos,
          durationMs: lastDur,
          isBuffering: false,
          isPlaying: false,
        },
        activeUrl,
        store.playbackRate
      );
      handlePlaybackStatusUpdate(avStatus, { attemptId, expectedUri: activeUrl });
    });

    return () => {
      statusSub.remove();
      errorSub.remove();
      endedSub.remove();
      nativeLoadedKeyRef.current = null;
      nativeEndedAttemptRef.current = null;
      nativePlayer.release().catch(() => {});
    };
  }, [isNativeEngine, handlePlaybackStatusUpdate]);

  // Native Media3 load trigger (once per attemptId + playableUrl).
  useEffect(() => {
    if (!isNativeEngine) return;
    if (!playableUrl || isResolvingAdFilter || playbackError) {
      return;
    }
    if (!isNativePlayerAvailable()) {
      Toast.show({
        type: "error",
        text1: "原生播放器模組未載入",
        text2: "請至設定頁切換回舊版引擎",
      });
      usePlayerStore
        .getState()
        .setPlaybackError(
          "原生播放器模組未載入，請至設定頁切換回舊版引擎",
          "video_error",
          playableUrl
        );
      return;
    }

    const loadKey = `${playbackAttemptId}|${playableUrl}`;
    if (nativeLoadedKeyRef.current === loadKey) {
      return;
    }
    nativeLoadedKeyRef.current = loadKey;
    nativeEndedAttemptRef.current = null;
    activeNativeAttemptRef.current = playbackAttemptId;
    activeNativeUrlRef.current = playableUrl;

    const startPositionMs = clampInitialSeekPosition(initialPosition || introEndTime || 0);
    const rate = usePlayerStore.getState().playbackRate;
    nativePlayer
      .load(playableUrl, {
        startPositionMs,
        rate,
        autoplay: true,
      })
      .catch((err) => {
        const store = usePlayerStore.getState();
        if (store.playbackAttemptId !== playbackAttemptId) return;
        const classified = classifyPlaybackError(err);
        store.handleVideoError(classified.type, playableUrl, classified.rawMessage, {
          attemptId: playbackAttemptId,
          expectedUrl: playableUrl,
        });
      });
  }, [
    isNativeEngine,
    playableUrl,
    isResolvingAdFilter,
    playbackError,
    playbackAttemptId,
    initialPosition,
    introEndTime,
  ]);

  const tvRemoteHandler = useTVRemoteHandler();
  const dynamicStyles = useMemo(() => createResponsiveStyles(deviceType), [deviceType]);

  // Keep title in a ref so display-only title updates never reset playback or watchdog.
  const titleRef = useRef(title);
  titleRef.current = title;

  useEffect(() => {
    const perfStart = performance.now();
    const resolvedTitle = titleRef.current || useDetailStore.getState().detail?.title;
    logger.info(
      `[PERF] PlayScreen useEffect START - source: ${source}, id: ${id}, title: ${resolvedTitle}`
    );

    setVideoRef(effectivePlayerRef as any);
    if (source && id && resolvedTitle) {
      logger.info(`[PERF] Calling loadVideo with episodeIndex: ${episodeIndex}, position: ${position}`);
      loadVideo({ source, id, episodeIndex, position, title: resolvedTitle });
    } else {
      logger.info(
        `[PERF] Missing required params - source: ${!!source}, id: ${!!id}, title: ${!!resolvedTitle}`
      );
    }

    const perfEnd = performance.now();
    logger.info(`[PERF] PlayScreen useEffect END - took ${(perfEnd - perfStart).toFixed(2)}ms`);

    return () => {
      logger.info(`[PERF] PlayScreen unmounting - saving progress and calling reset()`);
      usePlayerStore.getState()._savePlayRecord({}, { immediate: true });
      reset();
    };
  }, [episodeIndex, source, position, setVideoRef, effectivePlayerRef, reset, loadVideo, id]);

  const onScreenPress = useCallback(() => {
    if (deviceType === "tv") {
      tvRemoteHandler.onScreenPress();
    } else {
      setShowControls(!showControls);
    }
  }, [deviceType, tvRemoteHandler, setShowControls, showControls]);

  useEffect(() => {
    const handleAppStateChange = (nextAppState: AppStateStatus) => {
      if (nextAppState === "background") {
        usePlayerStore.getState()._savePlayRecord({}, { immediate: true });
        usePlayerStore.setState({ isUserPaused: true });
        effectivePlayerRef.current?.pauseAsync()?.catch(() => {});
      }
    };

    const subscription = AppState.addEventListener("change", handleAppStateChange);
    return () => {
      subscription.remove();
    };
  }, [effectivePlayerRef]);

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
            const failedUrl =
              store.resolvedEpisodeUrl ||
              store.episodes[store.currentEpisodeIndex]?.url ||
              "";
            const hasDetail = Boolean(useDetailStore.getState().detail);
            if (
              shouldAutoSwitchOnWatchdogTimeout({
                stage: action.stage,
                hasDetail,
                hasFailedUrl: Boolean(failedUrl),
                autoSourceSwitchCount: store.autoSourceSwitchCount,
              })
            ) {
              store.handleVideoError("network", failedUrl, "watchdog_timeout", {
                attemptId: store.playbackAttemptId,
                expectedUrl: failedUrl,
              });
            } else {
              store.setPlaybackError(
                action.message,
                action.stage === "detail" ? "detail" : "watchdog_timeout",
                failedUrl || undefined
              );
            }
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
    if (!status) return;
    if (
      status.isLoaded &&
      typeof status.uri === "string" &&
      status.uri.trim() &&
      playableUrl &&
      !isPlaybackStatusUriMatch(status.uri, playableUrl)
    ) {
      return;
    }
    watchdogRef.current?.onPlaybackStatus({
      ...status,
      isSeeking,
    });
  }, [status, isSeeking, playbackAttemptId, playableUrl]);

  useEffect(() => {
    if (seekSeq > 0) {
      watchdogRef.current?.notifySeek(lastSeekTargetMs);
    }
  }, [seekSeq, lastSeekTargetMs]);

  // Mid-playback stall recovery: when BOTH audio & video freeze after playback
  // has started (e.g. CDN drop, discontinuity hang, or ExoPlayer clock stall),
  // nudge once at 10s and auto-switch source preserving position at 18s.
  useEffect(() => {
    if (!hasStartedPlayback || playbackError) {
      return;
    }
    const monitor = new MidPlaybackStallMonitor();
    const intervalId = setInterval(() => {
      const store = usePlayerStore.getState();
      if (store.playbackError || store.isResolvingAdFilter || store.isLoading) {
        monitor.reset();
        return;
      }
      const st = store.status;
      const isLoaded = Boolean(st?.isLoaded);
      const positionMillis =
        st?.isLoaded && typeof st.positionMillis === "number" ? st.positionMillis : null;
      const shouldPlay = !store.isUserPaused;
      const action = monitor.evaluate({
        nowMs: Date.now(),
        positionMillis,
        isLoaded,
        shouldPlay,
        isSeeking: store.isSeeking,
      });

      if (action === "nudge") {
        logger.warn("[STALL_MONITOR] Mid-playback stall detected (10s), nudging player");
        Toast.show({
          type: "info",
          text1: "偵測到畫面卡住",
          text2: "正在嘗試恢復播放…",
          visibilityTime: 2500,
        });
        const player = effectivePlayerRef.current;
        if (player) {
          if (positionMillis !== null && positionMillis >= 0 && typeof player.setPositionAsync === "function") {
            const durationMillis =
              st?.isLoaded && typeof st.durationMillis === "number" && st.durationMillis > 0
                ? st.durationMillis
                : store.estimatedDurationMillis;
            const rawTarget = positionMillis + 1500;
            const nudgeTarget =
              durationMillis > 0 ? Math.min(rawTarget, Math.max(positionMillis, durationMillis - 1000)) : rawTarget;
            player.setPositionAsync(nudgeTarget).catch(() => {});
          }
          player.playAsync?.().catch(() => {});
        }
      } else if (action === "switch_source") {
        const failedUrl =
          store.resolvedEpisodeUrl ||
          store.episodes[store.currentEpisodeIndex]?.url ||
          "";
        if (failedUrl && useDetailStore.getState().detail) {
          logger.warn("[STALL_MONITOR] Mid-playback stall persisted (18s), auto-switching source");
          store.handleVideoError("network", failedUrl, "mid_playback_stall", {
            attemptId: store.playbackAttemptId,
            expectedUrl: failedUrl,
          });
        }
      }
    }, 2000);

    return () => {
      clearInterval(intervalId);
      monitor.reset();
    };
  }, [hasStartedPlayback, playbackError, playbackAttemptId, effectivePlayerRef]);

  const handleRetryLoad = useCallback(() => {
    lastWatchdogKeyRef.current = null;
    nativeLoadedKeyRef.current = null;
    nativeEndedAttemptRef.current = null;
    setHasStartedPlayback(false);
    usePlayerStore.getState().setPlaybackError(null);
    const resolvedTitle = titleRef.current || useDetailStore.getState().detail?.title;
    if (source && id && resolvedTitle) {
      loadVideo({
        source,
        id,
        episodeIndex: currentEpisodeIndex >= 0 ? currentEpisodeIndex : episodeIndex,
        position,
        title: resolvedTitle,
      });
    }
  }, [source, id, currentEpisodeIndex, episodeIndex, position, loadVideo]);

  const handleSwitchSource = useCallback(() => {
    const store = usePlayerStore.getState();
    if (useDetailStore.getState().detail) {
      const failedUrl =
        store.resolvedEpisodeUrl || store.episodes[store.currentEpisodeIndex]?.url || "";
      // Error-page manual switch must not pollute or duplicate sourceHealth failure stats
      store.handleVideoError("other", failedUrl, undefined, {
        skipHealthFailure: true,
        isManualSwitch: true,
      });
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
        {isNativeEngine ? (
          <NativePlayerView style={dynamicStyles.videoPlayer} resizeMode="contain" />
        ) : (
          <Video ref={videoRef} style={dynamicStyles.videoPlayer} {...videoProps} />
        )}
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
