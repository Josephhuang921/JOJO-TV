import fs from "fs";
import path from "path";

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

import { UPDATE_CONFIG } from "@/constants/UpdateConfig";
import { LastPlaybackErrorManager, extractHostSafe } from "@/services/storage";

describe("JOJO v3 verification checks", () => {
  beforeEach(() => {
    mockStorage.clear();
  });

  it("disables automatic update check in UPDATE_CONFIG and removes auto-check call from _layout.tsx", () => {
    expect(UPDATE_CONFIG.AUTO_CHECK).toBe(false);

    const layoutPath = path.resolve(__dirname, "../../app/_layout.tsx");
    const layoutSource = fs.readFileSync(layoutPath, "utf8");
    expect(layoutSource).not.toContain("checkForUpdate");
  });

  it("extractHostSafe strips paths, queries, tokens, and userinfo", () => {
    expect(extractHostSafe("https://user:pass@cdn.example.com:8443/path/index.m3u8?token=secret123")).toBe(
      "cdn.example.com:8443"
    );
    expect(extractHostSafe("http://127.0.0.1:12346/adfilter/1/abc123.m3u8")).toBe("127.0.0.1:12346");
    expect(extractHostSafe("")).toBeUndefined();
    expect(extractHostSafe("not-a-url")).toBeUndefined();
  });

  it("persists, reads, and clears last playback error without storing full URL or token", async () => {
    expect(await LastPlaybackErrorManager.get()).toBeNull();

    await LastPlaybackErrorManager.save({
      stage: "video_error",
      message: "network 播放錯誤",
      source: "src1",
      episodeIndex: 2,
      rawUrl: "https://media.example.org/stream/ep2.m3u8?token=SUPER_SECRET_TOKEN",
      timestamp: 1700000000000,
    });

    const rawStored = mockStorage.get("mytv_last_playback_error") || "";
    expect(rawStored).not.toContain("SUPER_SECRET_TOKEN");
    expect(rawStored).not.toContain("/stream/ep2.m3u8");

    const loaded = await LastPlaybackErrorManager.get();
    expect(loaded).toEqual({
      timestamp: 1700000000000,
      stage: "video_error",
      message: "network 播放錯誤",
      source: "src1",
      episodeIndex: 2,
      host: "media.example.org",
    });

    await LastPlaybackErrorManager.clear();
    expect(await LastPlaybackErrorManager.get()).toBeNull();
  });
});
