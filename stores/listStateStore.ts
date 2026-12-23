import { create } from "zustand";

export interface ListScrollState {
  scrollOffset: number;
  focusedKey: string | null;
}

interface SearchSnapshot {
  keyword: string;
  results: any[];
}

interface ListStateStore {
  lists: Record<string, ListScrollState>;
  searchSnapshot: SearchSnapshot;
  saveScrollOffset: (listKey: string, offset: number) => void;
  saveFocusedKey: (listKey: string, focusedKey: string | null) => void;
  saveListState: (listKey: string, partial: Partial<ListScrollState>) => void;
  getListState: (listKey: string) => ListScrollState;
  clearListState: (listKey: string) => void;
  saveSearchSnapshot: (keyword: string, results: any[]) => void;
  clearSearchSnapshot: () => void;
}

const DEFAULT_LIST_STATE: ListScrollState = {
  scrollOffset: 0,
  focusedKey: null,
};

export const useListStateStore = create<ListStateStore>((set, get) => ({
  lists: {},
  searchSnapshot: {
    keyword: "",
    results: [],
  },

  saveScrollOffset: (listKey, offset) =>
    set((state) => ({
      lists: {
        ...state.lists,
        [listKey]: {
          ...(state.lists[listKey] || DEFAULT_LIST_STATE),
          scrollOffset: Math.max(0, offset),
        },
      },
    })),

  saveFocusedKey: (listKey, focusedKey) =>
    set((state) => ({
      lists: {
        ...state.lists,
        [listKey]: {
          ...(state.lists[listKey] || DEFAULT_LIST_STATE),
          focusedKey,
        },
      },
    })),

  saveListState: (listKey, partial) =>
    set((state) => ({
      lists: {
        ...state.lists,
        [listKey]: {
          ...(state.lists[listKey] || DEFAULT_LIST_STATE),
          ...partial,
          scrollOffset:
            partial.scrollOffset !== undefined
              ? Math.max(0, partial.scrollOffset)
              : state.lists[listKey]?.scrollOffset ?? 0,
        },
      },
    })),

  getListState: (listKey) => get().lists[listKey] || DEFAULT_LIST_STATE,

  clearListState: (listKey) =>
    set((state) => {
      const next = { ...state.lists };
      delete next[listKey];
      return { lists: next };
    }),

  saveSearchSnapshot: (keyword, results) =>
    set({
      searchSnapshot: { keyword, results },
    }),

  clearSearchSnapshot: () =>
    set({
      searchSnapshot: { keyword: "", results: [] },
    }),
}));

export default useListStateStore;
