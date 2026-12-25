import { useCallback, RefObject, useMemo, useRef, useEffect } from "react";
import { Video, ResizeMode, AVPlaybackStatus } from "expo-av";
import Toast from "react-native-toast-message";
import usePlayerStore, {
  PlaybackStatusMeta,
  selectPlayableEpisodeUrl,
} from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { adFilterService } from "@/services/adFilterService";
import { applyAudioVolumeMode } from "@/services/audioVolume";
import {
  clampInitialSeekPosition,
  isPlaybackStatusUriMatch,
  normalizePlayableUri,
} from "@/utils/playbackHelpers";
import { classifyPlaybackError, getPlaybackErrorUserMessage } from "@/utils/playbackError";

interface UseVideoHandlersProps {
  videoRef: RefObject<Video>;
  playableUrl: string | undefined;
  playbackAttemptId: number;
  initialPosition: number;
  introEndTime?: number;
  playbackRate: number;
  handlePlaybackStatusUpdate: (status: AVPlaybackStatus, meta?: PlaybackStatusMeta) => void;
  deviceType: string;
  detail?: { poster?: string };
  onFirstFrame?: (attemptId: number, uri: string | null) => void;
}

export const useVideoHandlers = ({
  videoRef,
  playableUrl,
  playbackAttemptId,
  initialPosition,
  introEndTime,
  playbackRate,
  handlePlaybackStatusUpdate,
  deviceType,
  detail,
  onFirstFrame,
}: UseVideoHandlersProps) => {
  const normalizedUri = normalizePlayableUri(playableUrl);
  const seekedKeyRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const attemptUriKey = normalizedUri ? `${playbackAttemptId}|${normalizedUri}` : null;

  useEffect(() => {
    if (seekedKeyRef.current && seekedKeyRef.current !== attemptUriKey) {
      seekedKeyRef.current = null;
    }
  }, [attemptUriKey]);

  const isCallbackCurrent = useCallback(
    (expectedAttemptId: number, expectedUri: string | null): boolean => {
      if (!isMountedRef.current || !expectedUri) {
        return false;
      }
      const state = usePlayerStore.getState();
      if (state.playbackAttemptId !== expectedAttemptId) {
        return false;
      }
      const activeUri = normalizePlayableUri(selectPlayableEpisodeUrl(state));
      return activeUri === expectedUri;
    },
    []
  );

  const onLoad = useCallback(
    async (status?: AVPlaybackStatus) => {
      if (!isCallbackCurrent(playbackAttemptId, normalizedUri)) {
        return;
      }
      if (status?.isLoaded && typeof status.uri === "string" && status.uri.trim()) {
        if (!isPlaybackStatusUriMatch(status.uri, normalizedUri)) {
          return;
        }
      }
      console.info(`[PERF] Video onLoad - video ready to play`);

      // Re-apply after player load so native effects attach to the player's real audio session ID.
      const audioVolumeMode = useSettingsStore.getState().audioVolumeMode;
      applyAudioVolumeMode(audioVolumeMode)
        .then((result) => {
          if (isMountedRef.current && result !== "stale") {
            useSettingsStore.getState().setAudioVolumeEffectStatus(result);
          }
          console.info(`[AudioVolume] onLoad applied mode=${audioVolumeMode}, result=${result}`);
        })
        .catch(() => {});

      try {
        // Seek at most once per playable attempt+URI, strictly after onLoad, with bounded duration check.
        if (attemptUriKey && seekedKeyRef.current !== attemptUriKey) {
          const durationMs = status && status.isLoaded ? status.durationMillis : undefined;
          const rawJump = initialPosition || introEndTime || 0;
          const safeJump = clampInitialSeekPosition(rawJump, durationMs);
          if (safeJump > 0) {
            seekedKeyRef.current = attemptUriKey;
            console.info(`[PERF] Setting bounded initial position to ${safeJump}ms`);
            try {
              await videoRef.current?.setPositionAsync(safeJump);
            } catch (seekErr) {
              console.warn(`[AUTOPLAY] Initial seek failed, continuing playback:`, seekErr);
            }
          } else {
            seekedKeyRef.current = attemptUriKey;
          }
        }

        if (!isCallbackCurrent(playbackAttemptId, normalizedUri)) {
          return;
        }
        // Ensure playback starts even on TV boxes that ignore initial shouldPlay edge cases.
        await videoRef.current?.playAsync();
      } catch (error) {
        console.warn(`[AUTOPLAY] Failed to auto-play after onLoad:`, error);
      } finally {
        // Never let a stale onLoad overwrite a newer attempt or dismiss an active error screen
        if (
          isCallbackCurrent(playbackAttemptId, normalizedUri) &&
          !usePlayerStore.getState().playbackError
        ) {
          usePlayerStore.setState({ isLoading: false });
        }
      }
    },
    [videoRef, normalizedUri, playbackAttemptId, attemptUriKey, initialPosition, introEndTime, isCallbackCurrent]
  );

  const onLoadStart = useCallback(() => {
    if (!isCallbackCurrent(playbackAttemptId, normalizedUri)) return;
    if (usePlayerStore.getState().playbackError) return;
    console.info(`[PERF] Video onLoadStart - starting to load video`);
    usePlayerStore.setState({ isLoading: true });
  }, [normalizedUri, playbackAttemptId, isCallbackCurrent]);

  const onReadyForDisplay = useCallback(() => {
    if (!isCallbackCurrent(playbackAttemptId, normalizedUri)) return;
    if (usePlayerStore.getState().playbackError) return;
    usePlayerStore.setState({ isLoading: false });
    onFirstFrame?.(playbackAttemptId, normalizedUri);
  }, [onFirstFrame, playbackAttemptId, normalizedUri, isCallbackCurrent]);

  const onError = useCallback(
    (error: any) => {
      if (!normalizedUri || !isCallbackCurrent(playbackAttemptId, normalizedUri)) return;

      console.error(`[ERROR] Video playback error:`, error);

      const classified = classifyPlaybackError(error);

      if (
        useSettingsStore.getState().adFilterEnabled &&
        adFilterService.isLocalFilteredUrl(normalizedUri)
      ) {
        console.warn(`[ADFILTER_FALLBACK] Playback error on local filtered playlist`);
        adFilterService.recordPlaybackFallback?.(classified.subType || classified.type);
        usePlayerStore
          .getState()
          .handleVideoError("other", normalizedUri, classified.rawMessage, {
            attemptId: playbackAttemptId,
            expectedUrl: normalizedUri,
          });
        return;
      }

      Toast.show({
        type: "error",
        text1: getPlaybackErrorUserMessage(classified.type, classified.subType),
        text2: "請稍候",
      });
      usePlayerStore
        .getState()
        .handleVideoError(classified.type, normalizedUri, classified.rawMessage, {
          attemptId: playbackAttemptId,
          expectedUrl: normalizedUri,
        });
    },
    [normalizedUri, playbackAttemptId, isCallbackCurrent]
  );

  const onPlaybackStatusUpdate = useCallback(
    (status: AVPlaybackStatus) => {
      if (!isCallbackCurrent(playbackAttemptId, normalizedUri)) return;
      handlePlaybackStatusUpdate(status, {
        attemptId: playbackAttemptId,
        expectedUri: normalizedUri ?? undefined,
      });
    },
    [handlePlaybackStatusUpdate, playbackAttemptId, normalizedUri, isCallbackCurrent]
  );

  // Stable source & optional posterSource objects so unrelated renders never reload ExoPlayer.
  const sourceObject = useMemo(
    () => (normalizedUri ? { uri: normalizedUri } : undefined),
    [normalizedUri]
  );
  const posterUri = normalizePlayableUri(detail?.poster);
  const posterSourceObject = useMemo(
    () => (posterUri ? { uri: posterUri } : undefined),
    [posterUri]
  );

  const videoProps = useMemo(
    () => ({
      source: sourceObject,
      ...(posterSourceObject ? { posterSource: posterSourceObject } : {}),
      resizeMode: ResizeMode.CONTAIN,
      rate: playbackRate,
      onPlaybackStatusUpdate,
      onLoad,
      onLoadStart,
      onReadyForDisplay,
      onError,
      useNativeControls: deviceType !== "tv",
      shouldPlay: true,
    }),
    [
      sourceObject,
      posterSourceObject,
      playbackRate,
      onPlaybackStatusUpdate,
      onLoad,
      onLoadStart,
      onReadyForDisplay,
      onError,
      deviceType,
    ]
  );

  return {
    onLoad,
    onLoadStart,
    onReadyForDisplay,
    onError,
    onPlaybackStatusUpdate,
    videoProps,
  };
};
