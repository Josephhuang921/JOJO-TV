import React from "react";
import { ScrollView, Text, TouchableOpacity } from "react-native";
import renderer, { act } from "react-test-renderer";

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockInit = jest.fn();
const mockSetDetail = jest.fn();
const mockAbort = jest.fn();
const mockToggleFavorite = jest.fn();
const mockPlayRecordGet = jest.fn<Promise<any>, any[]>(async () => null);

let mockParams: { q?: string; source?: string; id?: string } = {
  q: "測試影片",
  source: "srcA",
  id: "101",
};

let mockDetailState: any = {};

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
    replace: mockReplace,
    canGoBack: () => true,
  }),
}));

jest.mock("lucide-react-native", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  const stub = (props: any) => ReactMock.createElement(RNView, props);
  return { Play: stub, ArrowLeft: stub, Check: stub };
});

jest.mock("@expo/vector-icons", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  return { FontAwesome: (props: any) => ReactMock.createElement(RNView, props) };
});

jest.mock("expo-linear-gradient", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  return { LinearGradient: (props: any) => ReactMock.createElement(RNView, props, props.children) };
});

jest.mock("@/hooks/useResponsiveLayout", () => ({
  useResponsiveLayout: () => ({
    deviceType: "mobile",
    columns: 3,
    cardWidth: 110,
    cardHeight: 165,
    spacing: 8,
    isPortrait: true,
    screenWidth: 390,
    screenHeight: 844,
  }),
}));

jest.mock("@/utils/ResponsiveStyles", () => ({
  getCommonResponsiveStyles: () => ({
    center: {},
    container: {},
    textMedium: {},
  }),
}));

jest.mock("@/components/TvSafeArea", () => {
  const ReactMock = require("react");
  return {
    TvSafeArea: ({ children }: any) => ReactMock.createElement(ReactMock.Fragment, null, children),
    useTvLayout: () => ({
      margins: { contentWidth: 884 },
      spacing: { scale: 1, sectionGap: 16 },
      typography: {
        pageTitle: 24,
        pageTitleLineHeight: 30,
        sectionTitle: 18,
        sectionTitleLineHeight: 24,
        body: 14,
        bodyLineHeight: 20,
        tag: 13,
        tagLineHeight: 18,
        cardMeta: 12,
        cardMetaLineHeight: 16,
      },
    }),
  };
});

jest.mock("@/components/navigation/ResponsiveNavigation", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  return ({ children }: any) => ReactMock.createElement(RNView, { testID: "responsive-nav" }, children);
});

jest.mock("@/components/navigation/ResponsiveHeader", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  return (props: any) => ReactMock.createElement(RNView, { testID: "responsive-header", ...props });
});

jest.mock("@/components/VideoLoadingAnimation", () => {
  const ReactMock = require("react");
  const { View: RNView } = require("react-native");
  return () => ReactMock.createElement(RNView, { testID: "loading-animation" });
});

jest.mock("@/components/AppErrorBoundary", () => {
  const ReactMock = require("react");
  return {
    AppErrorBoundary: ({ children }: any) =>
      ReactMock.createElement(ReactMock.Fragment, null, children),
  };
});

jest.mock("@/services/storage", () => ({
  PlayRecordManager: {
    get: (...args: any[]) => mockPlayRecordGet(...args),
  },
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

import DetailScreen from "../detail";

const collectText = (node: renderer.ReactTestInstance): string =>
  node
    .findAllByType(Text)
    .map((n) => {
      const c = n.props.children;
      return Array.isArray(c) ? c.join("") : String(c ?? "");
    })
    .join(" ");

const buildDetailState = (overrides: Record<string, any> = {}) => {
  const defaultDetail = {
    source: "srcA",
    source_name: "來源A",
    id: "101",
    title: "測試影片",
    poster: "https://example.com/poster.jpg",
    year: "2026",
    type_name: "劇集",
    desc: "這是一段很長的簡介文字。",
    episodes: ["https://example.com/1.m3u8", "https://example.com/2.m3u8"],
  };
  return {
    detail: defaultDetail,
    searchResults: [
      defaultDetail,
      {
        ...defaultDetail,
        source: "srcB",
        source_name: "來源B",
        id: "202",
        episodes: ["https://example.com/b1.m3u8"],
      },
    ],
    loading: false,
    error: null,
    allSourcesLoaded: true,
    init: mockInit,
    setDetail: mockSetDetail,
    abort: mockAbort,
    isFavorited: false,
    toggleFavorite: mockToggleFavorite,
    failedSources: new Set<string>(),
    failedSourceDetails: {},
    ...overrides,
  };
};

describe("DetailScreen mobile layout", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { q: "測試影片", source: "srcA", id: "101" };
    mockDetailState = buildDetailState();
  });

  it("renders episodes section directly after play button and before description and sources", async () => {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<DetailScreen />);
    });

    const scrollViews = tree.root.findAllByType(ScrollView);
    expect(scrollViews.length).toBeGreaterThanOrEqual(1);

    const verticalScroll = scrollViews[0];
    const directChildren = React.Children.toArray(verticalScroll.props.children).filter(Boolean) as any[];
    const testIds = directChildren.map((child) => child?.props?.testID).filter(Boolean);

    expect(testIds).toEqual([
      "mobile-play-button",
      "mobile-episodes-section",
      "mobile-description-section",
      "mobile-sources-section",
    ]);

    const episodesSection = tree.root.findByProps({ testID: "mobile-episodes-section" });
    const text = collectText(episodesSection);
    expect(text).toContain("選集（2 集）");
    expect(text).toContain("第 1 集");
    expect(text).toContain("第 2 集");

    const ep2Button = episodesSection
      .findAllByType(TouchableOpacity)
      .find((btn) => collectText(btn).includes("第 2 集"));
    expect(ep2Button).toBeDefined();

    act(() => {
      ep2Button!.props.onPress();
    });

    expect(mockAbort).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/play",
      params: {
        q: "測試影片",
        source: "srcA",
        id: "101",
        episodeIndex: "1",
      },
    });
  });

  it("preserves episode grouping (>30 episodes) and switches visible group pills", async () => {
    const episodes = Array.from({ length: 35 }, (_, idx) => `https://example.com/${idx + 1}.m3u8`);
    mockDetailState = buildDetailState({
      detail: {
        source: "srcA",
        source_name: "來源A",
        id: "101",
        title: "長劇集",
        poster: "",
        desc: "簡介",
        episodes,
      },
    });

    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<DetailScreen />);
    });

    const episodesSection = tree.root.findByProps({ testID: "mobile-episodes-section" });
    const initialText = collectText(episodesSection);
    expect(initialText).toContain("選集（35 集）");
    expect(initialText).toContain("1-30");
    expect(initialText).toContain("31-35");
    expect(initialText).toContain("第 1 集");
    expect(initialText).not.toContain("第 35 集");

    const secondGroupBtn = episodesSection
      .findAllByType(TouchableOpacity)
      .find((btn) => collectText(btn).trim() === "31-35");
    expect(secondGroupBtn).toBeDefined();

    act(() => {
      secondGroupBtn!.props.onPress();
    });

    const switchedText = collectText(
      tree.root.findByProps({ testID: "mobile-episodes-section" })
    );
    expect(switchedText).toContain("第 31 集");
    expect(switchedText).toContain("第 35 集");
    expect(switchedText).not.toContain("第 1 集");
  });

  it("shows explicit empty state with retry button when episodes is empty", async () => {
    mockDetailState = buildDetailState({
      detail: {
        source: "srcA",
        source_name: "來源A",
        id: "101",
        title: "無集數影片",
        poster: "",
        desc: "簡介內容",
        episodes: [],
      },
    });

    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<DetailScreen />);
    });

    // Play button hidden when there are no episodes
    expect(tree.root.findAllByProps({ testID: "mobile-play-button" })).toHaveLength(0);

    const emptyBox = tree.root.findByProps({ testID: "mobile-empty-episodes" });
    expect(collectText(emptyBox)).toContain("此來源暫無集數，請換播放源或重試");

    // Verify episodes section still precedes description and sources
    const verticalScroll = tree.root.findAllByType(ScrollView)[0];
    const directChildren = React.Children.toArray(verticalScroll.props.children).filter(Boolean) as any[];
    const testIds = directChildren.map((child) => child?.props?.testID).filter(Boolean);
    expect(testIds).toEqual([
      "mobile-episodes-section",
      "mobile-description-section",
      "mobile-sources-section",
    ]);

    // Retry button triggers handleRetry -> init(q, source, id)
    mockInit.mockClear();
    const retryBtn = tree.root.findByProps({ testID: "mobile-empty-episodes-retry" });
    act(() => {
      retryBtn.props.onPress();
    });
    expect(mockInit).toHaveBeenCalledTimes(1);
    expect(mockInit).toHaveBeenCalledWith("測試影片", "srcA", "101");
  });

  it("handles missing or non-array episodes safely without crashing", async () => {
    mockDetailState = buildDetailState({
      detail: {
        source: "srcA",
        source_name: "來源A",
        id: "101",
        title: "異常資料影片",
        poster: "",
        desc: "",
        episodes: undefined,
      },
    });

    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(<DetailScreen />);
    });

    const episodesSection = tree.root.findByProps({ testID: "mobile-episodes-section" });
    expect(collectText(episodesSection)).toContain("選集（0 集）");
    expect(collectText(episodesSection)).toContain("此來源暫無集數，請換播放源或重試");
    const retryButtons = tree.root
      .findAllByType(TouchableOpacity)
      .filter((btn) => btn.props.testID === "mobile-empty-episodes-retry");
    expect(retryButtons).toHaveLength(1);
  });
});
