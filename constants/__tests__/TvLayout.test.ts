import {
  computeTvSafeMargins,
  computeTvSidebarLayout,
  computeGridCardLayout,
  computeTvTypography,
  computeTvLayout,
  TV_POSTER_COLUMNS,
  TV_POSTER_ASPECT_RATIO,
} from "../TvLayout";

describe("TvLayout", () => {
  describe("computeTvSafeMargins", () => {
    it("computes ~4% horizontal and ~3.5% vertical margins for 1920x1080", () => {
      const margins = computeTvSafeMargins(1920, 1080);
      expect(margins.horizontal).toBe(77);
      expect(margins.vertical).toBe(38);
      expect(margins.contentWidth).toBe(1920 - 77 * 2);
      expect(margins.contentHeight).toBe(1080 - 38 * 2);
      expect(margins.left).toBe(margins.right);
      expect(margins.top).toBe(margins.bottom);
    });

    it("computes ~4% horizontal and ~3.5% vertical margins for 960x540 (xhdpi Android TV)", () => {
      const margins = computeTvSafeMargins(960, 540);
      expect(margins.horizontal).toBe(38);
      expect(margins.vertical).toBe(19);
      expect(margins.contentWidth).toBe(960 - 38 * 2);
      expect(margins.contentHeight).toBe(540 - 19 * 2);
    });

    it("computes reasonable margins for 1280x720 (hdpi Android TV)", () => {
      const margins = computeTvSafeMargins(1280, 720);
      expect(margins.horizontal).toBe(51);
      expect(margins.vertical).toBe(25);
    });

    it("clamps margins at minimum and maximum bounds", () => {
      const tiny = computeTvSafeMargins(400, 300);
      expect(tiny.horizontal).toBe(24);
      expect(tiny.vertical).toBe(16);

      const fourK = computeTvSafeMargins(3840, 2160);
      expect(fourK.horizontal).toBe(96);
      expect(fourK.vertical).toBe(54);
    });
  });

  describe("computeTvSidebarLayout", () => {
    it("keeps sidebar within 13-16% of content width on 1920x1080 and 960x540", () => {
      for (const [w, h] of [
        [1920, 1080],
        [1280, 720],
        [960, 540],
      ]) {
        const margins = computeTvSafeMargins(w, h);
        const sidebar = computeTvSidebarLayout(margins.contentWidth);
        const ratio = sidebar.sidebarWidth / margins.contentWidth;
        expect(ratio).toBeGreaterThanOrEqual(0.13);
        expect(ratio).toBeLessThanOrEqual(0.16);
        expect(sidebar.sidebarWidth + sidebar.sidebarGap + sidebar.mainWidth).toBe(margins.contentWidth);
      }
    });
  });

  describe("computeGridCardLayout", () => {
    it("fits 6 columns without overflowing on 1920x1080 and 960x540 (with and without sidebar)", () => {
      for (const [w, h] of [
        [1920, 1080],
        [1280, 720],
        [960, 540],
      ]) {
        const layout = computeTvLayout(w, h);

        expect(layout.homeGrid.columns).toBe(TV_POSTER_COLUMNS);
        expect(layout.homeGrid.rowWidth).toBeLessThanOrEqual(layout.homeGrid.usableWidth);
        expect(layout.homeGrid.usableWidth + layout.homeGrid.horizontalPadding * 2).toBe(
          layout.sidebar.mainWidth
        );
        expect(layout.homeGrid.cardWidth).toBeGreaterThanOrEqual(90);
        expect(layout.homeGrid.cardHeight).toBe(
          Math.round(layout.homeGrid.cardWidth * TV_POSTER_ASPECT_RATIO)
        );

        expect(layout.fullGrid.columns).toBe(TV_POSTER_COLUMNS);
        expect(layout.fullGrid.rowWidth).toBeLessThanOrEqual(layout.fullGrid.usableWidth);
        expect(layout.fullGrid.usableWidth + layout.fullGrid.horizontalPadding * 2).toBe(
          layout.margins.contentWidth
        );
      }
    });

    it("calculates exact slot and card width for custom inputs", () => {
      const grid = computeGridCardLayout({
        contentWidth: 1000,
        columns: 6,
        columnGap: 16,
        horizontalPadding: 10,
        frameOverhead: 8,
      });
      // usable = 980, gaps = 80, remaining = 900 -> slotWidth = 150, cardWidth = 142
      expect(grid.usableWidth).toBe(980);
      expect(grid.slotWidth).toBe(150);
      expect(grid.cardWidth).toBe(142);
      expect(grid.cardHeight).toBe(213);
      expect(grid.rowWidth).toBe(980);
    });
  });

  describe("computeTvTypography", () => {
    it("provides readable 10-foot sizes and non-clipping lineHeights at 1920 and 960", () => {
      const fullHd = computeTvTypography(1920);
      expect(fullHd.nav).toBeGreaterThanOrEqual(20);
      expect(fullHd.nav).toBeLessThanOrEqual(23);
      expect(fullHd.category).toBe(18);
      expect(fullHd.tag).toBe(16);
      expect(fullHd.cardTitle).toBeGreaterThanOrEqual(16);
      expect(fullHd.cardMeta).toBeGreaterThanOrEqual(13);
      expect(fullHd.cardTitleMinHeight).toBe(fullHd.cardTitleLineHeight * 2);

      const xhdpi = computeTvTypography(960);
      expect(xhdpi.nav).toBeGreaterThanOrEqual(16);
      expect(xhdpi.category).toBeGreaterThanOrEqual(14);
      expect(xhdpi.cardTitle).toBeGreaterThanOrEqual(13);
      expect(xhdpi.cardTitleLineHeight).toBeGreaterThan(xhdpi.cardTitle);
      expect(xhdpi.cardMetaLineHeight).toBeGreaterThan(xhdpi.cardMeta);
    });
  });
});
