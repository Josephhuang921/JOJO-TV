import { create } from "zustand";
import Toast from "react-native-toast-message";
import { AVPlaybackStatus, Video } from "expo-av";
import { RefObject } from "react";
import {
  PlayRecord,
  PlayRecordManager,
  PlayerSettingsManager,
  LastPlaybackErrorManager,
  PlaybackErrorStage,
} from "@/services/storage";
import useDetailStore, { episodesSelectorBySource } from "./detailStore";
import { useSettingsStore } from "./settingsStore";
import { adFilterService } from "@/services/adFilterService";
import { isM3u8Url } from "@/services/m3u8AdFilter";
import { getDurationFromM3U8 } from "@/services/m3u8";
import { formatDuration } from "@/utils/formatTime";
import {
  SOURCE_HEALTH_SUCCESS_MIN_PLAY_MS,
  recordSourceFailure,
  recordSourceSuccess,
} from "@/services/sourceHealth";
import { MAX_AUTO_SOURCE_SWITCHES } from "@/utils/playbackWatchdog";
import {
  ALL_SOURCES_FAILED_MESSAGE,
  PLAYBACK_ERROR_DETAIL_MAX_LENGTH,
  PlaybackErrorType,
  formatPlaybackDiagnosticMessage,
  sanitizePlaybackErrorDetail,
} from "@/utils/playbackError";
import { AppErrorLogManager } from "@/utils/errorLog";
import {
  isPlaybackStatusUriMatch,
  resolveEffectiveDurationMillis,
} from "@/utils/playbackHelpers";
import { resolveClampedSeekTargetMs } from "@/utils/progressScrub";
import Logger from '@/utils/Logger';

const logger = Logger.withTag('PlayerStore');

export interface PlaybackStatusMeta {
  attemptId?: number;
  expectedUri?: string;
}

export interface HandleVideoErrorOptions {
  attemptId?: number;
  expectedUrl?: string;
  skipHealthFailure?: boolean;
  isManualSwitch?: boolean;
}

// Module-level dedupe, sustained-playback & latency tracking for source health recording
let _lastRecordedSuccessAttemptId: number | null = null;
let _lastRecordedFailureAttemptId: number | null = null;
let _attemptStartedAt: number | null = null;
let _sustainedAttemptId: number | null = null;
let _sustainedPlayMs = 0;
let _lastPlayingTickAt: number | null = null;
let _firstPlayLatencyMs: number | undefined = undefined;

const resetSustainedPlaybackTracking = (attemptId?: number | null) => {
  _sustainedAttemptId = attemptId ?? null;
  _sustainedPlayMs = 0;
  _lastPlayingTickAt = null;
  _firstPlayLatencyMs = undefined;
};

const getAttemptElapsedMs = (): number | undefined =>
  _attemptStartedAt !== null ? Math.max(0, Date.now() - _attemptStartedAt) : undefined;

const recordPlaybackCatchError = (
  stage: string,
  error: unknown,
  rawUrl?: string,
  source?: string
) => {
  AppErrorLogManager.record({
    type: "playback",
    page: "play",
    stage,
    ...(source ? { source } : {}),
    errorType: stage,
    ...(rawUrl ? { rawUrl } : {}),
    message: error,
  }).catch((logError) => {
    logger.warn(`Failed to record ${stage} error log:`, logError);
  });
};

const isPlaybackStatusUsable = (status: AVPlaybackStatus | null | undefined): boolean => {
  if (!status) return false;
  if (status.isLoaded) return true;
  const partial = status as { isPlaying?: boolean; positionMillis?: number };
  return Boolean(
    partial.isPlaying ||
      (typeof partial.positionMillis === "number" &&
        Number.isFinite(partial.positionMillis) &&
        partial.positionMillis > 0)
  );
};

const getStatusPositionMillis = (status: AVPlaybackStatus | null | undefined): number => {
  if (!status) return 0;
  const pos = (status as { positionMillis?: number }).positionMillis;
  return typeof pos === "number" && Number.isFinite(pos) && pos >= 0 ? pos : 0;
};

const getStatusDurationMillis = (status: AVPlaybackStatus | null | undefined): number => {
  if (!status) return 0;
  const dur = (status as { durationMillis?: number }).durationMillis;
  return typeof dur === "number" && Number.isFinite(dur) && dur > 0 ? dur : 0;
};

interface Episode {
  url: string;
  title: string;
}

export interface AdFilterStatus {
  filtered: boolean;
  removedBlocks: number;
  discontinuityStripped?: number;
  reason?: string;
  episodeIndex: number;
}

interface PlayerState {
  videoRef: RefObject<Video> | null;
  currentEpisodeIndex: number;
  episodes: Episode[];
  resolvedEpisodeUrl: string | null;
  isResolvingAdFilter: boolean;
  adFilterStatus: AdFilterStatus | null;
  _adFilterRequestId: number;
  _loadGeneration: number;
  playbackError: string | null;
  playbackAttemptId: number;
  autoSourceSwitchCount: number;
  fallbackUsedForCurrentEpisode: boolean;
  status: AVPlaybackStatus | null;
  isLoading: boolean;
  showControls: boolean;
  showEpisodeModal: boolean;
  showSourceModal: boolean;
  showSpeedModal: boolean;
  showNextEpisodeOverlay: boolean;
  isSeeking: boolean;
  isScrubbing: boolean;
  isUserPaused: boolean;
  seekPosition: number;
  seekSeq: number;
  lastSeekTargetMs: number;
  progressPosition: number;
  estimatedDurationMillis: number;
  initialPosition: number;
  playbackRate: number;
  introEndTime?: number;
  outroStartTime?: number;
  setVideoRef: (ref: RefObject<Video>) => void;
  loadVideo: (options: {
    source: string;
    id: string;
    title: string;
    episodeIndex: number;
    position?: number;
  }) => Promise<void>;
  playEpisode: (index: number) => void;
  togglePlayPause: () => void;
  seek: (duration: number) => void;
  seekTo: (positionMs: number) => void;
  setIsScrubbing: (scrubbing: boolean) => void;
  handlePlaybackStatusUpdate: (newStatus: AVPlaybackStatus, meta?: PlaybackStatusMeta) => void;
  setLoading: (loading: boolean) => void;
  setPlaybackError: (message: string | null, stage?: PlaybackErrorStage, rawUrl?: string) => void;
  watchdogFallbackToOriginal: (reason?: "timeout" | "resolve_timeout" | "error") => boolean;
  setShowControls: (show: boolean) => void;
  setShowEpisodeModal: (show: boolean) => void;
  setShowSourceModal: (show: boolean) => void;
  setShowSpeedModal: (show: boolean) => void;
  setShowNextEpisodeOverlay: (show: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setIntroEndTime: () => void;
  setOutroStartTime: () => void;
  reset: () => void;
  _seekTimeout?: NodeJS.Timeout;
  _seekSaveTimeout?: NodeJS.Timeout;
  _isRecordSaveThrottled: boolean;
  _isSwitchingEpisode: boolean;
  _handlingErrorKey: string | null;
  // Internal helper
  _savePlayRecord: (updates?: Partial<PlayRecord>, options?: { immediate?: boolean }) => void;
  _resolveEpisodeUrl: (index: number, episodesList?: Episode[]) => Promise<void>;
  handleVideoError: (
    errorType: PlaybackErrorType,
    failedUrl: string,
    rawMessage?: string,
    options?: HandleVideoErrorOptions
  ) => Promise<void>;
}

type SeekRequest =
  | { mode: "relative"; deltaMs: number }
  | { mode: "absolute"; targetMs: number };

async function performPlayerSeek(
  get: () => PlayerState,
  set: (
    partial: Partial<PlayerState> | ((state: PlayerState) => Partial<PlayerState>)
  ) => void,
  request: SeekRequest
): Promise<void> {
  if (request.mode === "absolute" && !Number.isFinite(request.targetMs)) {
    return;
  }

  const { status, videoRef, currentEpisodeIndex, playbackAttemptId, estimatedDurationMillis } = get();
  const player = videoRef?.current;
  if (!player?.setPositionAsync) {
    Toast.show({
      type: "info",
      text1: "播放器尚未就緒，暫無法快轉/快退",
      visibilityTime: 1500,
    });
    return;
  }

  const snapshotDetail = useDetailStore.getState().detail;
  const snapshotEpisodeIndex = currentEpisodeIndex;
  const snapshotSource = snapshotDetail?.source;
  const snapshotId = snapshotDetail?.id != null ? snapshotDetail.id.toString() : undefined;
  const snapshotAttemptId = playbackAttemptId;

  // v23: never let a stale/frozen store status block seek. When store status is unloaded
  // (or when starting a non-cumulative seek), query the native player via getStatusAsync()
  // and treat isLoaded / isPlaying / positionMillis > 0 as seekable.
  let canSeek = isPlaybackStatusUsable(status);
  let basePosition = getStatusPositionMillis(status);
  let nativeDurationMillis = getStatusDurationMillis(status);
  let freshStatus: AVPlaybackStatus | undefined;

  const stateNow = get();
  const isCumulativeRelative =
    request.mode === "relative" &&
    stateNow.isSeeking &&
    typeof stateNow.lastSeekTargetMs === "number";

  if (isCumulativeRelative) {
    // v19: cumulative seek base so rapid left/right presses keep accumulating
    canSeek = true;
    basePosition = stateNow.lastSeekTargetMs;
  } else if (request.mode === "absolute" && stateNow.isSeeking && nativeDurationMillis > 0) {
    // Absolute seek overrides cumulative base immediately when effective duration is already known
    canSeek = true;
  } else {
    if (request.mode === "absolute" && stateNow.isSeeking) {
      canSeek = true;
    }
    try {
      freshStatus = await player.getStatusAsync?.();
      if (get().playbackAttemptId !== snapshotAttemptId) {
        return;
      }
      if (isPlaybackStatusUsable(freshStatus)) {
        canSeek = true;
        basePosition = getStatusPositionMillis(freshStatus);
        const freshDuration = getStatusDurationMillis(freshStatus);
        if (freshDuration > 0) {
          nativeDurationMillis = freshDuration;
        }
      }
    } catch {
      // fall back to store status
    }
  }

  if (!canSeek) {
    Toast.show({
      type: "info",
      text1: "影片載入中，暫無法快轉/快退",
      visibilityTime: 1500,
    });
    return;
  }

  // v22: prefer native durationMillis, fall back to estimated playlist duration (e.g. HLS/ad-filter)
  // so progress bar and seeking remain responsive instead of sticking at 00:00.
  const { millis: durationMillis } = resolveEffectiveDurationMillis(
    nativeDurationMillis,
    estimatedDurationMillis
  );
  const snapshotDurationSec = Math.floor(durationMillis / 1000);

  const rawTargetMs =
    request.mode === "relative" ? basePosition + request.deltaMs : request.targetMs;
  const newPosition = resolveClampedSeekTargetMs(rawTargetMs, durationMillis);
  if (newPosition === null) {
    return;
  }

  try {
    await player.setPositionAsync(newPosition);
  } catch (error) {
    logger.debug("Failed to seek video:", error);
    Toast.show({
      type: "error",
      text1: request.mode === "absolute" ? "跳轉失敗" : "快轉/快退失敗",
      visibilityTime: 2000,
    });
    return;
  }

  if (get().playbackAttemptId !== snapshotAttemptId) {
    return;
  }

  set((state) => {
    const activeUrl = selectPlayableEpisodeUrl(state);
    const freshUri =
      freshStatus?.isLoaded && typeof freshStatus.uri === "string"
        ? freshStatus.uri.trim()
        : "";
    const shouldSyncFreshStatus = Boolean(
      !state.status?.isLoaded &&
        freshStatus?.isLoaded &&
        state.playbackAttemptId === snapshotAttemptId &&
        !state.playbackError &&
        !state.isResolvingAdFilter &&
        !state._isSwitchingEpisode &&
        (!freshUri || !activeUrl || isPlaybackStatusUriMatch(freshUri, activeUrl))
    );
    const nextRatio =
      durationMillis > 0 ? Math.min(1, Math.max(0, newPosition / durationMillis)) : 0;

    return {
      isSeeking: true,
      seekPosition: nextRatio,
      seekSeq: state.seekSeq + 1,
      lastSeekTargetMs: newPosition,
      ...(shouldSyncFreshStatus && freshStatus?.isLoaded
        ? {
            status: freshStatus,
            progressPosition: nextRatio,
            ...(state.isLoading && freshStatus.isPlaying ? { isLoading: false } : {}),
          }
        : {}),
    };
  });

  if (durationMillis <= 0) {
    Toast.show({
      type: "info",
      text1:
        request.mode === "absolute"
          ? `跳轉至 ${formatDuration(newPosition)}`
          : `${request.deltaMs >= 0 ? "快轉" : "快退"}至 ${formatDuration(newPosition)}`,
      visibilityTime: 1500,
    });
  }

  const prevSeekTimeout = get()._seekTimeout;
  if (prevSeekTimeout) {
    clearTimeout(prevSeekTimeout);
  }
  const timeoutId = setTimeout(() => set({ isSeeking: false, _seekTimeout: undefined }), 1000);

  const prevSeekSaveTimeout = get()._seekSaveTimeout;
  if (prevSeekSaveTimeout) {
    clearTimeout(prevSeekSaveTimeout);
  }
  const seekSaveTimeoutId = setTimeout(() => {
    set({ _seekSaveTimeout: undefined });
    const liveState = get();
    const liveDetail = useDetailStore.getState().detail;
    // Guard: only save if still on the exact same episode/source/attempt as when seek happened
    if (
      liveState.playbackAttemptId !== snapshotAttemptId ||
      liveState.currentEpisodeIndex !== snapshotEpisodeIndex ||
      liveDetail?.source !== snapshotSource ||
      (liveDetail?.id != null ? liveDetail.id.toString() : undefined) !== snapshotId
    ) {
      return;
    }
    liveState._savePlayRecord(
      {
        index: snapshotEpisodeIndex + 1,
        play_time: Math.floor(newPosition / 1000),
        total_time: snapshotDurationSec,
      },
      { immediate: true }
    );
  }, 1500);

  set({ _seekTimeout: timeoutId, _seekSaveTimeout: seekSaveTimeoutId });
}

const usePlayerStore = create<PlayerState>((set, get) => ({
  videoRef: null,
  episodes: [],
  resolvedEpisodeUrl: null,
  isResolvingAdFilter: false,
  adFilterStatus: null,
  _adFilterRequestId: 0,
  _loadGeneration: 0,
  playbackError: null,
  playbackAttemptId: 0,
  autoSourceSwitchCount: 0,
  fallbackUsedForCurrentEpisode: false,
  currentEpisodeIndex: -1,
  status: null,
  isLoading: true,
  showControls: false,
  showEpisodeModal: false,
  showSourceModal: false,
  showSpeedModal: false,
  showNextEpisodeOverlay: false,
  isSeeking: false,
  isScrubbing: false,
  isUserPaused: false,
  seekPosition: 0,
  seekSeq: 0,
  lastSeekTargetMs: 0,
  progressPosition: 0,
  estimatedDurationMillis: 0,
  initialPosition: 0,
  playbackRate: 1.0,
  introEndTime: undefined,
  outroStartTime: undefined,
  _seekTimeout: undefined,
  _seekSaveTimeout: undefined,
  _isRecordSaveThrottled: false,
  _isSwitchingEpisode: false,
  _handlingErrorKey: null,

  setVideoRef: (ref) => set({ videoRef: ref }),

  loadVideo: async ({ source, id, episodeIndex, position, title }) => {
    const perfStart = performance.now();
    logger.info(`[PERF] PlayerStore.loadVideo START - source: ${source}, id: ${id}, title: ${title}`);

    const { _seekTimeout, _seekSaveTimeout } = get();
    if (_seekTimeout) clearTimeout(_seekTimeout);
    if (_seekSaveTimeout) clearTimeout(_seekSaveTimeout);
    adFilterService.setActivePlaybackUrl?.(null);

    const loadGen = get()._loadGeneration + 1;
    let detail = useDetailStore.getState().detail;
    let episodes: string[] = [];

    // 如果有detail，使用detail的source获取episodes；否则使用传入的source
    if (detail && detail.source) {
      logger.info(`[INFO] Using existing detail source "${detail.source}" to get episodes`);
      episodes = episodesSelectorBySource(detail.source)(useDetailStore.getState());
    } else {
      logger.info(`[INFO] No existing detail, using provided source "${source}" to get episodes`);
      episodes = episodesSelectorBySource(source)(useDetailStore.getState());
    }

    set((state) => ({
      _loadGeneration: loadGen,
      _adFilterRequestId: state._adFilterRequestId + 1,
      resolvedEpisodeUrl: null,
      isResolvingAdFilter: false,
      adFilterStatus: null,
      status: null,
      isSeeking: false,
      isScrubbing: false,
      isUserPaused: false,
      _seekTimeout: undefined,
      _seekSaveTimeout: undefined,
      isLoading: true,
      playbackError: null,
      autoSourceSwitchCount: 0,
      fallbackUsedForCurrentEpisode: false,
    }));

    const needsDetailInit = !detail || !episodes || episodes.length === 0 || detail.title !== title;
    logger.info(`[PERF] Detail check - needsInit: ${needsDetailInit}, hasDetail: ${!!detail}, episodesCount: ${episodes?.length || 0}`);

    if (needsDetailInit) {
      const detailInitStart = performance.now();
      logger.info(`[PERF] DetailStore.init START - ${title}`);

      await useDetailStore.getState().init(title, source, id);

      if (get()._loadGeneration !== loadGen) {
        logger.info(`[GUARD] Stale loadVideo gen=${loadGen} aborted after DetailStore.init`);
        return;
      }

      const detailInitEnd = performance.now();
      logger.info(`[PERF] DetailStore.init END - took ${(detailInitEnd - detailInitStart).toFixed(2)}ms`);
      
      detail = useDetailStore.getState().detail;
      
      if (!detail) {
        logger.error(`[ERROR] Detail not found after initialization for "${title}" (source: ${source}, id: ${id})`);
        
        // 检查DetailStore的错误状态
        const detailStoreState = useDetailStore.getState();
        const message = detailStoreState.error || "找不到影片詳情，請稍後重試";
        if (detailStoreState.error) {
          logger.error(`[ERROR] DetailStore error: ${detailStoreState.error}`);
        } else {
          logger.error(`[ERROR] DetailStore init completed but no detail found and no error reported`);
        }
        LastPlaybackErrorManager.save({
          stage: "detail",
          message,
          source,
          episodeIndex: episodeIndex + 1,
        });
        set({
          isLoading: false,
          playbackError: message,
        });
        return;
      }
      
      // 使用DetailStore找到的实际source来获取episodes，而不是原始的preferredSource
      logger.info(`[INFO] Using actual source "${detail.source}" instead of preferred source "${source}"`);  
      episodes = episodesSelectorBySource(detail.source)(useDetailStore.getState());
      
      if (!episodes || episodes.length === 0) {
        logger.error(`[ERROR] No episodes found for "${title}" from source "${detail.source}" (${detail.source_name})`);
        
        // 尝试从searchResults中直接获取episodes
        const detailStoreState = useDetailStore.getState();
        logger.info(`[INFO] Available sources in searchResults: ${detailStoreState.searchResults.map(r => `${r.source}(${r.episodes?.length || 0} episodes)`).join(', ')}`);
        
        // 如果当前source没有episodes，尝试使用第一个有episodes的source
        const sourceWithEpisodes = detailStoreState.searchResults.find(r => r.episodes && r.episodes.length > 0);
        if (sourceWithEpisodes) {
          logger.info(`[FALLBACK] Using alternative source "${sourceWithEpisodes.source}" with ${sourceWithEpisodes.episodes.length} episodes`);
          episodes = sourceWithEpisodes.episodes;
          // 更新detail为有episodes的source
          detail = sourceWithEpisodes;
        } else {
          logger.error(`[ERROR] No source with episodes found in searchResults`);
          const message = "此影片目前沒有可用的播放集數";
          LastPlaybackErrorManager.save({
            stage: "detail",
            message,
            source: detail.source,
            episodeIndex: episodeIndex + 1,
          });
          set({ isLoading: false, playbackError: message });
          return;
        }
      }
      
      logger.info(`[SUCCESS] Detail and episodes loaded - source: ${detail.source_name}, episodes: ${episodes.length}`);
    } else {
      logger.info(`[PERF] Skipping DetailStore.init - using cached data`);
      
      // 即使是缓存的数据，也要确保使用正确的source获取episodes
      if (detail && detail.source && detail.source !== source) {
        logger.info(`[INFO] Cached detail source "${detail.source}" differs from provided source "${source}", updating episodes`);
        episodes = episodesSelectorBySource(detail.source)(useDetailStore.getState());
        
        if (!episodes || episodes.length === 0) {
          logger.warn(`[WARN] Cached detail source "${detail.source}" has no episodes, trying provided source "${source}"`);
          episodes = episodesSelectorBySource(source)(useDetailStore.getState());
        }
      }
    }

    // 最终验证：确保我们有有效的detail和episodes数据
    if (!detail) {
      logger.error(`[ERROR] Final check failed: detail is null`);
      const message = "找不到影片詳情，請稍後重試";
      LastPlaybackErrorManager.save({
        stage: "detail",
        message,
        source,
        episodeIndex: episodeIndex + 1,
      });
      set({ isLoading: false, playbackError: message });
      return;
    }
    
    if (!episodes || episodes.length === 0) {
      logger.error(`[ERROR] Final check failed: no episodes available for source "${detail.source}" (${detail.source_name})`);
      const message = "此來源目前沒有可用的播放集數";
      LastPlaybackErrorManager.save({
        stage: "detail",
        message,
        source: detail.source,
        episodeIndex: episodeIndex + 1,
      });
      set({ isLoading: false, playbackError: message });
      return;
    }
    
    logger.info(`[SUCCESS] Final validation passed - detail: ${detail.source_name}, episodes: ${episodes.length}`);

    try {
      const storageStart = performance.now();
      logger.info(`[PERF] Storage operations START`);
      
      const playRecord = await PlayRecordManager.get(detail!.source, detail!.id.toString());
      if (get()._loadGeneration !== loadGen) {
        logger.info(`[GUARD] Stale loadVideo gen=${loadGen} aborted after PlayRecordManager.get`);
        return;
      }
      const storagePlayRecordEnd = performance.now();
      logger.info(`[PERF] PlayRecordManager.get took ${(storagePlayRecordEnd - storageStart).toFixed(2)}ms`);
      
      const playerSettings = await PlayerSettingsManager.get(detail!.source, detail!.id.toString());
      if (get()._loadGeneration !== loadGen) {
        logger.info(`[GUARD] Stale loadVideo gen=${loadGen} aborted after PlayerSettingsManager.get`);
        return;
      }
      const storageEnd = performance.now();
      logger.info(`[PERF] PlayerSettingsManager.get took ${(storageEnd - storagePlayRecordEnd).toFixed(2)}ms`);
      logger.info(`[PERF] Total storage operations took ${(storageEnd - storageStart).toFixed(2)}ms`);
      
      const initialPositionFromRecord =
        playRecord?.index === episodeIndex + 1 && playRecord?.play_time
          ? playRecord.play_time * 1000
          : 0;
      const savedPlaybackRate = playerSettings?.playbackRate || 1.0;
      
      const episodesMappingStart = performance.now();
      const mappedEpisodes = episodes.map((ep, index) => ({
        url: ep,
        title: `第 ${index + 1} 集`,
      }));
      const episodesMappingEnd = performance.now();
      logger.info(`[PERF] Episodes mapping (${episodes.length} episodes) took ${(episodesMappingEnd - episodesMappingStart).toFixed(2)}ms`);

      const safeEpisodeIndex =
        Number.isFinite(episodeIndex) && episodeIndex >= 0 && episodeIndex < mappedEpisodes.length
          ? episodeIndex
          : 0;
      const rawUrl = mappedEpisodes[safeEpisodeIndex]?.url?.trim() || "";
      const adFilterEnabled = useSettingsStore.getState().adFilterEnabled;
      const needsAdFilter = Boolean(rawUrl && adFilterEnabled && isM3u8Url(rawUrl));

      set((state) => ({
        isLoading: true,
        currentEpisodeIndex: safeEpisodeIndex,
        initialPosition: position ?? initialPositionFromRecord,
        playbackRate: savedPlaybackRate,
        episodes: mappedEpisodes,
        resolvedEpisodeUrl: needsAdFilter ? null : rawUrl || null,
        isResolvingAdFilter: needsAdFilter,
        adFilterStatus: null,
        estimatedDurationMillis: 0,
        introEndTime: playRecord?.introEndTime || playerSettings?.introEndTime,
        outroStartTime: playRecord?.outroStartTime || playerSettings?.outroStartTime,
        playbackError: null,
        status: null,
        fallbackUsedForCurrentEpisode: false,
        playbackAttemptId: state.playbackAttemptId + 1,
      }));

      if (!needsAdFilter) {
        _attemptStartedAt = rawUrl ? Date.now() : null;
        const isNativeEngine = useSettingsStore.getState().playbackEngine === "native";
        if (!isNativeEngine && rawUrl && isM3u8Url(rawUrl)) {
          const durationAttemptId = get().playbackAttemptId;
          getDurationFromM3U8(rawUrl)
            .then((ms) => {
              if (!ms || ms <= 0) return;
              const live = get();
              if (live.playbackAttemptId !== durationAttemptId) return;
              if (live.status?.isLoaded && live.status.durationMillis && live.status.durationMillis > 0) return;
              if (live.estimatedDurationMillis === 0) {
                set({ estimatedDurationMillis: ms });
              }
            })
            .catch((error) => {
              if (get().playbackAttemptId !== durationAttemptId) return;
              recordPlaybackCatchError("duration_estimate", error, rawUrl, detail?.source);
            });
        }
      }

      if (needsAdFilter) {
        await get()._resolveEpisodeUrl(safeEpisodeIndex, mappedEpisodes);
      }
      
      const perfEnd = performance.now();
      logger.info(`[PERF] PlayerStore.loadVideo COMPLETE - total time: ${(perfEnd - perfStart).toFixed(2)}ms`);
      
    } catch (error) {
      if (get()._loadGeneration !== loadGen) {
        logger.info(`[GUARD] Stale loadVideo gen=${loadGen} error ignored`);
        return;
      }
      logger.debug("Failed to load play record", error);
      const message = error instanceof Error ? error.message : "載入播放資訊失敗，請重試";
      const elapsedMs = getAttemptElapsedMs();
      LastPlaybackErrorManager.save({
        stage: "detail",
        message,
        source: detail?.source || source,
        episodeIndex: episodeIndex + 1,
        errorType: "detail",
        elapsedMs,
      });
      AppErrorLogManager.record({
        type: "playback",
        page: "play",
        stage: "detail",
        source: detail?.source || source,
        errorType: "detail",
        elapsedMs,
        message,
      }).catch((logError) => {
        logger.warn("Failed to record detail error log:", logError);
      });
      set({ isLoading: false, playbackError: message });
      
      const perfEnd = performance.now();
      logger.info(`[PERF] PlayerStore.loadVideo ERROR - total time: ${(perfEnd - perfStart).toFixed(2)}ms`);
    }
  },

  _resolveEpisodeUrl: async (index, episodesList) => {
    const list = episodesList ?? get().episodes;
    const rawUrl = list[index]?.url?.trim() || "";
    const requestId = get()._adFilterRequestId + 1;

    if (!rawUrl) {
      adFilterService.setActivePlaybackUrl?.(null);
      set({
        _adFilterRequestId: requestId,
        resolvedEpisodeUrl: null,
        isResolvingAdFilter: false,
        adFilterStatus: null,
      });
      return;
    }

    const { adFilterEnabled, playbackEngine } = useSettingsStore.getState();
    const isNativeEngine = playbackEngine === "native";
    const stripDiscontinuity = false; // v19: experiment removed (ExoPlayer stall)
    _attemptStartedAt = Date.now();
    if (!adFilterEnabled || !isM3u8Url(rawUrl)) {
      adFilterService.setActivePlaybackUrl?.(null);
      set({
        _adFilterRequestId: requestId,
        resolvedEpisodeUrl: rawUrl,
        isResolvingAdFilter: false,
        adFilterStatus: null,
        estimatedDurationMillis: 0,
      });
      if (!isNativeEngine) {
        const durationAttemptId = get().playbackAttemptId;
        getDurationFromM3U8(rawUrl)
          .then((ms) => {
            if (!ms || ms <= 0) return;
            const live = get();
            if (live.playbackAttemptId !== durationAttemptId) return;
            if (live.status?.isLoaded && live.status.durationMillis && live.status.durationMillis > 0) return;
            if (live.estimatedDurationMillis === 0) {
              set({ estimatedDurationMillis: ms });
            }
          })
          .catch((error) => {
            if (get().playbackAttemptId !== durationAttemptId) return;
            recordPlaybackCatchError(
              "duration_estimate",
              error,
              rawUrl,
              useDetailStore.getState().detail?.source
            );
          });
      }
      return;
    }

    adFilterService.setActivePlaybackUrl?.(null);
    set({
      _adFilterRequestId: requestId,
      resolvedEpisodeUrl: null,
      isResolvingAdFilter: true,
      adFilterStatus: null,
      estimatedDurationMillis: 0,
    });

    try {
      const result = await adFilterService.resolvePlayableUrl(rawUrl, {
        enabled: adFilterEnabled,
        stripDiscontinuity,
      });
      if (get()._adFilterRequestId !== requestId) {
        return;
      }
      const nextUrl = result.url || rawUrl;
      const statsDurationSec =
        !isNativeEngine &&
        typeof result.estimatedDurationSec === "number" &&
        result.estimatedDurationSec > 0
          ? result.estimatedDurationSec
          : !isNativeEngine && result.stats && !result.stats.isLive && result.stats.keptDuration > 0
          ? result.stats.keptDuration
          : 0;
      const statsDurationMs = statsDurationSec > 0 ? Math.round(statsDurationSec * 1000) : 0;
      adFilterService.setActivePlaybackUrl?.(result.filtered ? nextUrl : null);
      set({
        resolvedEpisodeUrl: nextUrl,
        isResolvingAdFilter: false,
        estimatedDurationMillis: statsDurationMs,
        adFilterStatus: {
          filtered: result.filtered,
          removedBlocks: result.stats?.removedBlocks ?? 0,
          reason: result.reason,
          episodeIndex: index,
        },
      });
      if (!isNativeEngine && statsDurationMs === 0 && isM3u8Url(rawUrl)) {
        const durationAttemptId = get().playbackAttemptId;
        getDurationFromM3U8(rawUrl)
          .then((ms) => {
            if (!ms || ms <= 0) return;
            const live = get();
            if (live.playbackAttemptId !== durationAttemptId) return;
            if (live.status?.isLoaded && live.status.durationMillis && live.status.durationMillis > 0) return;
            if (live.estimatedDurationMillis === 0) {
              set({ estimatedDurationMillis: ms });
            }
          })
          .catch((error) => {
            if (get().playbackAttemptId !== durationAttemptId) return;
            recordPlaybackCatchError(
              "duration_estimate",
              error,
              rawUrl,
              useDetailStore.getState().detail?.source
            );
          });
      }
    } catch (error) {
      logger.warn("Failed to resolve ad-filtered URL, falling back:", error);
      if (get()._adFilterRequestId !== requestId) {
        return;
      }
      adFilterService.setActivePlaybackUrl?.(null);
      set({
        resolvedEpisodeUrl: rawUrl,
        isResolvingAdFilter: false,
        adFilterStatus: {
          filtered: false,
          removedBlocks: 0,
          reason: "error",
          episodeIndex: index,
        },
      });
    } finally {
      // Guarantee isResolvingAdFilter is never left stuck true for the active request
      if (get()._adFilterRequestId === requestId && get().isResolvingAdFilter) {
        set((state) => ({
          resolvedEpisodeUrl: state.resolvedEpisodeUrl || rawUrl,
          isResolvingAdFilter: false,
        }));
      }
    }
  },

  playEpisode: async (index) => {
    if (get()._isSwitchingEpisode) {
      return;
    }
    const {
      episodes,
      videoRef,
      resolvedEpisodeUrl: prevResolvedUrl,
      currentEpisodeIndex,
      _seekTimeout,
      _seekSaveTimeout,
    } = get();
    if (index >= 0 && index < episodes.length) {
      // 換集前先立即儲存舊集進度並清除舊集延遲 seek 存檔
      if (currentEpisodeIndex >= 0 && currentEpisodeIndex !== index) {
        get()._savePlayRecord({}, { immediate: true });
      }
      if (_seekTimeout) clearTimeout(_seekTimeout);
      if (_seekSaveTimeout) clearTimeout(_seekSaveTimeout);
      adFilterService.setActivePlaybackUrl?.(null);

      set((state) => ({
        _isSwitchingEpisode: true,
        _loadGeneration: state._loadGeneration + 1,
        currentEpisodeIndex: index,
        resolvedEpisodeUrl: null,
        isResolvingAdFilter: false,
        showNextEpisodeOverlay: false,
        initialPosition: 0,
        progressPosition: 0,
        estimatedDurationMillis: 0,
        seekPosition: 0,
        isSeeking: false,
        isScrubbing: false,
        isUserPaused: false,
        _seekTimeout: undefined,
        _seekSaveTimeout: undefined,
        playbackError: null,
        status: null,
        autoSourceSwitchCount: 0,
        fallbackUsedForCurrentEpisode: false,
        adFilterStatus: null,
        playbackAttemptId: state.playbackAttemptId + 1,
      }));
      try {
        await get()._resolveEpisodeUrl(index, episodes);
        const nextResolvedUrl = get().resolvedEpisodeUrl;
        // When the URI changes, <Video shouldPlay /> handles loading the new source automatically.
        // Only call replayAsync if we are replaying the exact same URI and the ref is mounted.
        if (nextResolvedUrl && nextResolvedUrl === prevResolvedUrl && videoRef?.current) {
          try {
            await videoRef.current.replayAsync();
          } catch (error) {
            logger.debug("Failed to replay video:", error);
            Toast.show({ type: "error", text1: "播放失败" });
          }
        }
      } finally {
        set({ _isSwitchingEpisode: false });
      }
    }
  },

  togglePlayPause: async () => {
    const { status, videoRef, playbackAttemptId } = get();
    const player = videoRef?.current;
    if (!player) return;

    let canToggle = Boolean(status?.isLoaded);
    let isCurrentlyPlaying = Boolean(status?.isLoaded && status.isPlaying);

    if (!canToggle) {
      try {
        const fresh = await player.getStatusAsync?.();
        if (get().playbackAttemptId !== playbackAttemptId) {
          return;
        }
        if (isPlaybackStatusUsable(fresh)) {
          canToggle = true;
          isCurrentlyPlaying = Boolean((fresh as { isPlaying?: boolean }).isPlaying);
        }
      } catch {
        // fall through: leave canToggle false
      }
    }

    if (!canToggle) {
      return;
    }

    try {
      if (isCurrentlyPlaying) {
        set({ isUserPaused: true });
        await player.pauseAsync();
      } else {
        set({ isUserPaused: false });
        await player.playAsync();
      }
    } catch (error) {
      logger.debug("Failed to toggle play/pause:", error);
      Toast.show({ type: "error", text1: "操作失败" });
    }
  },

  setIsScrubbing: (scrubbing) => {
    const next = Boolean(scrubbing);
    if (get().isScrubbing !== next) {
      set({ isScrubbing: next });
    }
  },

  seek: async (duration) => {
    await performPlayerSeek(get, set, { mode: "relative", deltaMs: duration });
  },

  seekTo: async (positionMs) => {
    await performPlayerSeek(get, set, { mode: "absolute", targetMs: positionMs });
  },

  setIntroEndTime: () => {
    const { status, introEndTime: existingIntroEndTime } = get();
    const detail = useDetailStore.getState().detail;
    if (!status?.isLoaded || !detail) return;

    if (existingIntroEndTime) {
      // Clear the time
      set({ introEndTime: undefined });
      get()._savePlayRecord({ introEndTime: undefined }, { immediate: true });
      Toast.show({
        type: "info",
        text1: "已清除片头时间",
      });
    } else {
      // Set the time
      const newIntroEndTime = status.positionMillis;
      set({ introEndTime: newIntroEndTime });
      get()._savePlayRecord({ introEndTime: newIntroEndTime }, { immediate: true });
      Toast.show({
        type: "success",
        text1: "设置成功",
        text2: "片头时间已记录。",
      });
    }
  },

  setOutroStartTime: () => {
    const { status, outroStartTime: existingOutroStartTime } = get();
    const detail = useDetailStore.getState().detail;
    if (!status?.isLoaded || !detail) return;

    if (existingOutroStartTime) {
      // Clear the time
      set({ outroStartTime: undefined });
      get()._savePlayRecord({ outroStartTime: undefined }, { immediate: true });
      Toast.show({
        type: "info",
        text1: "已清除片尾时间",
      });
    } else {
      // Set the time
      if (!status.durationMillis) return;
      const newOutroStartTime = status.durationMillis - status.positionMillis;
      set({ outroStartTime: newOutroStartTime });
      get()._savePlayRecord({ outroStartTime: newOutroStartTime }, { immediate: true });
      Toast.show({
        type: "success",
        text1: "设置成功",
        text2: "片尾时间已记录。",
      });
    }
  },

  _savePlayRecord: (updates = {}, options = {}) => {
    const { immediate = false } = options;
    if (!immediate) {
      if (get()._isRecordSaveThrottled) {
        return;
      }
      set({ _isRecordSaveThrottled: true });
      setTimeout(() => {
        set({ _isRecordSaveThrottled: false });
      }, 10000); // 10 seconds
    }

    const { detail } = useDetailStore.getState();
    const { currentEpisodeIndex, episodes, status, introEndTime, outroStartTime } = get();
    if (detail && status?.isLoaded) {
      const existingRecord = {
        introEndTime,
        outroStartTime,
      };
      PlayRecordManager.save(detail.source, detail.id.toString(), {
        title: detail.title,
        cover: detail.poster || "",
        index: currentEpisodeIndex + 1,
        total_episodes: episodes.length,
        play_time: Math.floor(status.positionMillis / 1000),
        total_time: status.durationMillis ? Math.floor(status.durationMillis / 1000) : 0,
        source_name: detail.source_name,
        year: detail.year || "",
        ...existingRecord,
        ...updates,
      });
    }
  },

  handlePlaybackStatusUpdate: (newStatus, meta) => {
    const state = get();
    if (meta?.attemptId !== undefined && meta.attemptId !== state.playbackAttemptId) {
      return;
    }

    const activePlayableUrl = selectPlayableEpisodeUrl(state);
    if (meta?.expectedUri && activePlayableUrl) {
      if (!isPlaybackStatusUriMatch(meta.expectedUri, activePlayableUrl)) {
        return;
      }
    }

    if (!newStatus.isLoaded) {
      if (newStatus.error) {
        logger.debug(`Playback Error: ${newStatus.error}`);
      }
      if (!state.playbackError) {
        set({ status: newStatus });
      }
      return;
    }

    if (state.isResolvingAdFilter || state._isSwitchingEpisode || state.playbackError) {
      return;
    }

    // Reject stale native status events from a previous episode/source URI.
    // Use path-aware matching because Android expo-av sends mUri.getPath() (path-only).
    if (typeof newStatus.uri === "string" && newStatus.uri.trim() && activePlayableUrl) {
      if (!isPlaybackStatusUriMatch(newStatus.uri, activePlayableUrl)) {
        return;
      }
    }

    const { currentEpisodeIndex, episodes, outroStartTime, playEpisode } = state;
    const detail = useDetailStore.getState().detail;

    if (
      outroStartTime &&
      newStatus.durationMillis &&
      newStatus.positionMillis >= newStatus.durationMillis - outroStartTime
    ) {
      if (currentEpisodeIndex < episodes.length - 1) {
        playEpisode(currentEpisodeIndex + 1);
        return; // Stop further processing for this update
      }
    }

    if (detail && newStatus.durationMillis) {
      get()._savePlayRecord();

      const isNearEnd = newStatus.positionMillis / newStatus.durationMillis > 0.95;
      if (isNearEnd && currentEpisodeIndex < episodes.length - 1 && !outroStartTime) {
        set({ showNextEpisodeOverlay: true });
      } else {
        set({ showNextEpisodeOverlay: false });
      }
    }

    if (newStatus.didJustFinish) {
      if (currentEpisodeIndex < episodes.length - 1) {
        playEpisode(currentEpisodeIndex + 1);
      }
    }

    const { millis: effectiveDurationMillis } = resolveEffectiveDurationMillis(
      newStatus.durationMillis,
      state.estimatedDurationMillis
    );
    const progressPosition =
      effectiveDurationMillis > 0
        ? Math.min(1, Math.max(0, newStatus.positionMillis / effectiveDurationMillis))
        : 0;
    const shouldClearLoading = Boolean(get().isLoading && newStatus.isPlaying);
    const attemptId = get().playbackAttemptId;
    if (_sustainedAttemptId !== attemptId) {
      resetSustainedPlaybackTracking(attemptId);
    }
    if (newStatus.isPlaying && !newStatus.isBuffering && detail) {
      const now = Date.now();
      if (_firstPlayLatencyMs === undefined && _attemptStartedAt !== null) {
        _firstPlayLatencyMs = Math.max(0, now - _attemptStartedAt);
      }
      if (_lastPlayingTickAt !== null) {
        const delta = now - _lastPlayingTickAt;
        if (delta > 0) {
          _sustainedPlayMs += delta;
        }
      }
      _lastPlayingTickAt = now;
      if (
        _sustainedPlayMs >= SOURCE_HEALTH_SUCCESS_MIN_PLAY_MS &&
        _lastRecordedSuccessAttemptId !== attemptId
      ) {
        _lastRecordedSuccessAttemptId = attemptId;
        recordSourceSuccess(detail.source, detail.source_name, _firstPlayLatencyMs);
        useDetailStore.getState().clearFailedSource(detail.source);
      }
    } else {
      _lastPlayingTickAt = null;
    }
    set({
      status: newStatus,
      progressPosition,
      ...(shouldClearLoading ? { isLoading: false } : {}),
    });
  },

  setLoading: (loading) => set({ isLoading: loading }),
  setPlaybackError: (message, stage = "watchdog_timeout", rawUrl) => {
    if (message) {
      const { currentEpisodeIndex, episodes, resolvedEpisodeUrl, playbackAttemptId } = get();
      const detail = useDetailStore.getState().detail;
      const targetUrl = rawUrl ?? resolvedEpisodeUrl ?? episodes[currentEpisodeIndex]?.url;
      if (
        stage === "watchdog_timeout" &&
        detail &&
        _lastRecordedFailureAttemptId !== playbackAttemptId
      ) {
        _lastRecordedFailureAttemptId = playbackAttemptId;
        recordSourceFailure(detail.source, detail.source_name, "network");
      }
      const elapsedMs = getAttemptElapsedMs();
      const errorType = stage === "detail" ? "detail" : "timeout";
      LastPlaybackErrorManager.save({
        stage,
        message,
        source: detail?.source,
        episodeIndex: currentEpisodeIndex >= 0 ? currentEpisodeIndex + 1 : undefined,
        rawUrl: targetUrl,
        elapsedMs,
        errorType,
      });
      AppErrorLogManager.record({
        type: "playback",
        page: "play",
        stage,
        source: detail?.source,
        elapsedMs,
        errorType,
        message,
        rawUrl: targetUrl,
      }).catch((logError) => {
        logger.warn("Failed to record playback error log:", logError);
      });
    }
    set({
      playbackError: message,
      ...(message ? { isLoading: false, isResolvingAdFilter: false } : {}),
    });
  },
  watchdogFallbackToOriginal: (reason = "timeout") => {
    const { currentEpisodeIndex, episodes, status, initialPosition } = get();
    const rawEpisodeUrl = episodes[currentEpisodeIndex]?.url?.trim() || "";
    const detail = useDetailStore.getState().detail;
    adFilterService.setActivePlaybackUrl?.(null);

    if (!rawEpisodeUrl) {
      const message = "找不到有效的播放網址，請換源、重試或返回上一頁";
      LastPlaybackErrorManager.save({
        stage: reason === "resolve_timeout" ? "resolve" : "watchdog_timeout",
        message,
        source: detail?.source,
        episodeIndex: currentEpisodeIndex >= 0 ? currentEpisodeIndex + 1 : undefined,
      });
      set({
        isLoading: false,
        isResolvingAdFilter: false,
        playbackError: message,
      });
      return false;
    }

    // Preserve playback position on fallback so returning to the original URL does not jump back to 0
    const currentPosMs =
      status?.isLoaded &&
      typeof status.positionMillis === "number" &&
      Number.isFinite(status.positionMillis)
        ? status.positionMillis
        : 0;
    const preservedPosition =
      currentPosMs > 0
        ? Math.floor(currentPosMs)
        : initialPosition > 0
        ? initialPosition
        : 0;

    logger.warn(`[ADFILTER_FALLBACK] reason=${reason}, switching back to original URL (pos=${preservedPosition}ms)`);
    const fallbackElapsedMs = getAttemptElapsedMs();
    const fallbackMessage =
      reason === "resolve_timeout"
        ? "廣告過濾解析逾時，已改回原始網址播放"
        : reason === "error"
        ? "本機過濾清單播放錯誤，已改回原始網址播放"
        : "本機過濾清單載入逾時，已改回原始網址播放";
    LastPlaybackErrorManager.save({
      stage: "fallback",
      message: fallbackMessage,
      source: detail?.source,
      episodeIndex: currentEpisodeIndex >= 0 ? currentEpisodeIndex + 1 : undefined,
      rawUrl: rawEpisodeUrl,
      elapsedMs: fallbackElapsedMs,
      errorType: reason,
    });
    AppErrorLogManager.record({
      type: "playback",
      page: "play",
      stage: "fallback",
      source: detail?.source,
      elapsedMs: fallbackElapsedMs,
      errorType: reason,
      message: fallbackMessage,
      rawUrl: rawEpisodeUrl,
    }).catch((logError) => {
      logger.warn("Failed to record fallback error log:", logError);
    });
    Toast.show({
      type: "info",
      text1: "廣告過濾播放異常",
      text2: "已自動改回原始網址播放",
    });

    set((state) => ({
      _loadGeneration: state._loadGeneration + 1,
      _adFilterRequestId: state._adFilterRequestId + 1,
      resolvedEpisodeUrl: rawEpisodeUrl,
      initialPosition: preservedPosition,
      isResolvingAdFilter: false,
      adFilterStatus: null,
      isLoading: true,
      playbackError: null,
      status: null,
      isUserPaused: false,
      fallbackUsedForCurrentEpisode: true,
      playbackAttemptId: state.playbackAttemptId + 1,
    }));
    _attemptStartedAt = Date.now();
    return true;
  },
  setShowControls: (show) => set({ showControls: show }),
  setShowEpisodeModal: (show) => set({ showEpisodeModal: show }),
  setShowSourceModal: (show) => set({ showSourceModal: show }),
  setShowSpeedModal: (show) => set({ showSpeedModal: show }),
  setShowNextEpisodeOverlay: (show) => set({ showNextEpisodeOverlay: show }),

  setPlaybackRate: async (rate) => {
    const { videoRef } = get();
    const detail = useDetailStore.getState().detail;
    
    try {
      await videoRef?.current?.setRateAsync(rate, true);
      set({ playbackRate: rate });
      
      // Save the playback rate preference
      if (detail) {
        await PlayerSettingsManager.save(detail.source, detail.id.toString(), { playbackRate: rate });
      }
    } catch (error) {
      logger.debug("Failed to set playback rate:", error);
    }
  },

  reset: () => {
    const { _seekTimeout, _seekSaveTimeout } = get();
    if (_seekTimeout) {
      clearTimeout(_seekTimeout);
    }
    if (_seekSaveTimeout) {
      clearTimeout(_seekSaveTimeout);
    }
    adFilterService.setActivePlaybackUrl?.(null);
    _attemptStartedAt = null;
    _lastRecordedSuccessAttemptId = null;
    _lastRecordedFailureAttemptId = null;
    resetSustainedPlaybackTracking(null);
    set((state) => ({
      episodes: [],
      resolvedEpisodeUrl: null,
      isResolvingAdFilter: false,
      adFilterStatus: null,
      _isSwitchingEpisode: false,
      _handlingErrorKey: null,
      _adFilterRequestId: state._adFilterRequestId + 1,
      _loadGeneration: state._loadGeneration + 1,
      playbackError: null,
      playbackAttemptId: state.playbackAttemptId + 1,
      autoSourceSwitchCount: 0,
      fallbackUsedForCurrentEpisode: false,
      currentEpisodeIndex: 0,
      status: null,
      isLoading: true,
      showControls: false,
      showEpisodeModal: false,
      showSourceModal: false,
      showSpeedModal: false,
      showNextEpisodeOverlay: false,
      isSeeking: false,
      isScrubbing: false,
      isUserPaused: false,
      seekPosition: 0,
      seekSeq: 0,
      lastSeekTargetMs: 0,
      progressPosition: 0,
      estimatedDurationMillis: 0,
      initialPosition: 0,
      playbackRate: 1.0,
      introEndTime: undefined,
      outroStartTime: undefined,
      _seekTimeout: undefined,
      _seekSaveTimeout: undefined,
    }));
  },

  handleVideoError: async (
    errorType: PlaybackErrorType,
    failedUrl: string,
    rawMessage?: string,
    options?: HandleVideoErrorOptions
  ) => {
    const perfStart = performance.now();
    const initialState = get();

    // Generation / attempt / URL guard: ignore stale Video.onError callbacks from old attempts
    if (options?.attemptId !== undefined && options.attemptId !== initialState.playbackAttemptId) {
      logger.info(
        `[VIDEO_ERROR] Ignoring stale error callback attempt=${options.attemptId} current=${initialState.playbackAttemptId}`
      );
      return;
    }
    if (options?.expectedUrl && !options?.isManualSwitch) {
      const activeUrl = selectPlayableEpisodeUrl(initialState);
      if (activeUrl && !isPlaybackStatusUriMatch(options.expectedUrl, activeUrl)) {
        logger.info(`[VIDEO_ERROR] Ignoring stale error callback for mismatched URL`);
        return;
      }
    }

    const { currentEpisodeIndex, episodes, status, initialPosition } = initialState;
    const startGen = initialState._loadGeneration;
    const startAttemptId = initialState.playbackAttemptId;
    let activeGen = startGen;
    const errorGuardKey = `${startAttemptId}|${currentEpisodeIndex}|${failedUrl}`;

    // In-flight guard: ignore duplicate onError bursts for the same attempt + episode + URL
    if (get()._handlingErrorKey === errorGuardKey) {
      logger.info(`[VIDEO_ERROR] Ignoring duplicate in-flight error for ${errorGuardKey}`);
      return;
    }

    set({ _handlingErrorKey: errorGuardKey });
    try {
      logger.error(`[VIDEO_ERROR] Handling ${errorType} error for URL: ${failedUrl}`);

      const adFilterEnabled = useSettingsStore.getState().adFilterEnabled;

      // If playback failed on a locally rewritten ad-filter playlist, retry the original URL first (once)
      const rawEpisodeUrl = episodes[currentEpisodeIndex]?.url;
      if (
        !options?.isManualSwitch &&
        adFilterEnabled &&
        adFilterService.isLocalFilteredUrl(failedUrl) &&
        rawEpisodeUrl &&
        !get().fallbackUsedForCurrentEpisode
      ) {
        get().watchdogFallbackToOriginal("error");
        return;
      }

      // Record sanitized playback error & source health failure ONLY for genuine playback errors
      // (manual / error-page source switches skip health failure to avoid polluting/duplicating stats)
      const sanitizedDetail = sanitizePlaybackErrorDetail(
        rawMessage,
        PLAYBACK_ERROR_DETAIL_MAX_LENGTH
      );
      if (!options?.skipHealthFailure) {
        const failingDetail = useDetailStore.getState().detail;
        if (
          failingDetail &&
          !options?.isManualSwitch &&
          _lastRecordedFailureAttemptId !== startAttemptId
        ) {
          _lastRecordedFailureAttemptId = startAttemptId;
          recordSourceFailure(failingDetail.source, failingDetail.source_name, errorType);
        }

        const diagnosticMessage = formatPlaybackDiagnosticMessage(errorType, rawMessage);
        const errorElapsedMs = getAttemptElapsedMs();
        const diagStage = rawMessage === "watchdog_timeout" ? "watchdog_timeout" : "video_error";
        const diagErrorType = rawMessage === "watchdog_timeout" ? "timeout" : errorType;
        LastPlaybackErrorManager.save({
          stage: diagStage,
          message: diagnosticMessage,
          ...(sanitizedDetail ? { detail: sanitizedDetail } : {}),
          source: failingDetail?.source,
          episodeIndex: currentEpisodeIndex >= 0 ? currentEpisodeIndex + 1 : undefined,
          rawUrl: failedUrl,
          elapsedMs: errorElapsedMs,
          errorType: diagErrorType,
        });
        AppErrorLogManager.record({
          type: "playback",
          page: "play",
          stage: diagStage,
          source: failingDetail?.source,
          elapsedMs: errorElapsedMs,
          errorType: diagErrorType,
          message: diagnosticMessage,
          rawUrl: failedUrl,
        }).catch((logError) => {
          logger.warn("Failed to record video error log:", logError);
        });
      }

      // Preserve playback position (>5s) for same-episode source switching
      const currentPosMs =
        status?.isLoaded &&
        typeof status.positionMillis === "number" &&
        Number.isFinite(status.positionMillis)
          ? status.positionMillis
          : 0;
      const preservedPosition =
        currentPosMs > 5000
          ? Math.floor(currentPosMs)
          : initialPosition > 5000
          ? initialPosition
          : 0;

      const detailStoreState = useDetailStore.getState();
      const canOpenSourceModal = detailStoreState.searchResults.length > 0;

      // Cap automatic/error-triggered source switching to prevent infinite loops.
      // Intentionally NOT reset on playback start so flaky sources cannot loop infinitely;
      // failedSources guarantees each source is tried at most once.
      if (get().autoSourceSwitchCount >= MAX_AUTO_SOURCE_SWITCHES) {
        logger.error(`[VIDEO_ERROR] Reached max source switch limit (${MAX_AUTO_SOURCE_SWITCHES})`);
        Toast.show({
          type: "error",
          text1: "播放失敗",
          text2: ALL_SOURCES_FAILED_MESSAGE,
        });
        set({
          isLoading: false,
          isResolvingAdFilter: false,
          playbackError: ALL_SOURCES_FAILED_MESSAGE,
          ...(canOpenSourceModal ? { showSourceModal: true } : {}),
        });
        return;
      }

      const { detail } = detailStoreState;

      if (!detail) {
        logger.error(`[VIDEO_ERROR] Cannot fallback - no detail available`);
        set({
          isLoading: false,
          isResolvingAdFilter: false,
          playbackError: "找不到影片詳情，請返回上一頁重試",
        });
        return;
      }

      // 标记当前source为失败
      const currentSource = detail.source;
      const errorReason = sanitizedDetail
        ? `${errorType} error: ${sanitizedDetail}`
        : `${errorType} error`;
      useDetailStore.getState().markSourceAsFailed(currentSource, errorReason);

      // 获取下一个可用的source
      const fallbackSource = useDetailStore
        .getState()
        .getNextAvailableSource(currentSource, currentEpisodeIndex);

      if (!fallbackSource) {
        logger.error(
          `[VIDEO_ERROR] No fallback sources available for episode ${currentEpisodeIndex + 1}`
        );
        Toast.show({
          type: "error",
          text1: "播放失敗",
          text2: ALL_SOURCES_FAILED_MESSAGE,
        });
        set({
          isLoading: false,
          isResolvingAdFilter: false,
          playbackError: ALL_SOURCES_FAILED_MESSAGE,
          ...(canOpenSourceModal ? { showSourceModal: true } : {}),
        });
        return;
      }

      logger.info(
        `[VIDEO_ERROR] Switching to fallback source: ${fallbackSource.source} (${fallbackSource.source_name})`
      );

      // 更新DetailStore的当前detail为fallback source（自動換源不算使用者手動選取）
      await useDetailStore.getState().setDetail(fallbackSource, { userSelected: false });

      // Generation guard after await: abort if reset(), loadVideo(), or playEpisode() superseded us
      if (get()._loadGeneration !== startGen || get().playbackAttemptId !== startAttemptId) {
        logger.info(`[VIDEO_ERROR] Stale source switch aborted after setDetail (gen=${startGen})`);
        return;
      }

      // 重新加载当前集数的episodes
      const newEpisodes = fallbackSource.episodes || [];
      if (newEpisodes.length > currentEpisodeIndex) {
        const { _seekTimeout, _seekSaveTimeout } = get();
        if (_seekTimeout) clearTimeout(_seekTimeout);
        if (_seekSaveTimeout) clearTimeout(_seekSaveTimeout);
        adFilterService.setActivePlaybackUrl?.(null);

        const mappedEpisodes = newEpisodes.map((ep, index) => ({
          url: ep,
          title: `第 ${index + 1} 集`,
        }));

        const nextGen = get()._loadGeneration + 1;
        activeGen = nextGen;
        // Synchronously clear resolvedEpisodeUrl so old source URL can never linger into Video render
        set((state) => ({
          _loadGeneration: nextGen,
          _adFilterRequestId: state._adFilterRequestId + 1,
          episodes: mappedEpisodes,
          resolvedEpisodeUrl: null,
          isResolvingAdFilter: false,
          initialPosition: preservedPosition,
          isLoading: false, // 让Video组件重新渲染
          isSeeking: false,
          isScrubbing: false,
          isUserPaused: false,
          estimatedDurationMillis: 0,
          _seekTimeout: undefined,
          _seekSaveTimeout: undefined,
          playbackError: null,
          status: null,
          adFilterStatus: null,
          fallbackUsedForCurrentEpisode: false,
          autoSourceSwitchCount: state.autoSourceSwitchCount + 1,
          playbackAttemptId: state.playbackAttemptId + 1,
        }));
        await get()._resolveEpisodeUrl(currentEpisodeIndex, mappedEpisodes);

        if (get()._loadGeneration !== nextGen) {
          return;
        }

        const perfEnd = performance.now();
        logger.info(
          `[VIDEO_ERROR] Successfully switched to fallback source in ${(perfEnd - perfStart).toFixed(2)}ms`
        );
        logger.info(
          `[VIDEO_ERROR] New episode URL: ${newEpisodes[currentEpisodeIndex].substring(0, 100)}...`
        );

        Toast.show({
          type: "success",
          text1: "已切換播放源",
          text2: `正在使用 ${fallbackSource.source_name}`,
        });
      } else {
        logger.error(
          `[VIDEO_ERROR] Fallback source doesn't have episode ${currentEpisodeIndex + 1}`
        );
        set({
          isLoading: false,
          isResolvingAdFilter: false,
          playbackError: "備用播放源缺少目前集數，請返回上一頁",
        });
      }
    } catch (error) {
      if (get()._loadGeneration !== activeGen) {
        logger.info(`[VIDEO_ERROR] Stale handleVideoError catch ignored`);
        return;
      }
      logger.error(`[VIDEO_ERROR] Failed to switch to fallback source:`, error);
      set({
        isLoading: false,
        isResolvingAdFilter: false,
        playbackError: "切換播放源失敗，請重試或返回上一頁",
      });
    } finally {
      if (get()._handlingErrorKey === errorGuardKey) {
        set({ _handlingErrorKey: null });
      }
    }
  },
}));

export default usePlayerStore;

/**
 * Stable selector returning the original episode object reference from state.episodes
 * (avoids Zustand v5 useSyncExternalStore infinite re-render loops caused by allocating
 * a new object on every snapshot read).
 */
export const selectCurrentEpisode = (state: PlayerState): Episode | undefined => {
  if (
    state.episodes &&
    Array.isArray(state.episodes) &&
    state.episodes.length > 0 &&
    state.currentEpisodeIndex >= 0 &&
    state.currentEpisodeIndex < state.episodes.length
  ) {
    const episode = state.episodes[state.currentEpisodeIndex];
    if (!episode || !episode.url || episode.url.trim() === "") {
      return undefined;
    }
    if (state.isResolvingAdFilter) {
      return undefined;
    }
    return episode;
  }
  return undefined;
};

/**
 * Primitive selector returning the effective playable URI string (always Object.is stable).
 */
export const selectPlayableEpisodeUrl = (state: PlayerState): string | undefined => {
  if (state.isResolvingAdFilter) {
    return undefined;
  }
  const episode = selectCurrentEpisode(state);
  if (!episode) {
    return undefined;
  }
  const resolved = state.resolvedEpisodeUrl?.trim();
  const raw = episode.url?.trim();
  return resolved || raw || undefined;
};
