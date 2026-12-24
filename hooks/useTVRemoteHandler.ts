import { useEffect, useRef, useCallback } from "react";
import { useTVEventHandler, HWEvent } from "react-native";
import usePlayerStore from "@/stores/playerStore";

const SEEK_STEP = 20 * 1000; // 快进/快退的时间步长（毫秒）
const LONG_SEEK_INTERVAL = 350; // 长按连续快进/快退间隔（毫秒），避免跳太快

// 定时器延迟时间（毫秒）
const CONTROLS_TIMEOUT = 5000;

/**
 * 管理播放器控件的显示/隐藏、遥控器事件和自动隐藏定时器。
 * @returns onScreenPress - 一个函数，用于处理屏幕点击事件，以显示控件并重置定时器。
 */
export const useTVRemoteHandler = () => {
  const {
    showControls,
    setShowControls,
    showEpisodeModal,
    showSourceModal,
    showSpeedModal,
    isLoading,
    isResolvingAdFilter,
    playbackError,
    status,
    togglePlayPause,
    seek,
  } = usePlayerStore();
  const anyModalOpen = showEpisodeModal || showSourceModal || showSpeedModal;
  const isBlockedForControls = isLoading || isResolvingAdFilter || Boolean(playbackError);
  const isPaused = Boolean(status?.isLoaded && !status.isPlaying);

  const controlsTimer = useRef<NodeJS.Timeout | null>(null);
  const fastForwardIntervalRef = useRef<NodeJS.Timeout | null>(null);

  const clearLongSeek = useCallback(() => {
    if (fastForwardIntervalRef.current) {
      clearInterval(fastForwardIntervalRef.current);
      fastForwardIntervalRef.current = null;
    }
  }, []);

  const clearControlsTimer = useCallback(() => {
    if (controlsTimer.current) {
      clearTimeout(controlsTimer.current);
      controlsTimer.current = null;
    }
  }, []);

  // 重置或启动隐藏控件的定时器（暂停时保持控制列可见）
  const resetTimer = useCallback(() => {
    clearControlsTimer();
    const currentStatus = usePlayerStore.getState().status;
    if (currentStatus?.isLoaded && !currentStatus.isPlaying) {
      return;
    }
    controlsTimer.current = setTimeout(() => {
      setShowControls(false);
    }, CONTROLS_TIMEOUT);
  }, [clearControlsTimer, setShowControls]);

  // 当控件显示、暂停状态变化或打开弹窗时，管理定时器并停止长按连续快进
  useEffect(() => {
    if (showControls || anyModalOpen) {
      clearLongSeek();
    }

    if (showControls && !anyModalOpen && !isPaused) {
      resetTimer();
    } else {
      clearControlsTimer();
    }

    return () => {
      clearControlsTimer();
    };
  }, [showControls, anyModalOpen, isPaused, resetTimer, clearControlsTimer, clearLongSeek]);

  // 组件卸载时清除快进定时器
  useEffect(() => {
    return () => {
      clearLongSeek();
    };
  }, [clearLongSeek]);

  // 处理遥控器事件
  const handleTVEvent = useCallback(
    (event: HWEvent) => {
      // 任何选择弹窗打开、加载/解析中或错误态时，不拦截方向键，避免弹出不可见控制列或冲突
      if (anyModalOpen || isBlockedForControls) {
        clearLongSeek();
        return;
      }

      if (event.eventType === "longRight" || event.eventType === "longLeft") {
        if (event.eventKeyAction === 1) {
          clearLongSeek();
          return;
        }
      }

      // v20: dedicated fast-forward / rewind remote keys seek even while
      // the control bar is visible (left/right remain focus navigation).
      if (event.eventType === "fastForward" || event.eventType === "rewind") {
        seek(event.eventType === "fastForward" ? SEEK_STEP : -SEEK_STEP);
        setShowControls(true);
        resetTimer();
        return;
      }

      if (event.eventType === "playPause") {
        clearLongSeek();
        togglePlayPause();
        setShowControls(true);
        resetTimer();
        return;
      }

      resetTimer();

      if (showControls) {
        // 如果控制条已显示，则不处理后台的快进/快退等操作
        // 避免与控制条上的按钮焦点冲突
        return;
      }

      switch (event.eventType) {
        case "select":
          // TVBox / YouTube TV convention: OK reveals the control bar without unexpectedly pausing.
          // Pressing OK again while controls are visible activates the focused play/pause button.
          setShowControls(true);
          break;
        case "left":
          seek(-SEEK_STEP); // 快退20秒
          break;
        case "longLeft":
          if (!fastForwardIntervalRef.current && event.eventKeyAction === 0) {
            fastForwardIntervalRef.current = setInterval(() => {
              seek(-SEEK_STEP);
            }, LONG_SEEK_INTERVAL);
          }
          break;
        case "right":
          seek(SEEK_STEP); // 快进20秒
          break;
        case "longRight":
          // 长按开始: 启动连续快进
          if (!fastForwardIntervalRef.current && event.eventKeyAction === 0) {
            fastForwardIntervalRef.current = setInterval(() => {
              seek(SEEK_STEP);
            }, LONG_SEEK_INTERVAL);
          }
          break;
        case "up":
        case "down":
          setShowControls(true);
          break;
      }
    },
    [showControls, anyModalOpen, isBlockedForControls, setShowControls, resetTimer, togglePlayPause, seek, clearLongSeek]
  );

  useTVEventHandler(handleTVEvent);

  // 处理屏幕点击事件
  const onScreenPress = () => {
    // 切换控件的显示状态
    const newShowControls = !showControls;
    setShowControls(newShowControls);

    // 如果控件变为显示状态，则重置定时器
    if (newShowControls) {
      resetTimer();
    }
  };

  return { onScreenPress };
};
