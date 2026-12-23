import { useCallback, RefObject, useMemo, useRef, useEffect } from "react";
import { Video, ResizeMode, AVPlaybackStatus } from "expo-av";
import Toast from "react-native-toast-message";
import usePlayerStore from "@/stores/playerStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { adFilterService } from "@/services/adFilterService";
import { applyAudioVolumeMode } from "@/services/audioVolume";
import { clampInitialSeekPosition, normalizePlayableUri } from "@/utils/playbackHelpers";
import { classifyPlaybackError, getPlaybackErrorUserMessage } from "@/utils/playbackError";

interface UseVideoHandlersProps {
  videoRef: RefObject<Video>;
  playableUrl: string | undefined;
  initialPosition: number;
  introEndTime?: number;
  playbackRate: number;
  handlePlaybackStatusUpdate: (status: any) => void;
  deviceType: string;
  detail?: { poster?: string };
  onFirstFrame?: () => void;
}

export const useVideoHandlers = ({
  videoRef,
  playableUrl,
  initialPosition,
  introEndTime,
  playbackRate,
  handlePlaybackStatusUpdate,
  deviceType,
  detail,
  onFirstFrame,
}: UseVideoHandlersProps) => {
  const normalizedUri = normalizePlayableUri(playableUrl);
  const seekedUriRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (seekedUriRef.current && seekedUriRef.current !== normalizedUri) {
      seekedUriRef.current = null;
    }
  }, [normalizedUri]);

  const onLoad = useCallback(
    async (status?: AVPlaybackStatus) => {
      console.info(`[PERF] Video onLoad - video ready to play`);

      // Re-apply after player load so native effects attach to the player's real audio session ID.
      const audioVolumeMode = useSettingsStore.getState().audioVolumeMode;
      applyAudioVolumeMode(audioVolumeMode)
        .then((result) => {
          if (isMountedRef.current) {
            useSettingsStore.getState().setAudioVolumeEffectStatus(result);
          }
          console.info(`[AudioVolume] onLoad applied mode=${audioVolumeMode}, result=${result}`);
        })
        .catch(() => {});

      try {
        // Seek at most once per playable URI, strictly after onLoad, with bounded duration check.
        if (normalizedUri && seekedUriRef.current !== normalizedUri) {
          const durationMs = status && status.isLoaded ? status.durationMillis : undefined;
          const rawJump = initialPosition || introEndTime || 0;
          const safeJump = clampInitialSeekPosition(rawJump, durationMs);
          if (safeJump > 0) {
            seekedUriRef.current = normalizedUri;
            console.info(`[PERF] Setting bounded initial position to ${safeJump}ms`);
            try {
              await videoRef.current?.setPositionAsync(safeJump);
            } catch (seekErr) {
              console.warn(`[AUTOPLAY] Initial seek failed, continuing playback:`, seekErr);
            }
          } else {
            seekedUriRef.current = normalizedUri;
          }
        }

        // Ensure playback starts even on TV boxes that ignore initial shouldPlay edge cases.
        await videoRef.current?.playAsync();
      } catch (error) {
        console.warn(`[AUTOPLAY] Failed to auto-play after onLoad:`, error);
      } finally {
        usePlayerStore.setState({ isLoading: false, playbackError: null });
      }
    },
    [videoRef, normalizedUri, initialPosition, introEndTime]
  );

  const onLoadStart = useCallback(() => {
    if (!normalizedUri) return;
    console.info(`[PERF] Video onLoadStart - starting to load video`);
    usePlayerStore.setState({ isLoading: true });
  }, [normalizedUri]);

  const onReadyForDisplay = useCallback(() => {
    usePlayerStore.setState({ isLoading: false, playbackError: null });
    onFirstFrame?.();
  }, [onFirstFrame]);

  const onError = useCallback(
    (error: any) => {
      if (!normalizedUri) return;

      console.error(`[ERROR] Video playback error:`, error);

      const classified = classifyPlaybackError(error);

      if (
        useSettingsStore.getState().adFilterEnabled &&
        adFilterService.isLocalFilteredUrl(normalizedUri)
      ) {
        console.warn(`[ADFILTER_FALLBACK] Playback error on local filtered playlist`);
        usePlayerStore.getState().handleVideoError("other", normalizedUri, classified.rawMessage);
        return;
      }

      Toast.show({
        type: "error",
        text1: getPlaybackErrorUserMessage(classified.type),
        text2: "請稍候",
      });
      usePlayerStore
        .getState()
        .handleVideoError(classified.type, normalizedUri, classified.rawMessage);
    },
    [normalizedUri]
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
      onPlaybackStatusUpdate: handlePlaybackStatusUpdate,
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
      handlePlaybackStatusUpdate,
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
    videoProps,
  };
};
