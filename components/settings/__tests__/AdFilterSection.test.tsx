import React from "react";
import renderer, { act } from "react-test-renderer";

let mockDeviceType: "tv" | "mobile" | "tablet" = "tv";
const mockSetAdFilterEnabled = jest.fn();
let mockAdFilterEnabled = false;

jest.mock("@/hooks/useResponsiveLayout", () => ({
  useResponsiveLayout: () => ({ deviceType: mockDeviceType }),
}));

jest.mock("@/hooks/useAnimation", () => ({
  useButtonAnimation: () => ({}),
}));

jest.mock("@/stores/settingsStore", () => ({
  useSettingsStore: (selector?: (state: any) => any) => {
    const state = {
      adFilterEnabled: mockAdFilterEnabled,
      setAdFilterEnabled: mockSetAdFilterEnabled,
    };
    return selector ? selector(state) : state;
  },
}));

jest.mock("../SettingsSection", () => {
  const ReactMock = require("react");
  const { View } = require("react-native");
  return {
    SettingsSection: (props: any) =>
      ReactMock.createElement(View, { testID: "settings-section", ...props }, props.children),
  };
});

jest.mock("@/components/ThemedText", () => {
  const ReactMock = require("react");
  const { Text } = require("react-native");
  return {
    ThemedText: (props: any) => ReactMock.createElement(Text, props, props.children),
  };
});

jest.mock("@/services/adFilterService", () => ({
  adFilterService: {
    getLastSummary: jest.fn(() => null),
  },
  formatAdFilterLastSummary: jest.fn(() => "尚無播放過濾紀錄"),
}));

import { AdFilterSection } from "../AdFilterSection";

const collectText = (tree: renderer.ReactTestRenderer): string =>
  tree.root
    .findAllByType(require("react-native").Text)
    .map((node) => {
      const children = node.props.children;
      return Array.isArray(children) ? children.join("") : String(children ?? "");
    })
    .join(" ");

describe("AdFilterSection (v19 Movie Heaven toggle removed)", () => {
  beforeEach(() => {
    mockDeviceType = "tv";
    mockAdFilterEnabled = false;
    mockSetAdFilterEnabled.mockClear();
  });

  it("renders only the ad filter toggle on TV and preserves focus props on the card", () => {
    const onChanged = jest.fn();
    const onRegisterRef = jest.fn();
    let tree!: renderer.ReactTestRenderer;

    act(() => {
      tree = renderer.create(
        <AdFilterSection
          onChanged={onChanged}
          hasTVPreferredFocus={true}
          nextFocusUp={42}
          onRegisterRef={onRegisterRef}
        />
      );
    });

    const sections = tree.root.findAllByProps({ testID: "settings-section" });
    expect(sections.length).toBeGreaterThanOrEqual(1);
    expect(sections[0].props.focusable).toBe(true);
    expect(sections[0].props.hasTVPreferredFocus).toBe(true);
    expect(sections[0].props.nextFocusUp).toBe(42);
    expect(sections[0].props.onRegisterRef).toBe(onRegisterRef);

    const text = collectText(tree);
    expect(text).toContain("播放前廣告過濾");
    expect(text).not.toContain("電影天堂");

    act(() => {
      sections[0].props.onPress();
    });
    expect(mockSetAdFilterEnabled).toHaveBeenCalledWith(true);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("renders only the ad filter toggle on mobile without Movie Heaven experimental card", () => {
    mockDeviceType = "mobile";
    const onChanged = jest.fn();
    let tree!: renderer.ReactTestRenderer;

    act(() => {
      tree = renderer.create(<AdFilterSection onChanged={onChanged} />);
    });

    const sections = tree.root.findAllByProps({ testID: "settings-section" });
    expect(sections.length).toBeGreaterThanOrEqual(1);

    const text = collectText(tree);
    expect(text).toContain("播放前廣告過濾");
    expect(text).not.toContain("電影天堂");
  });
});
