export interface RenderWindowParams {
  scrollOffset: number;
  viewportHeight: number;
  rowPitch: number;
  totalRows: number;
  overscanRows: number;
  focusedRow?: number | null;
}

export interface RenderWindow {
  /** Inclusive start row index (>= 0). */
  startRow: number;
  /** Exclusive end row index (<= totalRows). */
  endRow: number;
}

export const INITIAL_FALLBACK_ROWS = 12;

/**
 * Pure window calculation for manually windowed vertical grids.
 * No React Native dependencies.
 *
 * - Always clamps to [0, totalRows].
 * - Covers visible rows ± overscanRows.
 * - Guarantees focusedRow (when provided and valid) is inside [startRow, endRow).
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

  // Always guarantee focusedRow is inside [startRow, endRow).
  if (clampedFocusedRow !== undefined) {
    if (clampedFocusedRow < startRow) {
      startRow = clampedFocusedRow;
    }
    if (clampedFocusedRow >= endRow) {
      endRow = Math.min(safeTotalRows, clampedFocusedRow + 1);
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
