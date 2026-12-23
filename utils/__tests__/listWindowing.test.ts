import {
  computeRenderWindow,
  clampRenderWindow,
  INITIAL_FALLBACK_ROWS,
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
});
