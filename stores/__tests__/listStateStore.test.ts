import { useListStateStore } from "../listStateStore";

describe("listStateStore", () => {
  beforeEach(() => {
    useListStateStore.setState({
      lists: {},
      searchSnapshot: { keyword: "", results: [] },
    });
  });

  it("returns default state for unknown listKey", () => {
    expect(useListStateStore.getState().getListState("home:unknown")).toEqual({
      scrollOffset: 0,
      focusedKey: null,
    });
  });

  it("persists scroll offset and focused key independently per list", () => {
    const store = useListStateStore.getState();
    store.saveScrollOffset("home:movie", 420);
    store.saveFocusedKey("home:movie", "douban+Inception");
    store.saveScrollOffset("favorites:list", 180);
    store.saveFocusedKey("favorites:list", "src1+42");

    expect(useListStateStore.getState().getListState("home:movie")).toEqual({
      scrollOffset: 420,
      focusedKey: "douban+Inception",
    });
    expect(useListStateStore.getState().getListState("favorites:list")).toEqual({
      scrollOffset: 180,
      focusedKey: "src1+42",
    });
  });

  it("clamps negative scroll offset to zero", () => {
    useListStateStore.getState().saveScrollOffset("search:results", -50);
    expect(useListStateStore.getState().getListState("search:results").scrollOffset).toBe(0);
  });

  it("saves and clears search snapshot", () => {
    useListStateStore.getState().saveSearchSnapshot("matrix", [{ id: "1", source: "s1" }]);
    expect(useListStateStore.getState().searchSnapshot.keyword).toBe("matrix");
    expect(useListStateStore.getState().searchSnapshot.results).toHaveLength(1);

    useListStateStore.getState().clearSearchSnapshot();
    expect(useListStateStore.getState().searchSnapshot).toEqual({ keyword: "", results: [] });
  });
});
