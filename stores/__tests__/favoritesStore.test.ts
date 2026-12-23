jest.mock("@/services/storage", () => ({
  FavoriteManager: {
    getAll: jest.fn(),
  },
}));

import { FavoriteManager } from "@/services/storage";
import useFavoritesStore from "../favoritesStore";

describe("favoritesStore A3", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useFavoritesStore.setState({ favorites: [], loading: false, error: null });
  });

  it("sorts favorites descending by save_time", async () => {
    (FavoriteManager.getAll as jest.Mock).mockResolvedValue({
      "s1+1": { title: "Older", cover: "", source_name: "S1", total_episodes: 1, search_title: "Older", year: "2020", save_time: 100 },
      "s1+2": { title: "Newest", cover: "", source_name: "S1", total_episodes: 1, search_title: "Newest", year: "2025", save_time: 500 },
      "s1+3": { title: "NoTime", cover: "", source_name: "S1", total_episodes: 1, search_title: "NoTime", year: "2019" },
    });

    await useFavoritesStore.getState().fetchFavorites();

    expect(useFavoritesStore.getState().favorites.map((f) => f.title)).toEqual([
      "Newest",
      "Older",
      "NoTime",
    ]);
  });

  it("does not flip loading=true during silent refresh and preserves list on error", async () => {
    const existing = [
      { key: "s1+1", title: "KeepMe", cover: "", source_name: "S1", total_episodes: 1, search_title: "KeepMe", year: "2024", save_time: 200 },
    ];
    useFavoritesStore.setState({ favorites: existing, loading: false, error: null });

    let loadingDuringFetch = false;
    (FavoriteManager.getAll as jest.Mock).mockImplementation(async () => {
      loadingDuringFetch = useFavoritesStore.getState().loading;
      throw new Error("network error");
    });

    await useFavoritesStore.getState().fetchFavorites({ silent: true });

    expect(loadingDuringFetch).toBe(false);
    expect(useFavoritesStore.getState().loading).toBe(false);
    expect(useFavoritesStore.getState().error).toBeNull();
    expect(useFavoritesStore.getState().favorites).toEqual(existing);
  });
});
