const mockStorage = new Map<string, string>();

jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      mockStorage.set(key, value);
    }),
    removeItem: jest.fn(async (key: string) => {
      mockStorage.delete(key);
    }),
  },
}));

jest.mock("@/services/api", () => ({
  api: {
    setBaseUrl: jest.fn(),
    getServerConfig: jest.fn(async () => null),
  },
}));

import { SettingsManager } from "@/services/storage";
import { useSettingsStore } from "../settingsStore";

describe("settingsStore adFilterEnabled v3 default & migration", () => {
  beforeEach(() => {
    mockStorage.clear();
    useSettingsStore.setState({
      apiBaseUrl: "",
      m3uUrl: "",
      remoteInputEnabled: false,
      adFilterEnabled: true,
      adFilterV3OptIn: false,
    });
  });

  it("defaults adFilterEnabled to false on fresh install and migrates legacy v1/v2 true to false", async () => {
    const fresh = await SettingsManager.get();
    expect(fresh.adFilterEnabled).toBe(false);
    expect(fresh.adFilterV3OptIn).toBe(false);

    // Simulate v1/v2 saved settings where adFilterEnabled was true without adFilterV3OptIn
    mockStorage.set(
      "mytv_settings",
      JSON.stringify({ apiBaseUrl: "http://example.local", remoteInputEnabled: true, adFilterEnabled: true })
    );
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().adFilterEnabled).toBe(false);
    expect(useSettingsStore.getState().adFilterV3OptIn).toBe(false);

    // Verify migration wrote back false so subsequent loads stay closed
    const persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.adFilterEnabled).toBe(false);
    expect(persisted.adFilterV3OptIn).toBe(false);
  });

  it("persists manual v3 opt-in (adFilterEnabled=true + adFilterV3OptIn=true) across save and reload", async () => {
    useSettingsStore.getState().setApiBaseUrl("http://example.local:3000");
    useSettingsStore.getState().setAdFilterEnabled(true);
    await useSettingsStore.getState().saveSettings();

    // Reset in-memory state and reload from storage
    useSettingsStore.setState({ adFilterEnabled: false, adFilterV3OptIn: false });
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().adFilterEnabled).toBe(true);
    expect(useSettingsStore.getState().adFilterV3OptIn).toBe(true);

    // Turning it back off stays off
    useSettingsStore.getState().setAdFilterEnabled(false);
    await useSettingsStore.getState().saveSettings();
    useSettingsStore.setState({ adFilterEnabled: true, adFilterV3OptIn: true });
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().adFilterEnabled).toBe(false);
    expect(useSettingsStore.getState().adFilterV3OptIn).toBe(false);
  });

  it("persists setAdFilterEnabled immediately without calling saveSettings", async () => {
    useSettingsStore.getState().setAdFilterEnabled(true);
    await Promise.resolve();
    await Promise.resolve();

    let persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.adFilterEnabled).toBe(true);
    expect(persisted.adFilterV3OptIn).toBe(true);

    useSettingsStore.getState().setAdFilterEnabled(false);
    await Promise.resolve();
    await Promise.resolve();

    persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.adFilterEnabled).toBe(false);
    expect(persisted.adFilterV3OptIn).toBe(false);
  });
});

describe("settingsStore audioVolumeMode default & persistence", () => {
  beforeEach(() => {
    mockStorage.clear();
    useSettingsStore.setState({
      apiBaseUrl: "",
      m3uUrl: "",
      remoteInputEnabled: false,
      adFilterEnabled: false,
      adFilterV3OptIn: false,
      audioVolumeMode: "standard",
    });
  });

  it("defaults audioVolumeMode to standard on fresh install, legacy settings, and invalid values", async () => {
    const fresh = await SettingsManager.get();
    expect(fresh.audioVolumeMode).toBe("standard");

    mockStorage.set(
      "mytv_settings",
      JSON.stringify({ apiBaseUrl: "http://example.local", remoteInputEnabled: true })
    );
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().audioVolumeMode).toBe("standard");

    mockStorage.set(
      "mytv_settings",
      JSON.stringify({ apiBaseUrl: "http://example.local", audioVolumeMode: "invalid" })
    );
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().audioVolumeMode).toBe("standard");
  });

  it("persists off / strong / standard across save and reload", async () => {
    useSettingsStore.getState().setApiBaseUrl("http://example.local:3000");

    for (const mode of ["off", "strong", "standard"] as const) {
      useSettingsStore.getState().setAudioVolumeMode(mode);
      await useSettingsStore.getState().saveSettings();

      useSettingsStore.setState({ audioVolumeMode: mode === "off" ? "strong" : "off" });
      await useSettingsStore.getState().loadSettings();
      expect(useSettingsStore.getState().audioVolumeMode).toBe(mode);
    }
  });

  it("stores runtime audioVolumeEffectStatus in memory without persisting it", async () => {
    useSettingsStore.getState().setAudioVolumeEffectStatus("dynamics+loudness");
    expect(useSettingsStore.getState().audioVolumeEffectStatus).toBe("dynamics+loudness");

    useSettingsStore.getState().setAudioVolumeEffectStatus(null);
    expect(useSettingsStore.getState().audioVolumeEffectStatus).toBeNull();
  });
});

describe("settingsStore v17 sourceHealthSortingEnabled & movieHeavenStripEnabled", () => {
  beforeEach(() => {
    mockStorage.clear();
    useSettingsStore.setState({
      apiBaseUrl: "",
      m3uUrl: "",
      remoteInputEnabled: false,
      adFilterEnabled: false,
      adFilterV3OptIn: false,
      sourceHealthSortingEnabled: true,
      movieHeavenStripEnabled: false,
    });
  });

  it("defaults sourceHealthSortingEnabled to true and movieHeavenStripEnabled to false", async () => {
    const fresh = await SettingsManager.get();
    expect(fresh.sourceHealthSortingEnabled).toBe(true);
    expect(fresh.movieHeavenStripEnabled).toBe(false);

    mockStorage.set("mytv_settings", JSON.stringify({ apiBaseUrl: "http://example.local" }));
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().sourceHealthSortingEnabled).toBe(true);
    expect(useSettingsStore.getState().movieHeavenStripEnabled).toBe(false);
  });

  it("persists setSourceHealthSortingEnabled and setMovieHeavenStripEnabled immediately", async () => {
    useSettingsStore.getState().setSourceHealthSortingEnabled(false);
    await Promise.resolve();
    await Promise.resolve();
    useSettingsStore.getState().setMovieHeavenStripEnabled(true);
    await Promise.resolve();
    await Promise.resolve();

    let persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.sourceHealthSortingEnabled).toBe(false);
    expect(persisted.movieHeavenStripEnabled).toBe(true);

    // Reload verifies persistence
    useSettingsStore.setState({ sourceHealthSortingEnabled: true, movieHeavenStripEnabled: false });
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().sourceHealthSortingEnabled).toBe(false);
    expect(useSettingsStore.getState().movieHeavenStripEnabled).toBe(true);

    useSettingsStore.getState().setSourceHealthSortingEnabled(true);
    await Promise.resolve();
    await Promise.resolve();
    useSettingsStore.getState().setMovieHeavenStripEnabled(false);
    await Promise.resolve();
    await Promise.resolve();

    persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.sourceHealthSortingEnabled).toBe(true);
    expect(persisted.movieHeavenStripEnabled).toBe(false);
  });
});
