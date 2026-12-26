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
    baseURL: "",
    setBaseUrl: jest.fn(function (this: any, url: string) {
      this.baseURL = url;
    }),
    getServerConfig: jest.fn(async () => null),
  },
}));

import AsyncStorage from "@react-native-async-storage/async-storage";
import { api } from "@/services/api";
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

describe("settingsStore v17/v19 sourceHealthSortingEnabled & legacy movieHeavenStripEnabled auto-disable", () => {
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
    expect((useSettingsStore.getState() as any).setMovieHeavenStripEnabled).toBeUndefined();
  });

  it("persists setSourceHealthSortingEnabled immediately", async () => {
    useSettingsStore.getState().setSourceHealthSortingEnabled(false);
    await Promise.resolve();
    await Promise.resolve();

    let persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.sourceHealthSortingEnabled).toBe(false);

    // Reload verifies persistence
    useSettingsStore.setState({ sourceHealthSortingEnabled: true });
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().sourceHealthSortingEnabled).toBe(false);

    useSettingsStore.getState().setSourceHealthSortingEnabled(true);
    await Promise.resolve();
    await Promise.resolve();

    persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.sourceHealthSortingEnabled).toBe(true);
  });

  it("auto-disables legacy movieHeavenStripEnabled=true on SettingsManager.get and loadSettings and writes back false without clobbering adFilterEnabled", async () => {
    // Simulate upgraded user (v17/v18) who had opted into adFilter AND enabled movieHeavenStripEnabled
    mockStorage.set(
      "mytv_settings",
      JSON.stringify({
        apiBaseUrl: "https://luna.example.com",
        adFilterEnabled: true,
        adFilterV3OptIn: true,
        sourceHealthSortingEnabled: false,
        movieHeavenStripEnabled: true,
      })
    );

    const loaded = await SettingsManager.get();
    expect(loaded.movieHeavenStripEnabled).toBe(false);
    expect(loaded.adFilterEnabled).toBe(true);
    expect(loaded.adFilterV3OptIn).toBe(true);
    expect(loaded.sourceHealthSortingEnabled).toBe(false);
    expect(loaded.apiBaseUrl).toBe("https://luna.example.com");

    const persistedAfterGet = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persistedAfterGet.movieHeavenStripEnabled).toBe(false);
    expect(persistedAfterGet.adFilterEnabled).toBe(true);
    expect(persistedAfterGet.adFilterV3OptIn).toBe(true);

    // Also verify loadSettings path with legacy true in storage and stale true in store memory
    mockStorage.set(
      "mytv_settings",
      JSON.stringify({
        apiBaseUrl: "https://luna.example.com",
        adFilterEnabled: true,
        adFilterV3OptIn: true,
        movieHeavenStripEnabled: true,
      })
    );
    useSettingsStore.setState({ movieHeavenStripEnabled: true });

    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().movieHeavenStripEnabled).toBe(false);
    expect(useSettingsStore.getState().adFilterEnabled).toBe(true);

    const persistedAfterLoad = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persistedAfterLoad.movieHeavenStripEnabled).toBe(false);
    expect(persistedAfterLoad.adFilterEnabled).toBe(true);
  });

  it("forces movieHeavenStripEnabled=false even when legacy v1/v2 adFilter migration also triggers or save attempts true", async () => {
    mockStorage.set(
      "mytv_settings",
      JSON.stringify({
        apiBaseUrl: "https://luna.example.com",
        adFilterEnabled: true,
        movieHeavenStripEnabled: true,
      })
    );

    const loaded = await SettingsManager.get();
    expect(loaded.adFilterEnabled).toBe(false);
    expect(loaded.adFilterV3OptIn).toBe(false);
    expect(loaded.movieHeavenStripEnabled).toBe(false);

    const persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.adFilterEnabled).toBe(false);
    expect(persisted.movieHeavenStripEnabled).toBe(false);

    // Direct save attempt with movieHeavenStripEnabled: true must still write false
    await SettingsManager.save({ movieHeavenStripEnabled: true });
    const afterDirectSave = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(afterDirectSave.movieHeavenStripEnabled).toBe(false);

    // saveSettings must also force false even if memory state was manually mutated
    useSettingsStore.setState({ movieHeavenStripEnabled: true });
    await useSettingsStore.getState().saveSettings();
    expect(useSettingsStore.getState().movieHeavenStripEnabled).toBe(false);
    const afterStoreSave = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(afterStoreSave.movieHeavenStripEnabled).toBe(false);
  });
});

describe("settingsStore & SettingsManager v18 concurrency, safety, generation & defaults (item 15)", () => {
  beforeEach(() => {
    mockStorage.clear();
    jest.clearAllMocks();
    api.setBaseUrl("");
    useSettingsStore.setState({
      apiBaseUrl: "",
      m3uUrl: "",
      remoteInputEnabled: false,
      adFilterEnabled: false,
      adFilterV3OptIn: false,
      sourceHealthSortingEnabled: true,
      movieHeavenStripEnabled: false,
      serverConfig: null,
      serverConfigError: null,
      serverConfigUrl: null,
      isLoadingServerConfig: false,
    });
  });

  it("serializes concurrent SettingsManager.save calls without clobbering fields and preserves call order", async () => {
    mockStorage.set(
      "mytv_settings",
      JSON.stringify({ apiBaseUrl: "https://luna.example.com", m3uUrl: "https://iptv.example.com/a.m3u" })
    );

    const origGetItem = AsyncStorage.getItem as jest.Mock;
    const baseImpl = origGetItem.getMockImplementation();
    // Simulate variable async latency on getItem so naive parallel saves would race and overwrite
    let callIdx = 0;
    origGetItem.mockImplementation(async (key: string) => {
      const delay = callIdx++ === 0 ? 15 : 1;
      await new Promise((r) => setTimeout(r, delay));
      return mockStorage.get(key) ?? null;
    });

    try {
      await Promise.all([
        SettingsManager.save({ adFilterEnabled: true, adFilterV3OptIn: true }),
        SettingsManager.save({ sourceHealthSortingEnabled: false }),
        SettingsManager.save({ remoteInputEnabled: true }),
        SettingsManager.save({ m3uUrl: "https://iptv.example.com/first.m3u" }),
        SettingsManager.save({ m3uUrl: "https://iptv.example.com/second.m3u" }),
      ]);
    } finally {
      if (baseImpl) origGetItem.mockImplementation(baseImpl);
    }

    const persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.apiBaseUrl).toBe("https://luna.example.com");
    expect(persisted.adFilterEnabled).toBe(true);
    expect(persisted.sourceHealthSortingEnabled).toBe(false);
    expect(persisted.remoteInputEnabled).toBe(true);
    expect(persisted.movieHeavenStripEnabled).toBe(false);
    // Strict call order preserved
    expect(persisted.m3uUrl).toBe("https://iptv.example.com/second.m3u");
  });

  it("aborts SettingsManager.save without overwriting storage when reading existing settings fails", async () => {
    mockStorage.set(
      "mytv_settings",
      JSON.stringify({ apiBaseUrl: "https://precious.example.com" })
    );

    // Case 1: AsyncStorage.getItem throws I/O error
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error("SQLite busy"));
    const setItemCallsBefore = (AsyncStorage.setItem as jest.Mock).mock.calls.length;

    await expect(SettingsManager.save({ adFilterEnabled: true })).rejects.toThrow("SQLite busy");
    expect((AsyncStorage.setItem as jest.Mock).mock.calls.length).toBe(setItemCallsBefore);
    expect(JSON.parse(mockStorage.get("mytv_settings") || "{}").apiBaseUrl).toBe(
      "https://precious.example.com"
    );

    // Subsequent save after transient failure still works (queue not poisoned)
    await expect(
      SettingsManager.save({ remoteInputEnabled: true })
    ).resolves.toBeUndefined();
    const afterRecovery = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(afterRecovery.apiBaseUrl).toBe("https://precious.example.com");
    expect(afterRecovery.remoteInputEnabled).toBe(true);
    expect(afterRecovery.movieHeavenStripEnabled).toBe(false);

    // Case 2: Corrupted JSON in storage -> save aborts without overwriting
    mockStorage.set("mytv_settings", "{corrupted_json");
    const callsBeforeCorrupt = (AsyncStorage.setItem as jest.Mock).mock.calls.length;
    await expect(SettingsManager.save({ adFilterEnabled: false })).rejects.toThrow();
    expect((AsyncStorage.setItem as jest.Mock).mock.calls.length).toBe(callsBeforeCorrupt);
    expect(mockStorage.get("mytv_settings")).toBe("{corrupted_json");
  });

  it("guards fetchServerConfig with generation counter so stale slow responses do not overwrite newer config", async () => {
    let resolveFirst!: (val: any) => void;
    let resolveSecond!: (val: any) => void;

    (api.getServerConfig as jest.Mock)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );

    api.setBaseUrl("https://old.example.com");
    const p1 = useSettingsStore.getState().fetchServerConfig();

    api.setBaseUrl("https://new.example.com");
    const p2 = useSettingsStore.getState().fetchServerConfig();

    // Newer request finishes first
    resolveSecond({ SiteName: "NewSite", StorageType: "localstorage" });
    await p2;
    expect(useSettingsStore.getState().serverConfig?.SiteName).toBe("NewSite");
    expect(useSettingsStore.getState().serverConfigUrl).toBe("https://new.example.com");
    expect(useSettingsStore.getState().isLoadingServerConfig).toBe(false);

    // Older slow request finishes late -> MUST NOT overwrite NewSite!
    resolveFirst({ SiteName: "StaleOldSite", StorageType: "redis" });
    await p1;
    expect(useSettingsStore.getState().serverConfig?.SiteName).toBe("NewSite");
    expect(useSettingsStore.getState().serverConfigUrl).toBe("https://new.example.com");
  });

  it("keeps empty apiBaseUrl empty without prepending https:// and clears serverConfig", async () => {
    useSettingsStore.setState({
      apiBaseUrl: "   ",
      serverConfig: { SiteName: "Prev", StorageType: "localstorage" } as any,
      serverConfigUrl: "https://prev.example.com",
    });

    await useSettingsStore.getState().saveSettings();

    expect(useSettingsStore.getState().apiBaseUrl).toBe("");
    expect(useSettingsStore.getState().serverConfig).toBeNull();
    expect(useSettingsStore.getState().serverConfigUrl).toBeNull();
    expect(api.getServerConfig).not.toHaveBeenCalled();

    const persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.apiBaseUrl).toBe("");
  });

  it("unifies remoteInputEnabled default to false in both SettingsManager and settingsStore", async () => {
    const fresh = await SettingsManager.get();
    expect(fresh.remoteInputEnabled).toBe(false);

    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().remoteInputEnabled).toBe(false);

    // Explicit opt-in persists as true
    await SettingsManager.save({ remoteInputEnabled: true });
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().remoteInputEnabled).toBe(true);
  });
});

describe("settingsStore playbackEngine default & persistence (v28)", () => {
  beforeEach(() => {
    mockStorage.clear();
    useSettingsStore.setState({
      apiBaseUrl: "",
      m3uUrl: "",
      remoteInputEnabled: false,
      adFilterEnabled: false,
      adFilterV3OptIn: false,
      playbackEngine: "legacy",
    });
  });

  it("defaults playbackEngine to legacy on fresh install, legacy settings, and invalid values", async () => {
    const fresh = await SettingsManager.get();
    expect(fresh.playbackEngine).toBe("legacy");

    mockStorage.set("mytv_settings", JSON.stringify({ apiBaseUrl: "http://example.local" }));
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().playbackEngine).toBe("legacy");

    mockStorage.set(
      "mytv_settings",
      JSON.stringify({ apiBaseUrl: "http://example.local", playbackEngine: "invalid" })
    );
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().playbackEngine).toBe("legacy");
  });

  it("persists setPlaybackEngine immediately and across save/reload", async () => {
    useSettingsStore.getState().setPlaybackEngine("native");
    await Promise.resolve();
    await Promise.resolve();

    let persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.playbackEngine).toBe("native");

    useSettingsStore.setState({ playbackEngine: "legacy" });
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().playbackEngine).toBe("native");

    useSettingsStore.getState().setPlaybackEngine("legacy");
    await useSettingsStore.getState().saveSettings();
    useSettingsStore.setState({ playbackEngine: "native" });
    await useSettingsStore.getState().loadSettings();
    expect(useSettingsStore.getState().playbackEngine).toBe("legacy");

    persisted = JSON.parse(mockStorage.get("mytv_settings") || "{}");
    expect(persisted.playbackEngine).toBe("legacy");
  });
});
