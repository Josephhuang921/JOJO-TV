import React from "react";
import renderer, { act } from "react-test-renderer";

const mockFindNodeHandle = jest.fn((node: any) => node?.__handle ?? null);

jest.mock("react-native", () => ({
  Platform: { isTV: true, OS: "android" },
  findNodeHandle: (node: any) => mockFindNodeHandle(node),
}));

import {
  useNodeHandles,
  useSingleNodeHandle,
  areHandlesEqual,
  UseNodeHandlesResult,
} from "@/hooks/useNodeHandles";

describe("useNodeHandles", () => {
  beforeEach(() => {
    mockFindNodeHandle.mockClear();
  });

  it("returns stable refFor callbacks per key across re-renders", () => {
    let latest!: UseNodeHandlesResult<"home" | "live">;
    let renderCount = 0;

    function Harness({ tick }: { tick: number }) {
      renderCount += 1;
      latest = useNodeHandles<"home" | "live">();
      return React.createElement(React.Fragment, null, String(tick));
    }

    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(React.createElement(Harness, { tick: 0 }));
    });

    const homeRef1 = latest.refFor("home");
    const liveRef1 = latest.refFor("live");
    expect(homeRef1).not.toBe(liveRef1);

    act(() => {
      tree.update(React.createElement(Harness, { tick: 1 }));
    });

    expect(renderCount).toBe(2);
    expect(latest.refFor("home")).toBe(homeRef1);
    expect(latest.refFor("live")).toBe(liveRef1);
  });

  it("ignores null detach and undefined handles without changing state identity or re-rendering", () => {
    let latest!: UseNodeHandlesResult<"home" | "live">;
    let renderCount = 0;

    function Harness() {
      renderCount += 1;
      latest = useNodeHandles<"home" | "live">();
      return null;
    }

    act(() => {
      renderer.create(React.createElement(Harness));
    });

    const initialHandles = latest.handles;
    const rendersAfterMount = renderCount;

    // Register a real node handle
    act(() => {
      latest.refFor("home")({ __handle: 101 });
    });

    const afterMountHandles = latest.handles;
    expect(afterMountHandles).not.toBe(initialHandles);
    expect(afterMountHandles.home).toBe(101);
    const rendersAfterFirstRegister = renderCount;

    // Repeating same handle must not create a new object or trigger re-render
    act(() => {
      latest.register("home", { __handle: 101 });
    });
    expect(latest.handles).toBe(afterMountHandles);
    expect(renderCount).toBe(rendersAfterFirstRegister);

    // Null detach must NOT delete handle, change object identity, or trigger re-render
    act(() => {
      latest.register("home", null);
      latest.refFor("home")(null);
    });
    expect(latest.handles).toBe(afterMountHandles);
    expect(latest.handles.home).toBe(101);
    expect(renderCount).toBe(rendersAfterFirstRegister);

    // Unresolvable handle (undefined / 0 / negative) must NOT setState
    act(() => {
      latest.register("home", { __handle: 0 });
      latest.register("live", { __handle: -1 });
      latest.register("live", { __handle: undefined });
    });
    expect(latest.handles).toBe(afterMountHandles);
    expect(latest.handles.home).toBe(101);
    expect(latest.handles.live).toBeUndefined();
    expect(renderCount).toBe(rendersAfterFirstRegister);

    // Updating to a new valid handle updates state
    act(() => {
      latest.register("home", { __handle: 202 });
    });
    expect(latest.handles).not.toBe(afterMountHandles);
    expect(latest.handles.home).toBe(202);
    expect(rendersAfterFirstRegister).toBeGreaterThan(rendersAfterMount);

    // reset clears handles and preserves identity when already empty
    act(() => {
      latest.reset();
    });
    const afterReset = latest.handles;
    expect(afterReset).toEqual({});
    const rendersAfterReset = renderCount;

    act(() => {
      latest.reset();
    });
    expect(latest.handles).toBe(afterReset);
    expect(renderCount).toBe(rendersAfterReset);
  });
});

describe("useSingleNodeHandle", () => {
  beforeEach(() => {
    mockFindNodeHandle.mockClear();
  });

  it("keeps ref identity stable, ignores null setState, and syncs externalRef on mount and unmount", () => {
    let latestHandle: number | undefined;
    let latestRef!: (node: any) => void;
    let renderCount = 0;
    const externalRef: React.MutableRefObject<any> = { current: null };

    function Harness({ tick, enabled = true }: { tick: number; enabled?: boolean }) {
      renderCount += 1;
      const [h, ref] = useSingleNodeHandle({ enabled, externalRef });
      latestHandle = h;
      latestRef = ref;
      return React.createElement(React.Fragment, null, String(tick));
    }

    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(React.createElement(Harness, { tick: 0 }));
    });

    const ref1 = latestRef;
    act(() => {
      tree.update(React.createElement(Harness, { tick: 1 }));
    });
    expect(latestRef).toBe(ref1);

    const node = { __handle: 55 };
    act(() => {
      latestRef(node);
    });
    expect(externalRef.current).toBe(node);
    expect(latestHandle).toBe(55);
    const rendersAfterSet = renderCount;

    // Duplicate handle does not re-render
    act(() => {
      latestRef({ __handle: 55 });
    });
    expect(renderCount).toBe(rendersAfterSet);

    // Null detach clears externalRef but preserves handle and does not re-render
    act(() => {
      latestRef(null);
    });
    expect(externalRef.current).toBeNull();
    expect(latestHandle).toBe(55);
    expect(renderCount).toBe(rendersAfterSet);

    // When enabled is false, handle lookup is skipped
    act(() => {
      tree.update(React.createElement(Harness, { tick: 2, enabled: false }));
    });
    const rendersDisabled = renderCount;
    act(() => {
      latestRef({ __handle: 99 });
    });
    expect(latestHandle).toBe(55);
    expect(renderCount).toBe(rendersDisabled);
  });
});

describe("areHandlesEqual", () => {
  it("compares flat handle maps shallowly", () => {
    expect(areHandlesEqual({}, {})).toBe(true);
    expect(areHandlesEqual({ home: 1, live: undefined }, { home: 1, live: undefined })).toBe(true);
    expect(areHandlesEqual({ home: 1 }, { home: 2 })).toBe(false);
    expect(areHandlesEqual({ home: 1 }, { home: 1, live: 2 })).toBe(false);
  });
});
