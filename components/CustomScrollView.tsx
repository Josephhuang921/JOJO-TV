import React, { useCallback, useRef, useState, useEffect, useMemo } from "react";
import { View, StyleSheet, ScrollView, ActivityIndicator, TouchableOpacity } from "react-native";
import { ChevronUp } from "lucide-react-native";
import { ThemedText } from "@/components/ThemedText";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { getCommonResponsiveStyles } from "@/utils/ResponsiveStyles";
import { useListStateStore } from "@/stores/listStateStore";
import { getSafeNodeHandle } from "@/utils/tvFocus";
import { computeTvLayout } from "@/constants/TvLayout";
import { IOSTheme } from "@/constants/IOSTheme";
import {
  RenderWindow,
  clampRenderWindow,
  computeRenderWindow,
  shouldAbandonPendingRestore,
  shouldClearPendingScrollOffset,
} from "@/utils/listWindowing";
import {
  LoadMoreGuardState,
  canTriggerLoadMore,
  createLoadMoreGuardState,
  markLoadMoreFinished,
  markLoadMoreStarted,
  resetLoadMoreHeightGuard,
} from "@/utils/homePagination";

export const CUSTOM_SCROLL_FOOTER_HEIGHT = 76;
export const WINDOW_OVERSCAN_ROWS = 3;
const MAX_RESTORE_FOCUS_RETRIES = 5;
const FOCUS_EDGE_BUFFER_ROWS = 2;

export interface CustomScrollViewRenderItemInfo<T = any> {
  item: T;
  index: number;
  itemKey: string;
  hasTVPreferredFocus: boolean;
  onItemFocus: () => void;
  onPressBeforeNavigate: () => void;
  registerRef: (node: any) => void;
  slotWidth: number;
  cardWidth: number;
  cardHeight: number;
  nextFocusUp?: number;
  nextFocusDown?: number;
  nextFocusLeft?: number;
  nextFocusRight?: number;
}

interface CustomScrollViewProps {
  data: any[];
  renderItem: (info: CustomScrollViewRenderItemInfo) => React.ReactNode;
  numColumns?: number;
  itemWidth?: number;
  cardWidth?: number;
  cardHeight?: number;
  columnGap?: number;
  rowGap?: number;
  contentPaddingHorizontal?: number;
  contentPaddingTop?: number;
  contentPaddingBottom?: number;
  loading?: boolean;
  loadingMore?: boolean;
  hasMore?: boolean;
  error?: string | null;
  onEndReached?: () => void | Promise<void>;
  loadMoreThreshold?: number;
  /** Optional callback invoked when the active render window changes (used for upcoming poster prefetch). */
  onWindowChange?: (info: { startRow: number; endRow: number; columns: number }) => void;
  emptyMessage?: string;
  ListFooterComponent?: React.ComponentType<any> | React.ReactElement | null;
  /** Stable identifier used to persist/restore scroll offset and focused item across navigation. */
  restoreKey?: string;
  /** Stable key extractor for items so focus restoration survives list updates/pagination. */
  keyExtractor?: (item: any, index: number) => string;
  /** Increment this counter (e.g., from screen useFocusEffect) when returning to the screen. */
  focusRestoreSignal?: number;
  /** Optional explicit nextFocusUp handle applied to items in the first row (top seam back to nav/tags). */
  topRowNextFocusUp?: number;
  /** Optional explicit nextFocusLeft handle applied to items in the first column (left seam back to sidebar). */
  firstColNextFocusLeft?: number;
  /** Optional callback reporting the first rendered item's mounted native node handle. */
  onFirstItemHandle?: (handle: number | undefined) => void;
  /** Optional override for initial preferred focus when no saved card focus exists. */
  preferFirstItemFocus?: boolean;
  /** Clip scrolling content to the scroll viewport bounds (prevents posters from painting over headers/sidebars). On TV/tablet, inner row/item slots remain visible so focus scale/glow stays unclipped. Defaults to false. */
  clipOverflow?: boolean;
}

const defaultKeyExtractor = (item: any, index: number): string => {
  if (item?.key) return String(item.key);
  if (item?.source && item?.id !== undefined) return `${item.source}+${item.id}`;
  if (item?.id !== undefined) return String(item.id);
  return String(index);
};

interface ItemMeta {
  isLastItemInRow: boolean;
  isLastRow: boolean;
  actualIndex: number;
  rowIndex: number;
}

const CustomScrollView: React.FC<CustomScrollViewProps> = ({
  data,
  renderItem,
  numColumns,
  itemWidth: propItemWidth,
  cardWidth: propCardWidth,
  cardHeight: propCardHeight,
  columnGap: propColumnGap,
  rowGap: propRowGap,
  contentPaddingHorizontal: propPadH,
  contentPaddingTop: propPadTop,
  contentPaddingBottom: propPadBottom,
  loading = false,
  loadingMore = false,
  hasMore = true,
  error = null,
  onEndReached,
  loadMoreThreshold = 200,
  onWindowChange,
  emptyMessage = "暫無內容",
  ListFooterComponent,
  restoreKey,
  keyExtractor = defaultKeyExtractor,
  focusRestoreSignal = 0,
  topRowNextFocusUp,
  firstColNextFocusLeft,
  onFirstItemHandle,
  preferFirstItemFocus = false,
  clipOverflow = false,
}) => {
  const scrollViewRef = useRef<ScrollView>(null);
  const itemRefs = useRef<Map<string, any>>(new Map());
  const itemHandlesRef = useRef<Map<string, number>>(new Map());
  const pendingHandleUpdatesRef = useRef<Map<string, number>>(new Map());
  const flushHandlesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const registerRefCacheRef = useRef<Map<string, (node: any) => void>>(new Map());
  const onItemFocusCacheRef = useRef<Map<string, () => void>>(new Map());
  const onPressBeforeNavigateCacheRef = useRef<Map<string, () => void>>(new Map());
  const itemMetaRef = useRef<Map<string, ItemMeta>>(new Map());
  const [itemHandles, setItemHandles] = useState<Record<string, number>>({});
  const scrollOffsetRef = useRef(0);
  const layoutHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const pendingRestoreOffsetRef = useRef<number | null>(null);
  const pendingRestoreFocusKeyRef = useRef<string | null>(null);
  const pendingRestoreCreatedAtRef = useRef<number>(0);
  const pendingRestoreOffsetAttemptsRef = useRef<number>(0);
  const pendingRestoreMissingAttemptsRef = useRef<number>(0);
  const restoreFocusRetriesRef = useRef(0);
  const [restoreFocusRetryTick, setRestoreFocusRetryTick] = useState(0);
  const lastRestoredKeyRef = useRef<string | null>(null);
  const lastRestoreSignalRef = useRef<number>(focusRestoreSignal);
  const lastScrollSaveTimeRef = useRef(0);
  const loadMoreGuardRef = useRef<LoadMoreGuardState>(createLoadMoreGuardState());
  const isMountedRef = useRef(true);
  const lastFirstItemHandleRef = useRef<number | undefined>(undefined);
  const preferredFocusArmedRef = useRef<boolean>(true);
  const [preferredFocusArmed, setPreferredFocusArmed] = useState<boolean>(true);
  const focusedKeyRef = useRef<string | null>(null);
  const focusedRowRef = useRef<number | null>(null);

  const showScrollToTopRef = useRef(false);
  const [showScrollToTop, setShowScrollToTop] = useState(false);

  const responsiveConfig = useResponsiveLayout();
  const commonStyles = getCommonResponsiveStyles(responsiveConfig);
  const { deviceType } = responsiveConfig;
  const isMobile = deviceType === "mobile";
  // Enable manual windowing on all form factors (TV, tablet, mobile); TV focus logic remains strictly TV-only.
  const shouldWindow = true;

  const tvLayout = useMemo(
    () => computeTvLayout(responsiveConfig.screenWidth, responsiveConfig.screenHeight),
    [responsiveConfig.screenWidth, responsiveConfig.screenHeight]
  );

  const effectiveColumns =
    numColumns || (deviceType === "tv" ? tvLayout.fullGrid.columns : responsiveConfig.columns);

  const itemKeys = useMemo(() => {
    return data.map((item, index) => keyExtractor(item, index));
  }, [data, keyExtractor]);

  const totalRows = Math.ceil(data.length / effectiveColumns);

  const savedState = useMemo(() => {
    if (!restoreKey) return null;
    return useListStateStore.getState().getListState(restoreKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoreKey, focusRestoreSignal]);

  const rowPitchRef = useRef(0);
  const [rowPitch, setRowPitch] = useState(0);

  const [renderWindow, setRenderWindow] = useState<RenderWindow>(() => {
    if (!shouldWindow) {
      return { startRow: 0, endRow: totalRows };
    }
    const savedFocusedIdx = savedState?.focusedKey
      ? itemKeys.indexOf(savedState.focusedKey)
      : -1;
    const initialFocusedRow =
      savedFocusedIdx >= 0 ? Math.floor(savedFocusedIdx / effectiveColumns) : undefined;
    return computeRenderWindow({
      scrollOffset: savedState?.scrollOffset ?? 0,
      viewportHeight: 0,
      rowPitch: 0,
      totalRows,
      overscanRows: WINDOW_OVERSCAN_ROWS,
      focusedRow: initialFocusedRow,
    });
  });

  const renderWindowRef = useRef<RenderWindow>(renderWindow);
  renderWindowRef.current = renderWindow;

  const prevRestoreKeyRef = useRef(restoreKey);
  const prevTotalRowsRef = useRef(totalRows);
  const prevRowPitchRef = useRef(rowPitch);

  const latestConfigRef = useRef({ deviceType, onFirstItemHandle });
  latestConfigRef.current = { deviceType, onFirstItemHandle };

  const dataLengthRef = useRef(data.length);
  dataLengthRef.current = data.length;
  const effectiveColumnsRef = useRef(effectiveColumns);
  effectiveColumnsRef.current = effectiveColumns;

  const resolvedCardWidth =
    deviceType === "tv" ? propCardWidth ?? tvLayout.fullGrid.cardWidth : responsiveConfig.cardWidth;
  const resolvedCardHeight =
    deviceType === "tv" ? propCardHeight ?? tvLayout.fullGrid.cardHeight : responsiveConfig.cardHeight;
  const itemWidth =
    deviceType === "tv" ? propItemWidth ?? tvLayout.fullGrid.slotWidth : responsiveConfig.cardWidth;
  const colGap =
    deviceType === "tv"
      ? propColumnGap ?? tvLayout.spacing.columnGap
      : isMobile
      ? propColumnGap ?? IOSTheme.spacing.gridColumnGap
      : responsiveConfig.spacing;
  const rowGap =
    deviceType === "tv"
      ? propRowGap ?? tvLayout.spacing.rowGap
      : isMobile
      ? propRowGap ?? IOSTheme.spacing.gridRowGap
      : responsiveConfig.spacing;
  const padH =
    deviceType === "tv"
      ? propPadH ?? tvLayout.spacing.gridPaddingH
      : isMobile
      ? propPadH ?? IOSTheme.spacing.horizontalPadding
      : responsiveConfig.spacing / 2;
  const padTop =
    deviceType === "tv" ? propPadTop ?? tvLayout.spacing.gridPaddingTop : isMobile ? propPadTop ?? 8 : 4;
  const padBottom =
    deviceType === "tv"
      ? propPadBottom ?? tvLayout.spacing.gridPaddingBottom
      : isMobile
      ? propPadBottom ?? 24
      : responsiveConfig.spacing * 2.5;

  const overflowMode = clipOverflow ? "hidden" : "visible";
  const innerOverflowMode = clipOverflow && isMobile ? "hidden" : "visible";

  const rowGapRef = useRef(rowGap);
  rowGapRef.current = rowGap;

  const dynamicStyles = useMemo(
    () =>
      StyleSheet.create({
        listContent: {
          paddingTop: padTop,
          paddingBottom: padBottom,
          paddingHorizontal: padH,
          overflow: innerOverflowMode,
        },
        rowContainer: {
          flexDirection: "row",
          justifyContent: "flex-start",
          marginBottom: rowGap,
          overflow: innerOverflowMode,
        },
        itemContainer: {
          width: itemWidth,
          overflow: innerOverflowMode,
        },
        itemWithMargin: {
          width: itemWidth,
          marginRight: colGap,
          overflow: innerOverflowMode,
        },
        scrollToTopButton: isMobile
          ? {
              position: "absolute",
              right: IOSTheme.spacing.horizontalPadding,
              bottom: 16,
              width: IOSTheme.spacing.minTouchTarget,
              height: IOSTheme.spacing.minTouchTarget,
              borderRadius: IOSTheme.radii.pill,
              backgroundColor: IOSTheme.colors.tabBarBackground,
              borderWidth: IOSTheme.hairlineWidth,
              borderColor: IOSTheme.colors.separator,
              justifyContent: "center",
              alignItems: "center",
              opacity: showScrollToTop ? 1 : 0,
            }
          : {
              position: "absolute",
              right: responsiveConfig.spacing,
              bottom: responsiveConfig.spacing * 2,
              backgroundColor: "rgba(0, 0, 0, 0.6)",
              padding: responsiveConfig.spacing,
              borderRadius: responsiveConfig.spacing,
              opacity: showScrollToTop ? 1 : 0,
            },
      }),
    [
      padTop,
      padBottom,
      padH,
      innerOverflowMode,
      rowGap,
      itemWidth,
      colGap,
      isMobile,
      responsiveConfig.spacing,
      showScrollToTop,
    ]
  );

  const scheduleFlushHandles = useCallback(() => {
    if (flushHandlesTimerRef.current !== null) return;
    flushHandlesTimerRef.current = setTimeout(() => {
      flushHandlesTimerRef.current = null;
      const pending = pendingHandleUpdatesRef.current;
      if (pending.size === 0) return;
      const updates = Array.from(pending.entries());
      pending.clear();
      setItemHandles((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [key, handle] of updates) {
          if (next[key] !== handle) {
            next[key] = handle;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, 0);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (flushHandlesTimerRef.current !== null) {
        clearTimeout(flushHandlesTimerRef.current);
        flushHandlesTimerRef.current = null;
      }
    };
  }, []);

  // Clear reported firstCardHandle when the list becomes empty, loading, or errored
  useEffect(() => {
    if (loading || error || data.length === 0) {
      if (lastFirstItemHandleRef.current !== undefined) {
        lastFirstItemHandleRef.current = undefined;
        latestConfigRef.current.onFirstItemHandle?.(undefined);
      }
    }
  }, [loading, error, data.length]);

  const updateWindowIfChanged = useCallback((nextWindow: RenderWindow) => {
    const current = renderWindowRef.current;
    if (current.startRow !== nextWindow.startRow || current.endRow !== nextWindow.endRow) {
      renderWindowRef.current = nextWindow;
      setRenderWindow(nextWindow);
    }
  }, []);

  const handleFirstRowLayout = useCallback((event: any) => {
    const h = event?.nativeEvent?.layout?.height;
    if (typeof h !== "number" || !Number.isFinite(h) || h <= 0) return;
    const nextPitch = h + rowGapRef.current;
    if (Math.abs(nextPitch - rowPitchRef.current) > 1) {
      rowPitchRef.current = nextPitch;
      setRowPitch(nextPitch);
    }
  }, []);

  const resolvedPreferredFocusKey = useMemo(() => {
    if (!preferredFocusArmed) return null;
    if (restoreKey && savedState?.focusedKey && itemKeys.includes(savedState.focusedKey)) {
      return savedState.focusedKey;
    }
    if (preferFirstItemFocus && itemKeys.length > 0) {
      return itemKeys[0];
    }
    return null;
  }, [preferredFocusArmed, restoreKey, savedState?.focusedKey, itemKeys, preferFirstItemFocus]);

  const disarmPreferredFocus = useCallback(() => {
    if (preferredFocusArmedRef.current) {
      preferredFocusArmedRef.current = false;
      setPreferredFocusArmed(false);
    }
  }, []);

  const persistCurrentState = useCallback(
    (focusedKey?: string | null) => {
      if (!restoreKey) return;
      if (focusedKey !== undefined) {
        useListStateStore.getState().saveListState(restoreKey, {
          scrollOffset: scrollOffsetRef.current,
          focusedKey,
        });
      } else {
        useListStateStore.getState().saveScrollOffset(restoreKey, scrollOffsetRef.current);
      }
    },
    [restoreKey]
  );

  const handleFocusEdgeCheck = useCallback(
    (row: number) => {
      if (!shouldWindow || deviceType !== "tv") return;
      const currentTotalRows = Math.ceil(dataLengthRef.current / effectiveColumnsRef.current);
      if (currentTotalRows <= 0) return;
      const current = renderWindowRef.current;
      const nearStart = row - current.startRow <= FOCUS_EDGE_BUFFER_ROWS && current.startRow > 0;
      const nearEnd =
        current.endRow - row <= FOCUS_EDGE_BUFFER_ROWS && current.endRow < currentTotalRows;
      if (!nearStart && !nearEnd) return;

      const pitch = rowPitchRef.current;
      const viewportH = layoutHeightRef.current;
      const visibleRows = pitch > 0 && viewportH > 0 ? Math.max(1, Math.ceil(viewportH / pitch)) : 3;
      const radius = WINDOW_OVERSCAN_ROWS + visibleRows;
      const nextWindow: RenderWindow = {
        startRow: Math.max(0, row - radius),
        endRow: Math.min(currentTotalRows, row + radius + 1),
      };
      updateWindowIfChanged(nextWindow);
    },
    [shouldWindow, deviceType, updateWindowIfChanged]
  );

  const disarmPreferredFocusRef = useRef(disarmPreferredFocus);
  disarmPreferredFocusRef.current = disarmPreferredFocus;
  const persistCurrentStateRef = useRef(persistCurrentState);
  persistCurrentStateRef.current = persistCurrentState;
  const handleFocusEdgeCheckRef = useRef(handleFocusEdgeCheck);
  handleFocusEdgeCheckRef.current = handleFocusEdgeCheck;

  const getRegisterRef = useCallback(
    (itemKey: string) => {
      let cb = registerRefCacheRef.current.get(itemKey);
      if (!cb) {
        cb = (node: any) => {
          if (node) {
            itemRefs.current.set(itemKey, node);
          } else {
            itemHandlesRef.current.delete(itemKey);
            itemRefs.current.delete(itemKey);
            return;
          }
          const meta = itemMetaRef.current.get(itemKey);
          if (!meta) return;
          const cfg = latestConfigRef.current;
          const nextHandle = getSafeNodeHandle(node);
          if (nextHandle === undefined) return;
          itemHandlesRef.current.set(itemKey, nextHandle);
          if (cfg.deviceType === "tv" && (meta.isLastItemInRow || meta.isLastRow)) {
            pendingHandleUpdatesRef.current.set(itemKey, nextHandle);
            scheduleFlushHandles();
          }
          if (meta.actualIndex === 0 && cfg.onFirstItemHandle) {
            if (lastFirstItemHandleRef.current !== nextHandle) {
              lastFirstItemHandleRef.current = nextHandle;
              cfg.onFirstItemHandle(nextHandle);
            }
          }
        };
        registerRefCacheRef.current.set(itemKey, cb);
      }
      return cb;
    },
    [scheduleFlushHandles]
  );

  const getOnItemFocus = useCallback((itemKey: string) => {
    let cb = onItemFocusCacheRef.current.get(itemKey);
    if (!cb) {
      cb = () => {
        disarmPreferredFocusRef.current();
        // If user moved focus manually to a different item, stop waiting to restore the old pending key
        if (pendingRestoreFocusKeyRef.current && pendingRestoreFocusKeyRef.current !== itemKey) {
          pendingRestoreFocusKeyRef.current = null;
          restoreFocusRetriesRef.current = 0;
          pendingRestoreMissingAttemptsRef.current = 0;
        }
        focusedKeyRef.current = itemKey;
        const meta = itemMetaRef.current.get(itemKey);
        if (meta) {
          focusedRowRef.current = meta.rowIndex;
          handleFocusEdgeCheckRef.current(meta.rowIndex);
        }
        persistCurrentStateRef.current(itemKey);
      };
      onItemFocusCacheRef.current.set(itemKey, cb);
    }
    return cb;
  }, []);

  const getOnPressBeforeNavigate = useCallback((itemKey: string) => {
    let cb = onPressBeforeNavigateCacheRef.current.get(itemKey);
    if (!cb) {
      cb = () => {
        focusedKeyRef.current = itemKey;
        persistCurrentStateRef.current(itemKey);
      };
      onPressBeforeNavigateCacheRef.current.set(itemKey, cb);
    }
    return cb;
  }, []);

  // Re-arm preferred focus when switching list key or returning to screen
  useEffect(() => {
    preferredFocusArmedRef.current = true;
    setPreferredFocusArmed(true);
  }, [restoreKey, focusRestoreSignal]);

  // Handle restoreKey changes (category switch), data shrinking, and append stability.
  useEffect(() => {
    if (!shouldWindow) return;

    const keyChanged = prevRestoreKeyRef.current !== restoreKey;
    const prevTotalRows = prevTotalRowsRef.current;
    prevRestoreKeyRef.current = restoreKey;
    prevTotalRowsRef.current = totalRows;

    if (keyChanged) {
      const state = restoreKey
        ? useListStateStore.getState().getListState(restoreKey)
        : { scrollOffset: 0, focusedKey: null };
      const savedIdx = state.focusedKey ? itemKeys.indexOf(state.focusedKey) : -1;
      const savedRow = savedIdx >= 0 ? Math.floor(savedIdx / effectiveColumns) : undefined;
      focusedKeyRef.current = savedIdx >= 0 ? state.focusedKey : null;
      focusedRowRef.current = savedRow ?? null;
      const nextScroll = state.scrollOffset > 0 ? state.scrollOffset : 0;
      scrollOffsetRef.current = nextScroll;
      const nextWindow = computeRenderWindow({
        scrollOffset: nextScroll,
        viewportHeight: layoutHeightRef.current,
        rowPitch: rowPitchRef.current,
        totalRows,
        overscanRows: WINDOW_OVERSCAN_ROWS,
        focusedRow: savedRow,
      });
      updateWindowIfChanged(nextWindow);
      return;
    }

    if (totalRows === 0) {
      updateWindowIfChanged({ startRow: 0, endRow: 0 });
      return;
    }

    const current = renderWindowRef.current;
    if (totalRows < prevTotalRows) {
      if (current.startRow >= totalRows) {
        const recomputed = computeRenderWindow({
          scrollOffset: scrollOffsetRef.current,
          viewportHeight: layoutHeightRef.current,
          rowPitch: rowPitchRef.current,
          totalRows,
          overscanRows: WINDOW_OVERSCAN_ROWS,
          focusedRow:
            deviceType === "tv" && focusedRowRef.current !== null
              ? Math.min(totalRows - 1, focusedRowRef.current)
              : undefined,
        });
        updateWindowIfChanged(recomputed);
      } else {
        updateWindowIfChanged(clampRenderWindow(current, totalRows));
      }
      return;
    }

    if (totalRows > prevTotalRows) {
      if (prevTotalRows === 0) {
        // Fresh load after empty state or category switch (not an append):
        // compute initial window covering any saved focus/offset.
        const state = restoreKey
          ? useListStateStore.getState().getListState(restoreKey)
          : { scrollOffset: 0, focusedKey: null };
        const savedIdx = state.focusedKey ? itemKeys.indexOf(state.focusedKey) : -1;
        const savedRow = savedIdx >= 0 ? Math.floor(savedIdx / effectiveColumns) : undefined;
        if (savedRow !== undefined) {
          focusedKeyRef.current = state.focusedKey;
          focusedRowRef.current = savedRow;
        }
        const nextWindow = computeRenderWindow({
          scrollOffset: pendingRestoreOffsetRef.current ?? scrollOffsetRef.current,
          viewportHeight: layoutHeightRef.current,
          rowPitch: rowPitchRef.current,
          totalRows,
          overscanRows: WINDOW_OVERSCAN_ROWS,
          focusedRow: savedRow,
        });
        updateWindowIfChanged(nextWindow);
        return;
      }

      // On append: do NOT shift startRow or move focus.
      // Only extend endRow if the currently focused row is right at the old bottom edge,
      // so pressing DOWN right after append finds the new row mounted.
      const focusedRow = focusedRowRef.current;
      if (
        deviceType === "tv" &&
        focusedRow !== null &&
        current.endRow - focusedRow <= FOCUS_EDGE_BUFFER_ROWS
      ) {
        const nextEnd = Math.min(
          totalRows,
          Math.max(current.endRow, focusedRow + 1 + WINDOW_OVERSCAN_ROWS)
        );
        if (nextEnd !== current.endRow) {
          updateWindowIfChanged({ startRow: current.startRow, endRow: nextEnd });
        }
      }
    }
  }, [shouldWindow, restoreKey, totalRows, itemKeys, effectiveColumns, deviceType, updateWindowIfChanged]);

  // Recompute window only when rowPitch changes (e.g. transitions from fallback 12 rows to exact viewport window).
  useEffect(() => {
    const pitchChanged = prevRowPitchRef.current !== rowPitch;
    prevRowPitchRef.current = rowPitch;
    if (!pitchChanged || !shouldWindow || rowPitch <= 0) return;
    const currentTotalRows = Math.ceil(dataLengthRef.current / effectiveColumnsRef.current);
    if (currentTotalRows <= 0) return;
    const nextWindow = computeRenderWindow({
      scrollOffset: pendingRestoreOffsetRef.current ?? scrollOffsetRef.current,
      viewportHeight: layoutHeightRef.current,
      rowPitch,
      totalRows: currentTotalRows,
      overscanRows: WINDOW_OVERSCAN_ROWS,
      focusedRow: deviceType === "tv" ? focusedRowRef.current : undefined,
    });
    updateWindowIfChanged(nextWindow);
  }, [shouldWindow, rowPitch, deviceType, updateWindowIfChanged]);

  // Prune per-item caches for rows far outside the active window to bound memory.
  useEffect(() => {
    if (!shouldWindow || totalRows === 0) return;
    const keepStartRow = Math.max(0, renderWindow.startRow - 2 * WINDOW_OVERSCAN_ROWS);
    const keepEndRow = Math.min(totalRows, renderWindow.endRow + 2 * WINDOW_OVERSCAN_ROWS);
    const maxExpectedKeys = (keepEndRow - keepStartRow + 4) * effectiveColumns;
    if (
      itemMetaRef.current.size <= maxExpectedKeys &&
      registerRefCacheRef.current.size <= maxExpectedKeys
    ) {
      return;
    }

    const firstKey = itemKeys[0];
    const lastKey = itemKeys[itemKeys.length - 1];
    const protectedFocused = focusedKeyRef.current;
    const protectedRestore = pendingRestoreFocusKeyRef.current;

    const shouldKeepKey = (key: string): boolean => {
      if (key === protectedFocused || key === protectedRestore) return true;
      if (key === firstKey || key === lastKey) return true;
      const meta = itemMetaRef.current.get(key);
      if (!meta) return false;
      return meta.rowIndex >= keepStartRow && meta.rowIndex < keepEndRow;
    };

    for (const key of Array.from(itemMetaRef.current.keys())) {
      if (!shouldKeepKey(key)) {
        itemMetaRef.current.delete(key);
        registerRefCacheRef.current.delete(key);
        onItemFocusCacheRef.current.delete(key);
        onPressBeforeNavigateCacheRef.current.delete(key);
      }
    }
    for (const key of Array.from(registerRefCacheRef.current.keys())) {
      if (!shouldKeepKey(key)) {
        registerRefCacheRef.current.delete(key);
        onItemFocusCacheRef.current.delete(key);
        onPressBeforeNavigateCacheRef.current.delete(key);
      }
    }
  }, [shouldWindow, renderWindow.startRow, renderWindow.endRow, totalRows, effectiveColumns, itemKeys]);

  // Keep last-row / last-col handles synced if existing items become boundary items (e.g. after delete)
  useEffect(() => {
    if (deviceType !== "tv" || itemKeys.length === 0) return;
    const needed: [string, number][] = [];
    for (let i = 0; i < itemKeys.length; i++) {
      const rowIndex = Math.floor(i / effectiveColumns);
      const colIndex = i % effectiveColumns;
      const isLastRow = rowIndex === totalRows - 1;
      const isLastItemInRow = colIndex === effectiveColumns - 1 || i === itemKeys.length - 1;
      if (isLastRow || isLastItemInRow) {
        const key = itemKeys[i];
        const handle = itemHandlesRef.current.get(key);
        if (handle !== undefined) {
          needed.push([key, handle]);
        }
      }
    }
    if (needed.length === 0) return;
    setItemHandles((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const [key, handle] of needed) {
        if (next[key] !== handle) {
          next[key] = handle;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [deviceType, effectiveColumns, itemKeys, totalRows]);

  const attemptRestoreScroll = useCallback(() => {
    const targetOffset = pendingRestoreOffsetRef.current;
    if (targetOffset === null || targetOffset <= 0) {
      pendingRestoreOffsetRef.current = null;
      pendingRestoreOffsetAttemptsRef.current = 0;
      return;
    }
    if (contentHeightRef.current <= 0) {
      return;
    }
    pendingRestoreOffsetAttemptsRef.current += 1;
    scrollViewRef.current?.scrollTo({ y: targetOffset, animated: false });

    const viewportH = layoutHeightRef.current;
    if (viewportH > 0) {
      const maxScrollable = Math.max(0, contentHeightRef.current - viewportH);
      scrollOffsetRef.current = Math.min(targetOffset, maxScrollable);
    } else {
      scrollOffsetRef.current = targetOffset;
    }

    if (
      shouldClearPendingScrollOffset({
        contentHeight: contentHeightRef.current,
        viewportHeight: viewportH,
        targetOffset,
        attempts: pendingRestoreOffsetAttemptsRef.current,
        createdAt: pendingRestoreCreatedAtRef.current,
        now: Date.now(),
      })
    ) {
      pendingRestoreOffsetRef.current = null;
      pendingRestoreOffsetAttemptsRef.current = 0;
    }
  }, []);

  const attemptRestoreFocus = useCallback(() => {
    const targetKey = pendingRestoreFocusKeyRef.current;
    if (!targetKey || loading) return;

    const now = Date.now();
    if (error) {
      pendingRestoreFocusKeyRef.current = null;
      restoreFocusRetriesRef.current = 0;
      pendingRestoreMissingAttemptsRef.current = 0;
      return;
    }

    // If target isn't in itemKeys yet (e.g., waiting for paginated append), keep pending
    // until bounded retry count or max wait time expires.
    const targetIndex = itemKeys.indexOf(targetKey);
    if (data.length === 0 || targetIndex < 0) {
      pendingRestoreMissingAttemptsRef.current += 1;
      if (
        shouldAbandonPendingRestore(
          pendingRestoreMissingAttemptsRef.current,
          pendingRestoreCreatedAtRef.current,
          now
        )
      ) {
        pendingRestoreFocusKeyRef.current = null;
        restoreFocusRetriesRef.current = 0;
        pendingRestoreMissingAttemptsRef.current = 0;
      }
      return;
    }

    // Target exists in itemKeys; reset missing-item counter.
    pendingRestoreMissingAttemptsRef.current = 0;

    const node = itemRefs.current.get(targetKey);
    if (node && typeof node.focus === "function") {
      node.focus();
      pendingRestoreFocusKeyRef.current = null;
      restoreFocusRetriesRef.current = 0;
      return;
    }

    // Target exists in data but is not mounted yet (outside render window).
    // Expand the window first and retry focus after the next render.
    const expired = shouldAbandonPendingRestore(
      restoreFocusRetriesRef.current,
      pendingRestoreCreatedAtRef.current,
      now,
      MAX_RESTORE_FOCUS_RETRIES
    );
    if (shouldWindow && !expired) {
      const targetRow = Math.floor(targetIndex / effectiveColumns);
      focusedRowRef.current = targetRow;
      focusedKeyRef.current = targetKey;
      const nextWindow = computeRenderWindow({
        scrollOffset: pendingRestoreOffsetRef.current ?? scrollOffsetRef.current,
        viewportHeight: layoutHeightRef.current,
        rowPitch: rowPitchRef.current,
        totalRows: Math.ceil(data.length / effectiveColumns),
        overscanRows: WINDOW_OVERSCAN_ROWS,
        focusedRow: targetRow,
      });
      updateWindowIfChanged(nextWindow);
      restoreFocusRetriesRef.current += 1;
      setRestoreFocusRetryTick((t) => t + 1);
    } else {
      pendingRestoreFocusKeyRef.current = null;
      restoreFocusRetriesRef.current = 0;
    }
  }, [loading, error, data.length, itemKeys, shouldWindow, effectiveColumns, updateWindowIfChanged]);

  // Queue restoration when restoreKey changes or when returning to the screen
  useEffect(() => {
    if (!restoreKey) return;

    const keyChanged = lastRestoredKeyRef.current !== restoreKey;
    const signalChanged = lastRestoreSignalRef.current !== focusRestoreSignal;

    if (!keyChanged && !signalChanged) {
      return;
    }

    lastRestoredKeyRef.current = restoreKey;
    lastRestoreSignalRef.current = focusRestoreSignal;

    const state = useListStateStore.getState().getListState(restoreKey);
    pendingRestoreOffsetRef.current = state.scrollOffset > 0 ? state.scrollOffset : null;
    pendingRestoreFocusKeyRef.current = state.focusedKey;
    pendingRestoreCreatedAtRef.current = Date.now();
    pendingRestoreOffsetAttemptsRef.current = 0;
    pendingRestoreMissingAttemptsRef.current = 0;
    restoreFocusRetriesRef.current = 0;

    if (shouldWindow && totalRows > 0) {
      const savedIdx = state.focusedKey ? itemKeys.indexOf(state.focusedKey) : -1;
      const targetRow =
        savedIdx >= 0 ? Math.floor(savedIdx / effectiveColumns) : undefined;
      if (targetRow !== undefined) {
        focusedRowRef.current = targetRow;
        focusedKeyRef.current = state.focusedKey;
      }
      const nextWindow = computeRenderWindow({
        scrollOffset: state.scrollOffset > 0 ? state.scrollOffset : 0,
        viewportHeight: layoutHeightRef.current,
        rowPitch: rowPitchRef.current,
        totalRows,
        overscanRows: WINDOW_OVERSCAN_ROWS,
        focusedRow: targetRow,
      });
      updateWindowIfChanged(nextWindow);
    }

    if (data.length > 0 && !loading) {
      const timer = setTimeout(() => {
        attemptRestoreScroll();
        if (deviceType === "tv") {
          attemptRestoreFocus();
        }
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [
    restoreKey,
    focusRestoreSignal,
    data.length,
    loading,
    deviceType,
    shouldWindow,
    totalRows,
    itemKeys,
    effectiveColumns,
    updateWindowIfChanged,
    attemptRestoreScroll,
    attemptRestoreFocus,
  ]);

  // Re-attempt queued restoration when data finishes loading or appends new pages
  useEffect(() => {
    if (loading) return;
    if (error) {
      pendingRestoreOffsetRef.current = null;
      pendingRestoreFocusKeyRef.current = null;
      pendingRestoreOffsetAttemptsRef.current = 0;
      pendingRestoreMissingAttemptsRef.current = 0;
      restoreFocusRetriesRef.current = 0;
      return;
    }
    if (data.length === 0) {
      if (
        pendingRestoreFocusKeyRef.current &&
        shouldAbandonPendingRestore(
          pendingRestoreMissingAttemptsRef.current,
          pendingRestoreCreatedAtRef.current,
          Date.now()
        )
      ) {
        pendingRestoreFocusKeyRef.current = null;
        pendingRestoreMissingAttemptsRef.current = 0;
        restoreFocusRetriesRef.current = 0;
      }
      return;
    }
    if (pendingRestoreOffsetRef.current === null && pendingRestoreFocusKeyRef.current === null) {
      return;
    }
    const timer = setTimeout(() => {
      attemptRestoreScroll();
      if (deviceType === "tv") {
        attemptRestoreFocus();
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [loading, error, data.length, deviceType, attemptRestoreScroll, attemptRestoreFocus]);

  // Retry focus restore after expanding the render window for an unmounted target item.
  useEffect(() => {
    if (restoreFocusRetryTick === 0 || deviceType !== "tv") return;
    if (!pendingRestoreFocusKeyRef.current || loading) return;
    const timer = setTimeout(() => {
      attemptRestoreFocus();
    }, 32);
    return () => clearTimeout(timer);
  }, [restoreFocusRetryTick, deviceType, loading, attemptRestoreFocus]);

  // Save final scroll offset on unmount
  useEffect(() => {
    return () => {
      if (restoreKey) {
        useListStateStore.getState().saveScrollOffset(restoreKey, scrollOffsetRef.current);
      }
    };
  }, [restoreKey]);

  const maybeTriggerEndReached = useCallback(
    (nextContentHeight?: number) => {
      if (!onEndReached || !hasMore || loadingMore || loading || data.length === 0) return;
      const contentH = nextContentHeight ?? contentHeightRef.current;
      const layoutH = layoutHeightRef.current;
      if (contentH <= 0 || layoutH <= 0) return;

      const isCloseToBottom = layoutH + scrollOffsetRef.current >= contentH - loadMoreThreshold;
      if (!isCloseToBottom) {
        loadMoreGuardRef.current = resetLoadMoreHeightGuard(loadMoreGuardRef.current);
        return;
      }

      const now = Date.now();
      if (!canTriggerLoadMore(loadMoreGuardRef.current, { contentHeight: contentH, now })) {
        return;
      }

      const lengthBefore = dataLengthRef.current;
      loadMoreGuardRef.current = markLoadMoreStarted(loadMoreGuardRef.current, contentH);
      Promise.resolve()
        .then(() => onEndReached())
        .catch(() => {
          // Caller handles error reporting; guard still resets in finally
        })
        .finally(() => {
          if (!isMountedRef.current) return;
          loadMoreGuardRef.current = markLoadMoreFinished(loadMoreGuardRef.current, {
            dataLengthChanged: dataLengthRef.current > lengthBefore,
            now: Date.now(),
          });
        });
    },
    [onEndReached, hasMore, loadingMore, loading, data.length, loadMoreThreshold]
  );

  const handleScroll = useCallback(
    ({ nativeEvent }: { nativeEvent: any }) => {
      const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
      const y = contentOffset.y;
      scrollOffsetRef.current = y;
      layoutHeightRef.current = layoutMeasurement.height;
      contentHeightRef.current = contentSize.height;

      // Throttle store updates while scrolling to avoid unnecessary churn
      if (restoreKey) {
        const now = Date.now();
        if (now - lastScrollSaveTimeRef.current > 150) {
          lastScrollSaveTimeRef.current = now;
          useListStateStore.getState().saveScrollOffset(restoreKey, y);
        }
      }

      const nextShowScrollToTop = y > 200;
      if (showScrollToTopRef.current !== nextShowScrollToTop) {
        showScrollToTopRef.current = nextShowScrollToTop;
        setShowScrollToTop(nextShowScrollToTop);
      }

      if (shouldWindow) {
        const nextTotalRows = Math.ceil(dataLengthRef.current / effectiveColumnsRef.current);
        const nextWindow = computeRenderWindow({
          scrollOffset: y,
          viewportHeight: layoutMeasurement.height,
          rowPitch: rowPitchRef.current,
          totalRows: nextTotalRows,
          overscanRows: WINDOW_OVERSCAN_ROWS,
          focusedRow: deviceType === "tv" ? focusedRowRef.current : undefined,
        });
        updateWindowIfChanged(nextWindow);
      }

      maybeTriggerEndReached(contentSize.height);
    },
    [maybeTriggerEndReached, restoreKey, shouldWindow, deviceType, updateWindowIfChanged]
  );

  const handleScrollViewLayout = useCallback(
    (event: any) => {
      const nextHeight = event?.nativeEvent?.layout?.height;
      if (typeof nextHeight === "number" && nextHeight > 0) {
        const prevHeight = layoutHeightRef.current;
        layoutHeightRef.current = nextHeight;
        if (shouldWindow && Math.abs(nextHeight - prevHeight) > 1 && rowPitchRef.current > 0) {
          const nextTotalRows = Math.ceil(dataLengthRef.current / effectiveColumnsRef.current);
          const nextWindow = computeRenderWindow({
            scrollOffset: scrollOffsetRef.current,
            viewportHeight: nextHeight,
            rowPitch: rowPitchRef.current,
            totalRows: nextTotalRows,
            overscanRows: WINDOW_OVERSCAN_ROWS,
            focusedRow: deviceType === "tv" ? focusedRowRef.current : undefined,
          });
          updateWindowIfChanged(nextWindow);
        }
        maybeTriggerEndReached();
      }
    },
    [maybeTriggerEndReached, shouldWindow, deviceType, updateWindowIfChanged]
  );

  const handleScrollBeginDrag = useCallback(() => {
    // User manually started dragging: cancel pending scroll restore so we never fight user input
    pendingRestoreOffsetRef.current = null;
    pendingRestoreOffsetAttemptsRef.current = 0;
  }, []);

  const handleScrollEnd = useCallback(() => {
    persistCurrentState();
  }, [persistCurrentState]);

  // Reset end-reached height guard when the list key or size changes (allows retrying after items append)
  useEffect(() => {
    loadMoreGuardRef.current = createLoadMoreGuardState();
  }, [restoreKey]);

  useEffect(() => {
    loadMoreGuardRef.current = resetLoadMoreHeightGuard(loadMoreGuardRef.current);
  }, [data.length]);

  // Also ensure guard clears when loadingMore finishes
  const prevLoadingMoreRef = useRef(loadingMore);
  useEffect(() => {
    const wasLoadingMore = prevLoadingMoreRef.current;
    prevLoadingMoreRef.current = loadingMore;
    if (wasLoadingMore && !loadingMore && loadMoreGuardRef.current.inFlight) {
      loadMoreGuardRef.current = markLoadMoreFinished(loadMoreGuardRef.current, {
        dataLengthChanged: false,
        now: Date.now(),
      });
    }
  }, [loadingMore]);

  // Notify parent when active render window changes (used for upcoming poster prefetch)
  useEffect(() => {
    if (!onWindowChange || totalRows === 0) return;
    const clamped = clampRenderWindow(renderWindow, totalRows);
    onWindowChange({
      startRow: clamped.startRow,
      endRow: clamped.endRow,
      columns: effectiveColumns,
    });
  }, [onWindowChange, renderWindow, totalRows, effectiveColumns]);

  const handleContentSizeChange = useCallback(
    (_w: number, h: number) => {
      contentHeightRef.current = h;
      if (pendingRestoreOffsetRef.current !== null) {
        attemptRestoreScroll();
      }
      // After data append changes content height, immediately re-check proximity to bottom
      // instead of waiting for the next scroll event.
      maybeTriggerEndReached(h);
    },
    [attemptRestoreScroll, maybeTriggerEndReached]
  );

  const scrollToTop = useCallback(() => {
    pendingRestoreOffsetRef.current = null;
    pendingRestoreFocusKeyRef.current = null;
    pendingRestoreOffsetAttemptsRef.current = 0;
    pendingRestoreMissingAttemptsRef.current = 0;
    if (shouldWindow) {
      const currentTotalRows = Math.ceil(dataLengthRef.current / effectiveColumnsRef.current);
      focusedRowRef.current = deviceType === "tv" ? 0 : null;
      const topWindow = computeRenderWindow({
        scrollOffset: 0,
        viewportHeight: layoutHeightRef.current,
        rowPitch: rowPitchRef.current,
        totalRows: currentTotalRows,
        overscanRows: WINDOW_OVERSCAN_ROWS,
        focusedRow: deviceType === "tv" ? 0 : undefined,
      });
      updateWindowIfChanged(topWindow);
    }
    scrollViewRef.current?.scrollTo({ y: 0, animated: true });
    scrollOffsetRef.current = 0;
    if (restoreKey) {
      useListStateStore.getState().saveScrollOffset(restoreKey, 0);
    }
    if (deviceType === "tv") {
      const firstKey = itemKeys[0];
      if (firstKey) {
        setTimeout(() => {
          itemRefs.current.get(firstKey)?.focus?.();
        }, 350);
      }
    }
  }, [shouldWindow, deviceType, restoreKey, itemKeys, updateWindowIfChanged]);

  const renderFooter = () => {
    if (ListFooterComponent) {
      if (React.isValidElement(ListFooterComponent)) {
        return ListFooterComponent;
      } else if (typeof ListFooterComponent === "function") {
        const Component = ListFooterComponent as React.ComponentType<any>;
        return <Component />;
      }
      return null;
    }
    if (onEndReached || loadingMore) {
      return (
        <View style={{ height: CUSTOM_SCROLL_FOOTER_HEIGHT, justifyContent: "center", alignItems: "center" }}>
          {loadingMore ? <ActivityIndicator size="large" /> : null}
        </View>
      );
    }
    return null;
  };

  if (loading) {
    return (
      <View style={commonStyles.center}>
        <ActivityIndicator size="large" color={isMobile ? IOSTheme.colors.accent : undefined} />
      </View>
    );
  }

  if (error) {
    return (
      <View style={commonStyles.center}>
        <ThemedText
          type="subtitle"
          style={[
            { padding: responsiveConfig.spacing },
            isMobile && { color: IOSTheme.colors.secondaryLabel, textAlign: "center", fontSize: 15 },
          ]}
        >
          {error}
        </ThemedText>
      </View>
    );
  }

  if (data.length === 0) {
    return (
      <View style={commonStyles.center}>
        <ThemedText style={isMobile ? { color: IOSTheme.colors.secondaryLabel, fontSize: 15 } : undefined}>
          {emptyMessage}
        </ThemedText>
      </View>
    );
  }

  // Determine the slice of rows to render (windowed on TV/tablet, full on mobile).
  const effectiveWindow = shouldWindow
    ? clampRenderWindow(renderWindow, totalRows)
    : { startRow: 0, endRow: totalRows };

  const visibleRowEntries: { rowIndex: number; row: any[] }[] = [];
  for (let rowIndex = effectiveWindow.startRow; rowIndex < effectiveWindow.endRow; rowIndex++) {
    const startIdx = rowIndex * effectiveColumns;
    visibleRowEntries.push({
      rowIndex,
      row: data.slice(startIdx, startIdx + effectiveColumns),
    });
  }

  const useSpacers = shouldWindow && rowPitch > 0;
  const topSpacerHeight = useSpacers ? effectiveWindow.startRow * rowPitch : 0;
  const bottomSpacerHeight = useSpacers ? (totalRows - effectiveWindow.endRow) * rowPitch : 0;

  return (
    <View style={{ flex: 1, overflow: overflowMode }}>
      <ScrollView
        ref={scrollViewRef}
        style={{ overflow: overflowMode }}
        contentContainerStyle={dynamicStyles.listContent}
        onLayout={handleScrollViewLayout}
        onScroll={handleScroll}
        onScrollBeginDrag={handleScrollBeginDrag}
        onScrollEndDrag={handleScrollEnd}
        onMomentumScrollEnd={handleScrollEnd}
        onContentSizeChange={handleContentSizeChange}
        scrollEventThrottle={isMobile ? 32 : 16}
        removeClippedSubviews={isMobile}
        showsVerticalScrollIndicator={responsiveConfig.deviceType !== "tv"}
      >
        {topSpacerHeight > 0 ? <View style={{ height: topSpacerHeight }} /> : null}
        {visibleRowEntries.map(({ rowIndex, row }, sliceIdx) => {
          const rowKey = itemKeys[rowIndex * effectiveColumns] || `row-${rowIndex}`;
          const isLastRow = rowIndex === totalRows - 1;
          const isMeasureRow = shouldWindow && sliceIdx === 0;
          return (
            <View
              key={`row-${rowKey}`}
              style={dynamicStyles.rowContainer}
              onLayout={isMeasureRow ? handleFirstRowLayout : undefined}
            >
              {row.map((item, itemIndex) => {
                const actualIndex = rowIndex * effectiveColumns + itemIndex;
                const itemKey = itemKeys[actualIndex];
                const isLastCol = itemIndex === effectiveColumns - 1;
                const isLastItemInRow = itemIndex === row.length - 1;
                const itemStyle = isLastCol ? dynamicStyles.itemContainer : dynamicStyles.itemWithMargin;
                const selfHandle = itemHandles[itemKey] ?? itemHandlesRef.current.get(itemKey);
                itemMetaRef.current.set(itemKey, {
                  isLastItemInRow,
                  isLastRow,
                  actualIndex,
                  rowIndex,
                });

                return (
                  <View key={itemKey} style={itemStyle}>
                    {renderItem({
                      item,
                      index: actualIndex,
                      itemKey,
                      hasTVPreferredFocus: resolvedPreferredFocusKey === itemKey,
                      onItemFocus: getOnItemFocus(itemKey),
                      onPressBeforeNavigate: getOnPressBeforeNavigate(itemKey),
                      registerRef: getRegisterRef(itemKey),
                      slotWidth: itemWidth,
                      cardWidth: resolvedCardWidth,
                      cardHeight: resolvedCardHeight,
                      nextFocusUp: rowIndex === 0 ? topRowNextFocusUp : undefined,
                      nextFocusDown: deviceType === "tv" && isLastRow ? selfHandle : undefined,
                      nextFocusLeft: itemIndex === 0 ? firstColNextFocusLeft : undefined,
                      nextFocusRight: deviceType === "tv" && isLastItemInRow ? selfHandle : undefined,
                    })}
                  </View>
                );
              })}
            </View>
          );
        })}
        {bottomSpacerHeight > 0 ? <View style={{ height: bottomSpacerHeight }} /> : null}
        {renderFooter()}
      </ScrollView>
      {deviceType !== "tv" && showScrollToTop && (
        <TouchableOpacity
          style={dynamicStyles.scrollToTopButton}
          onPress={scrollToTop}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="回到頂部"
        >
          {isMobile ? (
            <ChevronUp size={22} color={IOSTheme.colors.accent} strokeWidth={2.4} />
          ) : (
            <ThemedText>⬆️</ThemedText>
          )}
        </TouchableOpacity>
      )}
    </View>
  );
};

export default CustomScrollView;
