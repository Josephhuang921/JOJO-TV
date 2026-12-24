export interface RenderWindowParams {
  scrollOffset: number;
  viewportHeight: number;
  rowPitch: number;
  totalRows: number;
  overscanRows: number;
  focusedRow?: number | null;
  /** Maximum rows to expand from the visible window before re-anchoring around focusedRow. */
  maxFocusExpansionRows?: number;
}

export interface RenderWindow {
  /** Inclusive start row index (>= 0). */
  startRow: number;
  /** Exclusive end row index (<= totalRows). */
  endRow: number;
}

export const INITIAL_FALLBACK_ROWS = 12;
export const DEFAULT_MAX_FOCUS_EXPANSION_ROWS = 16;
export const MAX_PENDING_RESTORE_ATTEMPTS = 8;
export const MAX_PENDING_RESTORE_AGE_MS = 5000;

/**
 * Pure window calculation for manually windowed vertical grids.
 * No React Native dependencies.
 *
 * - Always clamps to [0, totalRows].
 * - Covers visible rows ± overscanRows.
 * - Guarantees focusedRow (when provided and valid) is inside [startRow, endRow).
 * - Bounds focusedRow expansion radius: if focusedRow is farther than maxFocusExpansionRows
 *   from the visible window, re-anchors the window around focusedRow instead of creating
 *   an unboundedly large window.
 * - Handles invalid geometry safely (rowPitch <= 0, viewportHeight <= 0, totalRows <= 0).
 */
export function computeRenderWindow(params: RenderWindowParams): RenderWindow {
  const {
    scrollOffset,
    viewportHeight,
    rowPitch,
    totalRows,
    overscanRows,
    focusedRow,
    maxFocusExpansionRows,
  } = params;

  const safeTotalRows =
    Number.isFinite(totalRows) && totalRows > 0 ? Math.floor(totalRows) : 0;

  if (safeTotalRows === 0) {
    return { startRow: 0, endRow: 0 };
  }

  const safeOverscan =
    Number.isFinite(overscanRows) && overscanRows > 0
      ? Math.floor(overscanRows)
      : 0;

  const safeMaxFocusExpansion =
    typeof maxFocusExpansionRows === "number" &&
    Number.isFinite(maxFocusExpansionRows) &&
    maxFocusExpansionRows >= 0
      ? Math.floor(maxFocusExpansionRows)
      : DEFAULT_MAX_FOCUS_EXPANSION_ROWS;

  const hasValidFocusedRow =
    typeof focusedRow === "number" &&
    Number.isFinite(focusedRow) &&
    focusedRow >= 0;
  const clampedFocusedRow = hasValidFocusedRow
    ? Math.min(safeTotalRows - 1, Math.floor(focusedRow as number))
    : undefined;

  // Fallback when row height or viewport height is not yet measured or invalid.
  if (
    !Number.isFinite(rowPitch) ||
    rowPitch <= 0 ||
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0
  ) {
    if (
      clampedFocusedRow !== undefined &&
      clampedFocusedRow >= INITIAL_FALLBACK_ROWS
    ) {
      return {
        startRow: Math.max(0, clampedFocusedRow - safeOverscan),
        endRow: Math.min(safeTotalRows, clampedFocusedRow + 1 + safeOverscan),
      };
    }
    return {
      startRow: 0,
      endRow: Math.min(safeTotalRows, INITIAL_FALLBACK_ROWS),
    };
  }

  const safeScrollOffset =
    Number.isFinite(scrollOffset) && scrollOffset > 0 ? scrollOffset : 0;

  const firstVisibleRow = Math.floor(safeScrollOffset / rowPitch);
  const lastVisibleRowExclusive = Math.ceil(
    (safeScrollOffset + viewportHeight) / rowPitch
  );
  const visibleRowCount = Math.max(1, lastVisibleRowExclusive - firstVisibleRow);

  let startRow = Math.max(0, firstVisibleRow - safeOverscan);
  let endRow = Math.min(
    safeTotalRows,
    Math.max(firstVisibleRow + 1, lastVisibleRowExclusive) + safeOverscan
  );

  // If scrollOffset exceeds the bottom of the list, anchor window to the tail.
  if (startRow >= safeTotalRows) {
    startRow = Math.max(0, safeTotalRows - 1 - safeOverscan);
  }
  if (endRow <= startRow) {
    endRow = Math.min(safeTotalRows, startRow + 1);
  }

  // Always guarantee focusedRow is inside [startRow, endRow),
  // but cap expansion radius so extreme focusedRow never produces a huge window.
  if (clampedFocusedRow !== undefined) {
    if (clampedFocusedRow < startRow) {
      if (startRow - clampedFocusedRow <= safeMaxFocusExpansion) {
        startRow = clampedFocusedRow;
      } else {
        startRow = Math.max(0, clampedFocusedRow - safeOverscan);
        endRow = Math.min(safeTotalRows, clampedFocusedRow + visibleRowCount + safeOverscan);
      }
    } else if (clampedFocusedRow >= endRow) {
      if (clampedFocusedRow - (endRow - 1) <= safeMaxFocusExpansion) {
        endRow = Math.min(safeTotalRows, clampedFocusedRow + 1);
      } else {
        startRow = Math.max(0, clampedFocusedRow - safeOverscan);
        endRow = Math.min(safeTotalRows, clampedFocusedRow + visibleRowCount + safeOverscan);
      }
    }
  }

  return { startRow, endRow };
}

/**
 * Clamp an existing render window safely to [0, totalRows].
 */
export function clampRenderWindow(
  window: RenderWindow,
  totalRows: number
): RenderWindow {
  const safeTotalRows =
    Number.isFinite(totalRows) && totalRows > 0 ? Math.floor(totalRows) : 0;
  if (safeTotalRows === 0) {
    return { startRow: 0, endRow: 0 };
  }
  const startRow = Math.max(0, Math.min(Math.floor(window.startRow), safeTotalRows - 1));
  const rawEnd = Math.max(startRow + 1, Math.floor(window.endRow));
  const endRow = Math.min(safeTotalRows, rawEnd);
  return { startRow, endRow };
}

/**
 * Determine whether a pending scroll/focus restore should be abandoned because
 * it exceeded maximum retry attempts or maximum wait duration.
 */
export function shouldAbandonPendingRestore(
  attempts: number,
  createdAt: number,
  now: number,
  maxAttempts: number = MAX_PENDING_RESTORE_ATTEMPTS,
  maxAgeMs: number = MAX_PENDING_RESTORE_AGE_MS
): boolean {
  if (!Number.isFinite(attempts) || attempts >= maxAttempts) {
    return true;
  }
  if (!Number.isFinite(createdAt) || createdAt <= 0 || !Number.isFinite(now)) {
    return true;
  }
  return now - createdAt >= maxAgeMs;
}

/**
 * Return true only when ScrollView's scrollable range (contentHeight - viewportHeight)
 * can actually reach targetOffset. Prevents prematurely clearing pending scroll restore
 * before subsequent pages/spacers have expanded contentHeight.
 */
export function canReachScrollOffset(
  contentHeight: number,
  viewportHeight: number,
  targetOffset: number,
  tolerancePx: number = 1
): boolean {
  if (!Number.isFinite(targetOffset) || targetOffset <= 0) {
    return true;
  }
  if (
    !Number.isFinite(contentHeight) ||
    contentHeight <= 0 ||
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0
  ) {
    return false;
  }
  const maxScrollable = Math.max(0, contentHeight - viewportHeight);
  return maxScrollable + tolerancePx >= targetOffset;
}

/**
 * Decide whether pending scroll offset restoration should be cleared now:
 * - Clear if targetOffset <= 0 or ScrollView can now reach targetOffset.
 * - Clear if pending restore exceeded attempt/age limits (avoid getting stuck).
 * - Keep pending otherwise so upcoming appends can complete the scroll restore.
 */
export function shouldClearPendingScrollOffset(params: {
  contentHeight: number;
  viewportHeight: number;
  targetOffset: number;
  attempts: number;
  createdAt: number;
  now: number;
  maxAttempts?: number;
  maxAgeMs?: number;
}): boolean {
  if (!Number.isFinite(params.targetOffset) || params.targetOffset <= 0) {
    return true;
  }
  if (canReachScrollOffset(params.contentHeight, params.viewportHeight, params.targetOffset)) {
    return true;
  }
  return shouldAbandonPendingRestore(
    params.attempts,
    params.createdAt,
    params.now,
    params.maxAttempts,
    params.maxAgeMs
  );
}
