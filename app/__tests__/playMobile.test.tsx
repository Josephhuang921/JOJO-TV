import React from "react";
import { BackHandler, Modal, Pressable, StyleSheet, Text } from "react-native";
import renderer, { act } from "react-test-renderer";

const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockLoadVideo = jest.fn();
const mockReset = jest.fn();
const mockSavePlayRecord = jest.fn();
const mockSetVideoRef = jest.fn();
const mockSetPlaybackError = jest.fn();
const mockHandlePlaybackStatusUpdate = jest.fn();
const mockTogglePlayPause = jest.fn();
const mockSeek = jest.fn();
const mockSeekTo = jest.fn();
const mockSetIsScrubbing = jest.fn();
const mockEnterImmersive = jest.fn();
const mockExitImmersive = jest.fn();
const mockPlayEpisode = jest.fn();
const mockSetShowControls = jest.fn();
const mockSetShowEpisodeModal = jest.fn();
const mockSetShowSourceModal = jest.fn();
const mockSetShowSpeedModal = jest.fn();
const mockSetIntroEndTime = jest.fn();
const mockSetOutroStartTime = jest.fn();
const mockSetPlaybackRate = jest.fn();
const mockTVOnScreenPress = jest.fn();
const mockBackListeners: (() => boolean)[] = [];

let mockResponsiveState = {
  deviceType: "mobile" as "mobile" | "tablet" | "tv",
  columns: 3,
  cardWidth: 110,
  cardHeight: 165,
  spacing: 8,
  isPortrait: false,
  screenWidth: 844,
  screenHeight: 390,
};

let mockPlayerState: any = {};
let mockDetailState: any = {};
let mockVideoPropsCaptured: any = null;
let mockStatusBarPropsCaptured: any = null;

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({
    source: "srcA",
    id: "101",
    episodeIndex: "0",
    title: "測試影片",
  }),
  useRouter: () => ({
    back: mockBack,
    replace: mockReplace,
    push: jest.fn(),
  }),
}));

jest.mock("expo-keep-awake", () => ({
  useKeepAwake: jest.fn(),
}));

jest.mock("expo-status-bar", () => {
  const ReactMock = require("react");
  return {
    StatusBar: (props: any) => {
      mockStatusBarPropsCaptured = props;
      return ReactMock.createElement("ExpoStatusBar", props);
    },
  };
});

jest.mock("expo-av", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  const Video = ReactMock.forwardRef((props: any, _ref: any) => {
    mockVideoPropsCaptured = props;
    return ReactMock.createElement(RNView, { testID: "mock-expo-video", ...props });
  });
  return {
    Video,
    ResizeMode: { CONTAIN: "contain", COVER: "cover", STRETCH: "stretch" },
  };
});

jest.mock("expo-linear-gradient", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  return {
    LinearGradient: (props: any) => ReactMock.createElement(RNView, props, props.children),
  };
});

jest.mock("lucide-react-native", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  const stub = (props: any) => ReactMock.createElement(RNView, props);
  return {
    Pause: stub,
    Play: stub,
    SkipForward: stub,
    FastForward: stub,
    Rewind: stub,
    RotateCcw: stub,
    List: stub,
    Tv: stub,
    ArrowDownToDot: stub,
    ArrowUpFromDot: stub,
    Gauge: stub,
  };
});

jest.mock("react-native-toast-message", () => ({
  __esModule: true,
  default: { show: jest.fn() },
}));

jest.mock("@/hooks/useResponsiveLayout", () => ({
  useResponsiveLayout: () => mockResponsiveState,
}));

jest.mock("@/hooks/useTVRemoteHandler", () => ({
  useTVRemoteHandler: () => ({ onScreenPress: mockTVOnScreenPress }),
}));

jest.mock("@/hooks/useAnimation", () => ({
  useButtonAnimation: () => ({}),
}));

jest.mock("@/components/SeekingBar", () => ({
  SeekingBar: () => null,
}));

jest.mock("@/components/VideoLoadingAnimation", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  return () => ReactMock.createElement(RNView, { testID: "loading-animation" });
});

jest.mock("@/components/NativePlayerView", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  return {
    NativePlayerView: (props: any) => ReactMock.createElement(RNView, { testID: "native-player-view", ...props }),
  };
});

jest.mock("@/components/AppErrorBoundary", () => {
  const ReactMock = require("react");
  return {
    AppErrorBoundary: ({ children }: any) => ReactMock.createElement(ReactMock.Fragment, null, children),
  };
});

jest.mock("@/services/adFilterService", () => ({
  adFilterService: {
    isLocalFilteredUrl: () => false,
    recordPlaybackFallback: jest.fn(),
  },
}));

jest.mock("@/services/audioVolume", () => ({
  acquireAudioVolumeSession: jest.fn(),
  applyAudioVolumeMode: jest.fn(async () => "off"),
  releaseAudioVolumeSession: jest.fn(async () => undefined),
}));

jest.mock("@/services/immersive", () => ({
  enterImmersive: () => mockEnterImmersive(),
  exitImmersive: () => mockExitImmersive(),
  isImmersiveAvailable: () => true,
}));

jest.mock("@/services/nativePlayer", () => ({
  isNativePlayerAvailable: () => false,
  createNativePlayerVideoHandle: () => ({}),
  mapNativeStatusToAVStatus: (s: any) => s,
  nativePlayer: {
    onStatus: () => ({ remove: jest.fn() }),
    onError: () => ({ remove: jest.fn() }),
    onEnded: () => ({ remove: jest.fn() }),
    onAudioSessionChanged: () => ({ remove: jest.fn() }),
    load: jest.fn(async () => undefined),
    release: jest.fn(async () => undefined),
  },
}));

jest.mock("@/stores/settingsStore", () => ({
  useSettingsStore: Object.assign(
    (selector: (s: any) => any) => selector({ audioVolumeMode: "off", playbackEngine: "legacy" }),
    {
      getState: () => ({
        playbackEngine: "legacy",
        audioVolumeMode: "off",
        adFilterEnabled: false,
        setAudioVolumeEffectStatus: jest.fn(),
      }),
    }
  ),
}));

jest.mock("@/stores/sourceStore", () => ({
  useSources: () => [{ source: "srcA", source_name: "來源A" }],
}));

jest.mock("@/stores/detailStore", () => {
  const hook: any = (selector: (s: any) => any) => selector(mockDetailState);
  hook.getState = () => mockDetailState;
  return {
    __esModule: true,
    default: hook,
    getSourceFailureStatus: () => null,
  };
});

jest.mock("@/stores/playerStore", () => {
  const ReactLib = require("react");
  const listeners = new Set<() => void>();
  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  };
  const useMockPlayerStore: any = (selector?: (s: any) => any) => {
    const [, forceUpdate] = ReactLib.useState(0);
    ReactLib.useEffect(() => subscribe(() => forceUpdate((n: number) => n + 1)), []);
    return selector ? selector(mockPlayerState) : mockPlayerState;
  };
  useMockPlayerStore.getState = () => mockPlayerState;
  useMockPlayerStore.setState = (partial: any) => {
    const next = typeof partial === "function" ? partial(mockPlayerState) : partial;
    mockPlayerState = { ...mockPlayerState, ...next };
    listeners.forEach((cb) => cb());
  };
  useMockPlayerStore.__notify = () => listeners.forEach((cb) => cb());
  return {
    __esModule: true,
    default: useMockPlayerStore,
    selectPlayableEpisodeUrl: (s: any) =>
      s.isResolvingAdFilter ? undefined : s.resolvedEpisodeUrl || s.episodes[s.currentEpisodeIndex]?.url,
  };
});

import PlayScreen, { MOBILE_CONTROLS_TIMEOUT_MS } from "../play";
import { PlayerControls } from "@/components/PlayerControls";
import { EpisodeSelectionModal } from "@/components/EpisodeSelectionModal";
import { useVideoHandlers } from "@/hooks/useVideoHandlers";
import usePlayerStore from "@/stores/playerStore";

const collectText = (node: renderer.ReactTestInstance): string =>
  node
    .findAllByType(Text)
    .map((n) => {
      const c = n.props.children;
      return Array.isArray(c) ? c.join("") : String(c ?? "");
    })
    .join(" ");

const findMediaButtonByLabel = (root: renderer.ReactTestInstance, label: string) =>
  root.findAll((node) => node.props?.label === label && typeof node.props?.onPress === "function")[0];

const createBasePlayerState = (overrides: Record<string, any> = {}) => ({
  episodes: [
    { url: "https://example.com/ep1.m3u8", title: "第 1 集" },
    { url: "https://example.com/ep2.m3u8", title: "第 2 集" },
  ],
  currentEpisodeIndex: 0,
  isLoading: false,
  isResolvingAdFilter: false,
  resolvedEpisodeUrl: "https://example.com/ep1.m3u8",
  playbackError: null,
  playbackAttemptId: 1,
  status: {
    isLoaded: true,
    isPlaying: true,
    positionMillis: 5000,
    durationMillis: 120000,
    shouldPlay: true,
    isBuffering: false,
  },
  isSeeking: false,
  isScrubbing: false,
  seekPosition: 0,
  seekSeq: 0,
  lastSeekTargetMs: 0,
  progressPosition: 0.1,
  estimatedDurationMillis: 0,
  showControls: false,
  showEpisodeModal: false,
  showSourceModal: false,
  showSpeedModal: false,
  initialPosition: 0,
  introEndTime: 0,
  outroStartTime: 0,
  playbackRate: 1.0,
  adFilterStatus: null,
  setVideoRef: mockSetVideoRef,
  handlePlaybackStatusUpdate: mockHandlePlaybackStatusUpdate,
  setShowControls: mockSetShowControls,
  setShowEpisodeModal: mockSetShowEpisodeModal,
  setShowSourceModal: mockSetShowSourceModal,
  setShowSpeedModal: mockSetShowSpeedModal,
  reset: mockReset,
  loadVideo: mockLoadVideo,
  togglePlayPause: mockTogglePlayPause,
  seek: mockSeek,
  seekTo: mockSeekTo,
  setIsScrubbing: mockSetIsScrubbing,
  playEpisode: mockPlayEpisode,
  setIntroEndTime: mockSetIntroEndTime,
  setOutroStartTime: mockSetOutroStartTime,
  setPlaybackRate: mockSetPlaybackRate,
  setPlaybackError: mockSetPlaybackError,
  _savePlayRecord: mockSavePlayRecord,
  ...overrides,
});

const createBaseDetailState = () => ({
  detail: {
    source: "srcA",
    source_name: "來源A",
    id: "101",
    title: "測試影片",
    episodes: ["https://example.com/ep1.m3u8", "https://example.com/ep2.m3u8"],
  },
  searchResults: [
    {
      source: "srcA",
      source_name: "來源A",
      id: "101",
      title: "測試影片",
      episodes: ["https://example.com/ep1.m3u8", "https://example.com/ep2.m3u8"],
    },
  ],
  loading: false,
  error: null,
  failedSources: new Set<string>(),
  failedSourceDetails: {},
  setDetail: jest.fn(),
});

describe("v36 mobile/tablet PlayScreen controls, modals, timers & back handling", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockBackListeners.length = 0;
    mockVideoPropsCaptured = null;
    mockStatusBarPropsCaptured = null;
    mockResponsiveState = {
      deviceType: "mobile",
      columns: 3,
      cardWidth: 110,
      cardHeight: 165,
      spacing: 8,
      isPortrait: false,
      screenWidth: 844,
      screenHeight: 390,
    };
    mockDetailState = createBaseDetailState();
    mockPlayerState = createBasePlayerState();
    mockSetShowControls.mockImplementation((val: boolean) => {
      (usePlayerStore as any).setState({ showControls: val });
    });
    mockSetShowEpisodeModal.mockImplementation((val: boolean) => {
      (usePlayerStore as any).setState({ showEpisodeModal: val });
    });
    mockSetShowSourceModal.mockImplementation((val: boolean) => {
      (usePlayerStore as any).setState({ showSourceModal: val });
    });
    mockSetShowSpeedModal.mockImplementation((val: boolean) => {
      (usePlayerStore as any).setState({ showSpeedModal: val });
    });
    mockSetIsScrubbing.mockImplementation((val: boolean) => {
      (usePlayerStore as any).setState({ isScrubbing: val });
    });
    jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
      mockBackListeners.push(handler as () => boolean);
      return {
        remove: () => {
          const idx = mockBackListeners.indexOf(handler as () => boolean);
          if (idx >= 0) mockBackListeners.splice(idx, 1);
        },
      };
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("useVideoHandlers sets useNativeControls=false for mobile, tablet, and tv", () => {
    for (const dt of ["mobile", "tablet", "tv"]) {
      let capturedProps: any = null;
      const Harness = () => {
        const ref = React.useRef<any>(null);
        const { videoProps } = useVideoHandlers({
          videoRef: ref,
          playableUrl: "https://example.com/ep1.m3u8",
          playbackAttemptId: 1,
          initialPosition: 0,
          playbackRate: 1,
          handlePlaybackStatusUpdate: jest.fn(),
          deviceType: dt,
        });
        capturedProps = videoProps;
        return null;
      };
      let tree!: renderer.ReactTestRenderer;
      act(() => {
        tree = renderer.create(<Harness />);
      });
      expect(capturedProps.useNativeControls).toBe(false);
      act(() => {
        tree.unmount();
      });
    }
  });

  it("renders custom PlayerControls on mobile with 選集 and 換源 buttons, disables native controls, and hides StatusBar", () => {
    mockPlayerState = createBasePlayerState({ showControls: true });

    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<PlayScreen />);
    });

    expect(mockVideoPropsCaptured?.useNativeControls).toBe(false);
    expect(mockStatusBarPropsCaptured?.hidden).toBe(true);

    const controls = tree.root.findAllByType(PlayerControls);
    expect(controls).toHaveLength(1);

    const text = collectText(controls[0]);
    for (const label of [
      "片頭",
      "-30秒",
      "-10秒",
      "暫停",
      "+30秒",
      "下集",
      "片尾",
      "選集",
      "倍速",
      "換源",
    ]) {
      expect(text).toContain(label);
    }
    expect(text).not.toContain("+10秒");

    // Mobile landscape button row stays on a single non-wrapping line
    const row = tree.root.findByProps({ testID: "player-controls-button-row" });
    const flatRowStyle = StyleSheet.flatten(row.props.style);
    expect(flatRowStyle.flexWrap).toBe("nowrap");

    // Touch area is a sibling of PlayerControls (not wrapping it)
    const touchArea = tree.root.findByProps({ testID: "non-tv-video-touch-area" });
    expect(touchArea.findAllByType(PlayerControls)).toHaveLength(0);

    // Pressing 選集 opens EpisodeSelectionModal without toggling showControls off
    const epBtn = findMediaButtonByLabel(controls[0], "選集");
    expect(epBtn).toBeDefined();
    act(() => {
      epBtn!.props.onPress();
    });
    expect(mockSetShowEpisodeModal).toHaveBeenCalledWith(true);
    expect(mockSetShowControls).not.toHaveBeenCalledWith(false);
    expect(mockPlayerState.showEpisodeModal).toBe(true);

    act(() => {
      tree.unmount();
    });
  });

  it("toggles controls on screen tap without interfering with controls buttons", () => {
    mockPlayerState = createBasePlayerState({ showControls: false });

    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<PlayScreen />);
    });

    expect(tree.root.findAllByType(PlayerControls)).toHaveLength(0);

    const touchArea = tree.root.findByProps({ testID: "non-tv-video-touch-area" });
    act(() => {
      touchArea.props.onPress();
    });
    expect(mockSetShowControls).toHaveBeenCalledWith(true);
    expect(tree.root.findAllByType(PlayerControls)).toHaveLength(1);

    // Tapping blank video area hides controls
    act(() => {
      tree.root.findByProps({ testID: "non-tv-video-touch-area" }).props.onPress();
    });
    expect(mockSetShowControls).toHaveBeenCalledWith(false);
    expect(tree.root.findAllByType(PlayerControls)).toHaveLength(0);

    act(() => {
      tree.unmount();
    });
  });

  it("auto-hides mobile controls after 4s while playing, pauses while paused or modal open, and restarts after modal closes", () => {
    mockPlayerState = createBasePlayerState({ showControls: true });

    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<PlayScreen />);
    });

    // Still visible just before timeout
    act(() => {
      jest.advanceTimersByTime(MOBILE_CONTROLS_TIMEOUT_MS - 1);
    });
    expect(mockSetShowControls).not.toHaveBeenCalled();

    // Hides at exactly 4s
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(mockSetShowControls).toHaveBeenCalledWith(false);

    // Reset and re-show while paused -> must NOT hide
    mockSetShowControls.mockClear();
    act(() => {
      (usePlayerStore as any).setState({
        showControls: true,
        status: { ...mockPlayerState.status, isPlaying: false },
      });
    });
    act(() => {
      jest.advanceTimersByTime(10000);
    });
    expect(mockSetShowControls).not.toHaveBeenCalled();

    // Resume playing with modal open -> must NOT hide
    act(() => {
      (usePlayerStore as any).setState({
        status: { ...mockPlayerState.status, isPlaying: true },
        showEpisodeModal: true,
      });
    });
    act(() => {
      jest.advanceTimersByTime(10000);
    });
    expect(mockSetShowControls).not.toHaveBeenCalled();

    // Closing modal restarts fresh 4s countdown
    act(() => {
      (usePlayerStore as any).setState({ showEpisodeModal: false });
    });
    act(() => {
      jest.advanceTimersByTime(MOBILE_CONTROLS_TIMEOUT_MS - 1);
    });
    expect(mockSetShowControls).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(mockSetShowControls).toHaveBeenCalledWith(false);

    act(() => {
      tree.unmount();
    });
  });

  it("Back closes open modal first, then hides controls, then navigates back on mobile", () => {
    mockPlayerState = createBasePlayerState({
      showControls: true,
      showEpisodeModal: true,
    });

    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<PlayScreen />);
    });

    const invokeLatestBack = () => {
      const handler = mockBackListeners[mockBackListeners.length - 1];
      expect(handler).toBeDefined();
      return handler();
    };

    // 1. Episode modal open -> closes episode modal only
    act(() => {
      expect(invokeLatestBack()).toBe(true);
    });
    expect(mockSetShowEpisodeModal).toHaveBeenCalledWith(false);
    expect(mockSetShowControls).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();

    // 2. Controls visible -> hides controls only
    act(() => {
      expect(invokeLatestBack()).toBe(true);
    });
    expect(mockSetShowControls).toHaveBeenCalledWith(false);
    expect(mockBack).not.toHaveBeenCalled();

    // 3. Controls hidden -> navigates back
    act(() => {
      expect(invokeLatestBack()).toBe(true);
    });
    expect(mockBack).toHaveBeenCalledTimes(1);

    act(() => {
      tree.unmount();
    });
  });

  it("EpisodeSelectionModal supports >30 grouping, selects episode via playEpisode and closes, and fits mobile viewport", () => {
    const episodes = Array.from({ length: 35 }, (_, idx) => ({
      url: `https://example.com/${idx + 1}.m3u8`,
      title: `第 ${idx + 1} 集`,
    }));
    mockResponsiveState = {
      deviceType: "mobile",
      columns: 3,
      cardWidth: 110,
      cardHeight: 165,
      spacing: 8,
      isPortrait: true,
      screenWidth: 390,
      screenHeight: 844,
    };
    mockPlayerState = createBasePlayerState({
      episodes,
      currentEpisodeIndex: 31,
      showEpisodeModal: true,
    });

    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<EpisodeSelectionModal />);
    });

    const dialog = tree.root.findByProps({ testID: "episode-selection-dialog" });
    const dialogStyle = StyleSheet.flatten(dialog.props.style);
    expect(dialogStyle.width).toBeLessThanOrEqual(mockResponsiveState.screenWidth);

    // Automatically opens on group 2 (31-35) because currentEpisodeIndex is 31
    const text = collectText(dialog);
    expect(text).toContain("1-30");
    expect(text).toContain("31-35");
    expect(text).toContain("第 32 集");

    // Modal onRequestClose closes modal (test before tapping episode unmounts it)
    const modal = tree.root.findByType(Modal);
    act(() => {
      modal.props.onRequestClose();
    });
    expect(mockSetShowEpisodeModal).toHaveBeenCalledWith(false);
    mockSetShowEpisodeModal.mockClear();

    // Re-open modal and tap episode 33 -> calls playEpisode(32) and closes modal
    act(() => {
      (usePlayerStore as any).setState({ showEpisodeModal: true });
    });
    const reopenedDialog = tree.root.findByProps({ testID: "episode-selection-dialog" });
    const ep33 = reopenedDialog
      .findAllByType(Pressable)
      .find((p) => collectText(p).trim() === "第 33 集");
    expect(ep33).toBeDefined();
    act(() => {
      ep33!.props.onPress();
    });
    expect(mockPlayEpisode).toHaveBeenCalledWith(32);
    expect(mockSetShowEpisodeModal).toHaveBeenCalledWith(false);

    act(() => {
      tree.unmount();
    });
  });

  it("keeps TV hasTVPreferredFocus behavior unchanged and does not force mobile nowrap", () => {
    mockResponsiveState = {
      deviceType: "tv",
      columns: 6,
      cardWidth: 150,
      cardHeight: 225,
      spacing: 16,
      isPortrait: false,
      screenWidth: 1280,
      screenHeight: 720,
    };
    mockPlayerState = createBasePlayerState({ showControls: true });

    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<PlayScreen />);
    });

    // TV must not hide StatusBar via expo-status-bar
    expect(mockStatusBarPropsCaptured).toBeNull();

    const controls = tree.root.findByType(PlayerControls);
    const playPauseButton = findMediaButtonByLabel(controls, "暫停");
    expect(playPauseButton?.props.hasTVPreferredFocus).toBe(true);

    const row = tree.root.findByProps({ testID: "player-controls-button-row" });
    const flatRowStyle = StyleSheet.flatten(row.props.style);
    expect(flatRowStyle.flexWrap).toBe("wrap");

    act(() => {
      tree.unmount();
    });
  });

  describe("v37 progress scrubbing, -10s button & immersive lifecycle", () => {
    it("places -10秒 right after -30秒, calls seek(-10000), disables with canSeek, and does not add +10秒", () => {
      mockPlayerState = createBasePlayerState({ showControls: true });

      let tree!: renderer.ReactTestRenderer;
      act(() => {
        tree = renderer.create(<PlayScreen />);
      });

      const controls = tree.root.findAllByType(PlayerControls)[0];
      const buttons = controls.findAll(
        (node) => typeof node.props?.label === "string" && typeof node.props?.onPress === "function"
      );
      const labels = buttons.map((b) => b.props.label);
      expect(labels).toEqual([
        "片頭",
        "-30秒",
        "-10秒",
        "暫停",
        "+30秒",
        "下集",
        "片尾",
        "選集",
        "倍速",
        "換源",
      ]);

      const minus10Btn = findMediaButtonByLabel(controls, "-10秒");
      expect(minus10Btn.props.disabled).toBe(false);
      act(() => {
        minus10Btn.props.onPress();
      });
      expect(mockSeek).toHaveBeenCalledWith(-10000);

      // When playback is still loading/cannot seek, -10秒 is disabled alongside -30/+30
      act(() => {
        (usePlayerStore as any).setState({
          status: null,
          isSeeking: false,
          estimatedDurationMillis: 0,
          isLoading: true,
          resolvedEpisodeUrl: null,
        });
      });
      const disabledControls = tree.root.findAllByType(PlayerControls)[0];
      expect(findMediaButtonByLabel(disabledControls, "-10秒").props.disabled).toBe(true);
      expect(findMediaButtonByLabel(disabledControls, "-30秒").props.disabled).toBe(true);
      expect(findMediaButtonByLabel(disabledControls, "+30秒").props.disabled).toBe(true);

      act(() => {
        tree.unmount();
      });
    });

    it("scrubs progress bar on drag, resists status snapback, pauses auto-hide, seeks on release, and ignores terminate", () => {
      mockPlayerState = createBasePlayerState({
        showControls: true,
        progressPosition: 0.1,
        status: {
          isLoaded: true,
          isPlaying: true,
          positionMillis: 12000,
          durationMillis: 120000,
          shouldPlay: true,
          isBuffering: false,
        },
      });

      let tree!: renderer.ReactTestRenderer;
      act(() => {
        tree = renderer.create(<PlayScreen />);
      });

      const container = tree.root.findByProps({ testID: "progress-bar-container" });
      act(() => {
        container.props.onLayout({ nativeEvent: { layout: { width: 300, height: 14, x: 0, y: 0 } } });
      });

      const scrubber = tree.root.findByProps({ testID: "progress-bar-scrubber" });
      expect(typeof scrubber.props.onStartShouldSetResponder).toBe("function");
      expect(scrubber.props.onStartShouldSetResponder()).toBe(true);
      expect(scrubber.props.onResponderTerminationRequest()).toBe(false);

      const makeTouchEvent = (
        locationX: number,
        pageX: number,
        timeStamp: number,
        startPageX = pageX
      ) => ({
        nativeEvent: { locationX, pageX, locationY: 20, pageY: 20, touches: [] },
        touchHistory: {
          numberActiveTouches: 1,
          indexOfSingleActiveTouch: 0,
          mostRecentTimeStamp: timeStamp,
          touchBank: [
            {
              touchActive: true,
              startTimeStamp: 1,
              startPageX,
              startPageY: 20,
              currentTimeStamp: timeStamp,
              currentPageX: pageX,
              currentPageY: 20,
              previousTimeStamp: timeStamp - 16,
              previousPageX: startPageX,
              previousPageY: 20,
            },
          ],
        },
      });

      const makeReleaseEvent = (
        locationX: number,
        pageX: number,
        timeStamp: number,
        startPageX: number
      ) => ({
        nativeEvent: { locationX, pageX, locationY: 20, pageY: 20, touches: [] },
        touchHistory: {
          numberActiveTouches: 0,
          indexOfSingleActiveTouch: 0,
          mostRecentTimeStamp: timeStamp,
          touchBank: [
            {
              touchActive: false,
              startTimeStamp: 1,
              startPageX,
              startPageY: 20,
              currentTimeStamp: timeStamp,
              currentPageX: pageX,
              currentPageY: 20,
              previousTimeStamp: timeStamp - 16,
              previousPageX: pageX,
              previousPageY: 20,
            },
          ],
        },
      });

      // Start drag at 60/300 = 0.2 (24s)
      act(() => {
        scrubber.props.onResponderGrant(makeTouchEvent(60, 60, 10, 60));
      });
      expect(mockSetIsScrubbing).toHaveBeenCalledWith(true);
      expect(mockSeekTo).not.toHaveBeenCalled();
      expect(collectText(tree.root.findByProps({ testID: "progress-time-text" }))).toContain(
        "拖曳至 00:24 / 02:00"
      );

      // Move to 150/300 = 0.5 (60s)
      act(() => {
        scrubber.props.onResponderMove(makeTouchEvent(150, 150, 50, 60));
      });
      expect(mockSeekTo).not.toHaveBeenCalled();
      expect(collectText(tree.root.findByProps({ testID: "progress-time-text" }))).toContain(
        "拖曳至 01:00 / 02:00"
      );

      // Incoming status updates during drag must NOT pull display back
      act(() => {
        (usePlayerStore as any).setState({
          progressPosition: 0.15,
          status: { ...mockPlayerState.status, positionMillis: 18000 },
        });
      });
      expect(collectText(tree.root.findByProps({ testID: "progress-time-text" }))).toContain(
        "拖曳至 01:00 / 02:00"
      );

      // Auto-hide timer must NOT hide controls while scrubbing
      act(() => {
        jest.advanceTimersByTime(10000);
      });
      expect(mockSetShowControls).not.toHaveBeenCalledWith(false);

      // Release calls seekTo(60000) once and clears scrubbing
      act(() => {
        scrubber.props.onResponderRelease(makeReleaseEvent(150, 150, 60, 60));
      });
      expect(mockSeekTo).toHaveBeenCalledTimes(1);
      expect(mockSeekTo).toHaveBeenCalledWith(60000);
      expect(mockSetIsScrubbing).toHaveBeenLastCalledWith(false);

      // Fresh 4s timer after release hides controls
      act(() => {
        jest.advanceTimersByTime(MOBILE_CONTROLS_TIMEOUT_MS - 1);
      });
      expect(mockSetShowControls).not.toHaveBeenCalledWith(false);
      act(() => {
        jest.advanceTimersByTime(1);
      });
      expect(mockSetShowControls).toHaveBeenCalledWith(false);

      // Re-show controls (fresh mount measures layout again) and verify terminate cancels WITHOUT calling seekTo
      mockSeekTo.mockClear();
      mockSetIsScrubbing.mockClear();
      act(() => {
        (usePlayerStore as any).setState({ showControls: true });
      });
      const container2 = tree.root.findByProps({ testID: "progress-bar-container" });
      act(() => {
        container2.props.onLayout({ nativeEvent: { layout: { width: 300, height: 14, x: 0, y: 0 } } });
      });
      const scrubber2 = tree.root.findByProps({ testID: "progress-bar-scrubber" });
      act(() => {
        scrubber2.props.onResponderGrant(makeTouchEvent(180, 180, 100, 180));
      });
      expect(collectText(tree.root.findByProps({ testID: "progress-time-text" }))).toContain(
        "拖曳至 01:12 / 02:00"
      );
      act(() => {
        scrubber2.props.onResponderTerminate(makeReleaseEvent(180, 180, 110, 180));
      });
      expect(mockSeekTo).not.toHaveBeenCalled();
      expect(mockSetIsScrubbing).toHaveBeenLastCalledWith(false);
      expect(collectText(tree.root.findByProps({ testID: "progress-time-text" }))).not.toContain(
        "拖曳至"
      );

      act(() => {
        tree.unmount();
      });
    });

    it("disables scrubbing when duration is unknown (0 real and 0 estimated)", () => {
      mockPlayerState = createBasePlayerState({
        showControls: true,
        estimatedDurationMillis: 0,
        status: {
          isLoaded: true,
          isPlaying: true,
          positionMillis: 5000,
          durationMillis: 0,
          shouldPlay: true,
          isBuffering: false,
        },
      });

      let tree!: renderer.ReactTestRenderer;
      act(() => {
        tree = renderer.create(<PlayScreen />);
      });

      const container = tree.root.findByProps({ testID: "progress-bar-container" });
      act(() => {
        container.props.onLayout({ nativeEvent: { layout: { width: 300, height: 14, x: 0, y: 0 } } });
      });

      const scrubber = tree.root.findByProps({ testID: "progress-bar-scrubber" });
      expect(scrubber.props.onStartShouldSetResponder).toBeUndefined();
      expect(scrubber.props.onResponderGrant).toBeUndefined();
      expect(mockSeekTo).not.toHaveBeenCalled();

      act(() => {
        tree.unmount();
      });
    });

    it("enters immersive on non-TV mount, exits on unmount, and never calls immersive on TV", () => {
      let mobileTree!: renderer.ReactTestRenderer;
      act(() => {
        mobileTree = renderer.create(<PlayScreen />);
      });
      expect(mockEnterImmersive).toHaveBeenCalledTimes(1);
      expect(mockExitImmersive).not.toHaveBeenCalled();

      act(() => {
        mobileTree.unmount();
      });
      expect(mockExitImmersive).toHaveBeenCalledTimes(1);

      // Loading/error branch on non-TV also stays immersive
      mockEnterImmersive.mockClear();
      mockExitImmersive.mockClear();
      mockDetailState = { ...createBaseDetailState(), detail: null, error: "載入失敗" };
      let errorTree!: renderer.ReactTestRenderer;
      act(() => {
        errorTree = renderer.create(<PlayScreen />);
      });
      expect(mockEnterImmersive).toHaveBeenCalledTimes(1);
      act(() => {
        errorTree.unmount();
      });
      expect(mockExitImmersive).toHaveBeenCalledTimes(1);

      // TV never invokes immersive module and progress bar has no scrubber handlers
      mockEnterImmersive.mockClear();
      mockExitImmersive.mockClear();
      mockDetailState = createBaseDetailState();
      mockResponsiveState = {
        deviceType: "tv",
        columns: 6,
        cardWidth: 150,
        cardHeight: 225,
        spacing: 16,
        isPortrait: false,
        screenWidth: 1280,
        screenHeight: 720,
      };
      mockPlayerState = createBasePlayerState({ showControls: true });
      let tvTree!: renderer.ReactTestRenderer;
      act(() => {
        tvTree = renderer.create(<PlayScreen />);
      });
      expect(mockEnterImmersive).not.toHaveBeenCalled();
      expect(tvTree.root.findAllByProps({ testID: "progress-bar-scrubber" })).toHaveLength(0);
      const tvPressable = tvTree.root
        .findByProps({ testID: "progress-bar-container" })
        .findByType(Pressable);
      expect(tvPressable.props.focusable).toBe(false);

      act(() => {
        tvTree.unmount();
      });
      expect(mockExitImmersive).not.toHaveBeenCalled();
    });
  });
});
