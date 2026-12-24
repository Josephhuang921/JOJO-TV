import {
  computeRenderWindow,
  clampRenderWindow,
  canReachScrollOffset,
  shouldAbandonPendingRestore,
  shouldClearPendingScrollOffset,
  INITIAL_FALLBACK_ROWS,
  DEFAULT_MAX_FOCUS_EXPANSION_ROWS,
  MAX_PENDING_RESTORE_ATTEMPTS,
  MAX_PENDING_RESTORE_AGE_MS,
} from "../listWindowing";

describe("utils/listWindowing", () => {
  it("computes window at the top of the list", () => {
    expect(
      computeRenderWindow({
        scrollOffset: 0,
        viewportHeight: 600,
        rowPitch: 200,
        totalRows: 50,
        overscanRows: 3,
      })
    ).toEqual({ startRow: 0, endRow: 6 });
  });

  it("computes window in the middle of the list", () => {
    // scrollOffset 2000 -> firstVisible = 10, lastVisibleExcl = 13
    // with overscan 3 -> [7, 16)
    expect(
      computeRenderWindow({
        scrollOffset: 2000,
        viewportHeight: 600,
        rowPitch: 200,
        totalRows: 50,
        overscanRows: 3,
      })
    ).toEqual({ startRow: 7, endRow: 16 });
  });

  it("includes partially visible bottom row in window", () => {
    // scrollOffset 100, viewport 600 -> [100, 700) -> rows 0..3 visible (excl 4)
    expect(
      computeRenderWindow({
        scrollOffset: 100,
        viewportHeight: 600,
        rowPitch: 200,
        totalRows: 50,
        overscanRows: 3,
      })
    ).toEqual({ startRow: 0, endRow: 7 });
  });

  it("computes window clamped at the bottom of the list", () => {
    // 50 rows * 200 = 10000 total; viewport at bottom: 9400..10000 -> visible 47..50
    expect(
      computeRenderWindow({
        scrollOffset: 9400,
        viewportHeight: 600,
        rowPitch: 200,
        totalRows: 50,
        overscanRows: 3,
      })
    ).toEqual({ startRow: 44, endRow: 50 });
  });

  it("anchors safely when scrollOffset exceeds total content height", () => {
    expect(
      computeRenderWindow({
        scrollOffset: 99999,
        viewportHeight: 600,
        rowPitch: 200,
        totalRows: 10,
        overscanRows: 3,
      })
    ).toEqual({ startRow: 6, endRow: 10 });
  });

  it("expands window upward when focusedRow is above visible range", () => {
    const win = computeRenderWindow({
      scrollOffset: 4000,
      viewportHeight: 600,
      rowPitch: 200,
      totalRows: 50,
      overscanRows: 3,
      focusedRow: 2,
    });
    expect(win.startRow).toBe(2);
    expect(win.endRow).toBe(26);
    expect(2 >= win.startRow && 2 < win.endRow).toBe(true);
  });

  it("expands window downward when focusedRow is below visible range", () => {
    const win = computeRenderWindow({
      scrollOffset: 0,
      viewportHeight: 600,
      rowPitch: 200,
      totalRows: 50,
      overscanRows: 3,
      focusedRow: 20,
    });
    expect(win.startRow).toBe(0);
    expect(win.endRow).toBe(21);
    expect(20 >= win.startRow && 20 < win.endRow).toBe(true);
  });

  it("clamps focusedRow larger than totalRows - 1", () => {
    const win = computeRenderWindow({
      scrollOffset: 0,
      viewportHeight: 600,
      rowPitch: 200,
      totalRows: 5,
      overscanRows: 3,
      focusedRow: 99,
    });
    expect(win).toEqual({ startRow: 0, endRow: 5 });
  });

  it("returns full range when totalRows is smaller than viewport + overscan", () => {
    expect(
      computeRenderWindow({
        scrollOffset: 0,
        viewportHeight: 800,
        rowPitch: 200,
        totalRows: 3,
        overscanRows: 3,
      })
    ).toEqual({ startRow: 0, endRow: 3 });
  });

  it("handles abnormal parameters safely", () => {
    expect(
      computeRenderWindow({
        scrollOffset: 0,
        viewportHeight: 600,
        rowPitch: 200,
        totalRows: 0,
        overscanRows: 3,
      })
    ).toEqual({ startRow: 0, endRow: 0 });

    expect(
      computeRenderWindow({
        scrollOffset: -500,
        viewportHeight: 0,
        rowPitch: 0,
        totalRows: 30,
        overscanRows: 3,
      })
    ).toEqual({ startRow: 0, endRow: INITIAL_FALLBACK_ROWS });

    expect(
      computeRenderWindow({
        scrollOffset: 500,
        viewportHeight: 600,
        rowPitch: -10,
        totalRows: 4,
        overscanRows: 3,
      })
    ).toEqual({ startRow: 0, endRow: 4 });

    expect(
      computeRenderWindow({
        scrollOffset: NaN,
        viewportHeight: NaN,
        rowPitch: NaN,
        totalRows: 50,
        overscanRows: -2,
        focusedRow: 30,
      })
    ).toEqual({ startRow: 30, endRow: 31 });

    expect(
      computeRenderWindow({
        scrollOffset: 0,
        viewportHeight: 0,
        rowPitch: 0,
        totalRows: 50,
        overscanRows: 3,
        focusedRow: 30,
      })
    ).toEqual({ startRow: 27, endRow: 34 });
  });

  it("keeps window stable when totalRows grows after append", () => {
    const before = computeRenderWindow({
      scrollOffset: 1000,
      viewportHeight: 600,
      rowPitch: 200,
      totalRows: 20,
      overscanRows: 3,
    });
    const after = computeRenderWindow({
      scrollOffset: 1000,
      viewportHeight: 600,
      rowPitch: 200,
      totalRows: 40,
      overscanRows: 3,
    });
    expect(after).toEqual(before);
    expect(after).toEqual({ startRow: 2, endRow: 11 });
  });

  it("extends only endRow (without jumping startRow) when appending at the bottom", () => {
    const before = computeRenderWindow({
      scrollOffset: 1400,
      viewportHeight: 600,
      rowPitch: 200,
      totalRows: 10,
      overscanRows: 3,
    });
    const after = computeRenderWindow({
      scrollOffset: 1400,
      viewportHeight: 600,
      rowPitch: 200,
      totalRows: 20,
      overscanRows: 3,
    });
    expect(before).toEqual({ startRow: 4, endRow: 10 });
    expect(after).toEqual({ startRow: 4, endRow: 13 });
  });

  it("clampRenderWindow clamps safely for shrink and empty", () => {
    expect(clampRenderWindow({ startRow: 10, endRow: 20 }, 5)).toEqual({
      startRow: 4,
      endRow: 5,
    });
    expect(clampRenderWindow({ startRow: 2, endRow: 5 }, 0)).toEqual({
      startRow: 0,
      endRow: 0,
    });
    expect(clampRenderWindow({ startRow: -3, endRow: 2 }, 10)).toEqual({
      startRow: 0,
      endRow: 2,
    });
  });

  it("caps focusedRow expansion radius for extreme far-below focusedRow without blowing up window size", () => {
    const win = computeRenderWindow({
      scrollOffset: 0,
      viewportHeight: 600,
      rowPitch: 200,
      totalRows: 300,
      overscanRows: 3,
      focusedRow: 200,
    });
    expect(200 >= win.startRow && 200 < win.endRow).toBe(true);
    expect(win.endRow - win.startRow).toBeLessThanOrEqual(3 + 3 * 2);
    expect(win).toEqual({ startRow: 197, endRow: 206 });
  });

  it("caps focusedRow expansion radius for extreme far-above focusedRow without blowing up window size", () => {
    const win = computeRenderWindow({
      scrollOffset: 40000, // row 200
      viewportHeight: 600,
      rowPitch: 200,
      totalRows: 300,
      overscanRows: 3,
      focusedRow: 2,
    });
    expect(2 >= win.startRow && 2 < win.endRow).toBe(true);
    expect(win.endRow - win.startRow).toBeLessThanOrEqual(3 + 3 * 2);
    expect(win).toEqual({ startRow: 0, endRow: 8 });
  });

  it("honors custom maxFocusExpansionRows threshold", () => {
    expect(DEFAULT_MAX_FOCUS_EXPANSION_ROWS).toBe(16);
    const win = computeRenderWindow({
      scrollOffset: 0, // [0, 6)
      viewportHeight: 600,
      rowPitch: 200,
      totalRows: 100,
      overscanRows: 3,
      focusedRow: 15, // distance 10 > custom cap 5
      maxFocusExpansionRows: 5,
    });
    expect(15 >= win.startRow && 15 < win.endRow).toBe(true);
    expect(win).toEqual({ startRow: 12, endRow: 21 });
  });

  it("shouldAbandonPendingRestore retains within limits and abandons on max attempts or age", () => {
    const t0 = 10_000;
    expect(shouldAbandonPendingRestore(0, t0, t0 + 1000)).toBe(false);
    expect(
      shouldAbandonPendingRestore(MAX_PENDING_RESTORE_ATTEMPTS - 1, t0, t0 + MAX_PENDING_RESTORE_AGE_MS - 1)
    ).toBe(false);
    expect(shouldAbandonPendingRestore(MAX_PENDING_RESTORE_ATTEMPTS, t0, t0 + 500)).toBe(true);
    expect(shouldAbandonPendingRestore(1, t0, t0 + MAX_PENDING_RESTORE_AGE_MS)).toBe(true);
    expect(shouldAbandonPendingRestore(1, 0, t0 + 100)).toBe(true);
  });

  it("canReachScrollOffset & shouldClearPendingScrollOffset only clear when scrollable range reaches target or limits expire", () => {
    const t0 = 50_000;
    // contentHeight 1600, viewportHeight 800 -> maxScrollable 800 < target 1500: must NOT clear yet
    expect(canReachScrollOffset(1600, 800, 1500)).toBe(false);
    expect(
      shouldClearPendingScrollOffset({
        contentHeight: 1600,
        viewportHeight: 800,
        targetOffset: 1500,
        attempts: 1,
        createdAt: t0,
        now: t0 + 500,
      })
    ).toBe(false);

    // Viewport not measured yet: must NOT clear prematurely
    expect(canReachScrollOffset(2000, 0, 1500)).toBe(false);
    expect(
      shouldClearPendingScrollOffset({
        contentHeight: 2000,
        viewportHeight: 0,
        targetOffset: 1500,
        attempts: 1,
        createdAt: t0,
        now: t0 + 500,
      })
    ).toBe(false);

    // After append: contentHeight 2300, viewportHeight 800 -> maxScrollable 1500 >= 1500: MUST clear
    expect(canReachScrollOffset(2300, 800, 1500)).toBe(true);
    expect(
      shouldClearPendingScrollOffset({
        contentHeight: 2300,
        viewportHeight: 800,
        targetOffset: 1500,
        attempts: 2,
        createdAt: t0,
        now: t0 + 600,
      })
    ).toBe(true);

    // Unreachable target but expired age -> MUST clear so restore does not get stuck
    expect(
      shouldClearPendingScrollOffset({
        contentHeight: 1600,
        viewportHeight: 800,
        targetOffset: 1500,
        attempts: 2,
        createdAt: t0,
        now: t0 + MAX_PENDING_RESTORE_AGE_MS,
      })
    ).toBe(true);

    // targetOffset <= 0 -> clears immediately
    expect(
      shouldClearPendingScrollOffset({
        contentHeight: 1000,
        viewportHeight: 800,
        targetOffset: 0,
        attempts: 0,
        createdAt: t0,
        now: t0,
      })
    ).toBe(true);
  });
});
