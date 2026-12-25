/**
 * Pure layout & typography calculation utilities for OrionTV 10-foot TV UI.
 * No React Native imports so all functions can run cleanly in Jest / Node / Hermes.
 *
 * Calibrated for both standard Android TV dp viewports:
 * - 1920x1080 (density=1.0, mdpi / web preview)
 * - 1280x720  (density=1.5, hdpi)
 * - 960x540   (density=2.0, xhdpi — common on 1080p Android TV boxes)
 */

export const TV_SAFE_MARGIN_RATIO = {
  horizontal: 0.025,
  vertical: 0.025,
} as const;

export const TV_SAFE_MARGIN_BOUNDS = {
  horizontal: { min: 16, max: 64 },
  vertical: { min: 12, max: 36 },
} as const;

export const TV_POSTER_COLUMNS = 6;
export const TV_POSTER_ASPECT_RATIO = 1.5; // 2:3 portrait poster
export const TV_CARD_FRAME_OVERHEAD = 8; // 2 * (3px focus border + 1px padding)
export const TV_CARD_FOCUS_SCALE = 1.06;
export const TV_LIVE_GRID_COLUMNS = 3;

export interface TvSafeMargins {
  horizontal: number;
  vertical: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  contentWidth: number;
  contentHeight: number;
}

export interface TvSidebarLayout {
  sidebarWidth: number;
  sidebarGap: number;
  mainWidth: number;
}

export interface GridCardLayoutInput {
  contentWidth: number;
  columns?: number;
  columnGap: number;
  horizontalPadding?: number;
  frameOverhead?: number;
  aspectRatio?: number;
}

export interface GridCardLayout {
  columns: number;
  columnGap: number;
  horizontalPadding: number;
  frameOverhead: number;
  usableWidth: number;
  slotWidth: number;
  cardWidth: number;
  cardHeight: number;
  rowWidth: number;
}

export interface TvTypography {
  scale: number;
  nav: number;
  navLineHeight: number;
  category: number;
  categoryLineHeight: number;
  tag: number;
  tagLineHeight: number;
  cardTitle: number;
  cardTitleLineHeight: number;
  cardTitleMinHeight: number;
  cardMeta: number;
  cardMetaLineHeight: number;
  pageTitle: number;
  pageTitleLineHeight: number;
  sectionTitle: number;
  sectionTitleLineHeight: number;
  body: number;
  bodyLineHeight: number;
  hint: number;
  hintLineHeight: number;
}

export interface TvSpacing {
  scale: number;
  gridPaddingH: number;
  gridPaddingTop: number;
  gridPaddingBottom: number;
  columnGap: number;
  rowGap: number;
  sectionGap: number;
  modalPadding: number;
}

export interface TvLayoutMetrics {
  screenWidth: number;
  screenHeight: number;
  margins: TvSafeMargins;
  sidebar: TvSidebarLayout;
  typography: TvTypography;
  spacing: TvSpacing;
  homeGrid: GridCardLayout;
  fullGrid: GridCardLayout;
  modalMaxWidth: number;
  modalMaxHeight: number;
}

export const clamp = (value: number, min: number, max: number): number => {
  if (min > max) return min;
  return Math.min(max, Math.max(min, value));
};

/**
 * Compute TV overscan-safe margins:
 * - Left/right: ~2.5% of viewport width, clamped to [16, 64]
 * - Top/bottom: ~2.5% of viewport height, clamped to [12, 36]
 */
export function computeTvSafeMargins(screenWidth: number, screenHeight: number): TvSafeMargins {
  const safeW = Number.isFinite(screenWidth) && screenWidth > 0 ? screenWidth : 1920;
  const safeH = Number.isFinite(screenHeight) && screenHeight > 0 ? screenHeight : 1080;

  const horizontal = clamp(
    Math.round(safeW * TV_SAFE_MARGIN_RATIO.horizontal),
    TV_SAFE_MARGIN_BOUNDS.horizontal.min,
    TV_SAFE_MARGIN_BOUNDS.horizontal.max
  );
  const vertical = clamp(
    Math.round(safeH * TV_SAFE_MARGIN_RATIO.vertical),
    TV_SAFE_MARGIN_BOUNDS.vertical.min,
    TV_SAFE_MARGIN_BOUNDS.vertical.max
  );

  // Guard against extremely narrow viewports in tests/edge cases
  const effectiveHorizontal = Math.min(horizontal, Math.floor(safeW / 3));
  const effectiveVertical = Math.min(vertical, Math.floor(safeH / 3));

  return {
    horizontal: effectiveHorizontal,
    vertical: effectiveVertical,
    top: effectiveVertical,
    bottom: effectiveVertical,
    left: effectiveHorizontal,
    right: effectiveHorizontal,
    contentWidth: Math.max(0, safeW - effectiveHorizontal * 2),
    contentHeight: Math.max(0, safeH - effectiveVertical * 2),
  };
}

/**
 * Compute TV scale factor calibrated so:
 * - 960dp wide (1080p @ 2x)  -> 0.72
 * - 1280dp wide (1080p @ 1.5x) -> ~0.81
 * - 1920dp wide (1080p @ 1x)  -> 1.00
 */
export function computeTvScale(screenWidth: number): number {
  const safeW = Number.isFinite(screenWidth) && screenWidth > 0 ? screenWidth : 1920;
  return clamp(0.72 + ((safeW - 960) / 960) * 0.28, 0.72, 1.05);
}

/**
 * Compute left vertical category sidebar width (~14.5% of safe content width, within 13-16%).
 */
export function computeTvSidebarLayout(contentWidth: number): TvSidebarLayout {
  const safeContentW = Number.isFinite(contentWidth) && contentWidth > 0 ? contentWidth : 0;
  const sidebarWidth = clamp(Math.round(safeContentW * 0.145), 116, 268);
  const sidebarGap = clamp(Math.round(safeContentW * 0.014), 12, 24);
  const mainWidth = Math.max(0, safeContentW - sidebarWidth - sidebarGap);

  return {
    sidebarWidth,
    sidebarGap,
    mainWidth,
  };
}

/**
 * Compute poster grid column width given available container width, column count, and gap.
 * Guarantees `slotWidth * columns + columnGap * (columns - 1) <= contentWidth - horizontalPadding * 2`.
 */
export function computeGridCardLayout({
  contentWidth,
  columns = TV_POSTER_COLUMNS,
  columnGap,
  horizontalPadding = 0,
  frameOverhead = TV_CARD_FRAME_OVERHEAD,
  aspectRatio = TV_POSTER_ASPECT_RATIO,
}: GridCardLayoutInput): GridCardLayout {
  const safeCols = Math.max(1, Math.floor(columns));
  const safeGap = Math.max(0, columnGap);
  const safePadH = Math.max(0, horizontalPadding);
  const safeOverhead = Math.max(0, frameOverhead);
  const usableWidth = Math.max(0, contentWidth - safePadH * 2);
  const totalGapWidth = (safeCols - 1) * safeGap;
  const slotWidth = Math.max(0, Math.floor((usableWidth - totalGapWidth) / safeCols));
  const cardWidth = Math.max(0, slotWidth - safeOverhead);
  const cardHeight = Math.round(cardWidth * aspectRatio);
  const rowWidth = slotWidth * safeCols + totalGapWidth;

  return {
    columns: safeCols,
    columnGap: safeGap,
    horizontalPadding: safePadH,
    frameOverhead: safeOverhead,
    usableWidth,
    slotWidth,
    cardWidth,
    cardHeight,
    rowWidth,
  };
}

/**
 * Compute 10-foot TV typography tokens with generous CJK line heights so characters never clip.
 */
export function computeTvTypography(screenWidth: number): TvTypography {
  const scale = computeTvScale(screenWidth);

  const nav = clamp(Math.round(22 * scale), 16, 23);
  const category = clamp(Math.round(18 * scale), 14, 19);
  const tag = clamp(Math.round(16 * scale), 13, 17);
  const cardTitle = clamp(Math.round(17 * scale), 13, 18);
  const cardMeta = clamp(Math.round(14 * scale), 11, 15);
  const pageTitle = clamp(Math.round(28 * scale), 20, 30);
  const sectionTitle = clamp(Math.round(20 * scale), 16, 22);
  const body = clamp(Math.round(17 * scale), 14, 19);
  const hint = clamp(Math.round(14 * scale), 12, 15);

  const cardTitleLineHeight = Math.ceil(cardTitle * 1.38);

  return {
    scale,
    nav,
    navLineHeight: Math.ceil(nav * 1.36),
    category,
    categoryLineHeight: Math.ceil(category * 1.36),
    tag,
    tagLineHeight: Math.ceil(tag * 1.36),
    cardTitle,
    cardTitleLineHeight,
    cardTitleMinHeight: cardTitleLineHeight * 2,
    cardMeta,
    cardMetaLineHeight: Math.ceil(cardMeta * 1.38),
    pageTitle,
    pageTitleLineHeight: Math.ceil(pageTitle * 1.32),
    sectionTitle,
    sectionTitleLineHeight: Math.ceil(sectionTitle * 1.35),
    body,
    bodyLineHeight: Math.ceil(body * 1.45),
    hint,
    hintLineHeight: Math.ceil(hint * 1.38),
  };
}

export function computeTvSpacing(screenWidth: number): TvSpacing {
  const scale = computeTvScale(screenWidth);

  return {
    scale,
    gridPaddingH: clamp(Math.round(16 * scale), 8, 18),
    gridPaddingTop: clamp(Math.round(14 * scale), 8, 16),
    gridPaddingBottom: clamp(Math.round(32 * scale), 20, 36),
    columnGap: clamp(Math.round(20 * scale), 12, 22),
    rowGap: clamp(Math.round(22 * scale), 14, 24),
    sectionGap: clamp(Math.round(18 * scale), 12, 22),
    modalPadding: clamp(Math.round(24 * scale), 16, 28),
  };
}

/**
 * Compute full TV layout metrics bundle for a viewport size.
 */
export function computeTvLayout(screenWidth: number, screenHeight: number): TvLayoutMetrics {
  const margins = computeTvSafeMargins(screenWidth, screenHeight);
  const sidebar = computeTvSidebarLayout(margins.contentWidth);
  const typography = computeTvTypography(screenWidth);
  const spacing = computeTvSpacing(screenWidth);

  const homeGrid = computeGridCardLayout({
    contentWidth: sidebar.mainWidth,
    columns: TV_POSTER_COLUMNS,
    columnGap: spacing.columnGap,
    horizontalPadding: spacing.gridPaddingH,
  });

  const fullGrid = computeGridCardLayout({
    contentWidth: margins.contentWidth,
    columns: TV_POSTER_COLUMNS,
    columnGap: spacing.columnGap,
    horizontalPadding: spacing.gridPaddingH,
  });

  return {
    screenWidth,
    screenHeight,
    margins,
    sidebar,
    typography,
    spacing,
    homeGrid,
    fullGrid,
    modalMaxWidth: margins.contentWidth,
    modalMaxHeight: margins.contentHeight,
  };
}
