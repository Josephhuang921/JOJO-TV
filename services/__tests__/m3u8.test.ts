import {
  getResolutionFromM3U8,
  getDurationFromM3U8,
  parseVodDurationFromM3u8,
  extractFirstVariantUrl,
  clearResolutionCache,
} from "../m3u8";
import { processPlaylistRecursive } from "../m3u8AdFilter";

describe("m3u8 resolution detection A5", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers();
    clearResolutionCache();
    global.fetch = jest.fn();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
  });

  it("supports m3u8 URLs with query strings", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720\n720.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080\n1080.m3u8\n",
    });

    const url = "https://cdn.example.com/master.m3u8?token=abc123&expires=9999";
    const res = await getResolutionFromM3U8(url);

    expect(res).toBe("1080p");
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("times out after 4s and returns null", async () => {
    (global.fetch as jest.Mock).mockImplementation((_url: string, init?: { signal?: AbortSignal }) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    const promise = getResolutionFromM3U8("https://slow.example.com/index.m3u8");
    jest.advanceTimersByTime(4000);
    const res = await promise;

    expect(res).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it("negative-caches failed lookups for 60s to avoid repeated fetches", async () => {
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 503,
      text: async () => "",
    });

    const url = "https://broken.example.com/playlist.m3u8?sig=xyz";
    expect(await getResolutionFromM3U8(url)).toBeNull();
    expect(await getResolutionFromM3U8(url)).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(1);

    // After 60s TTL expires, retries fetch
    jest.advanceTimersByTime(60 * 1000 + 1);
    expect(await getResolutionFromM3U8(url)).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it("does not negative-cache caller-initiated aborts", async () => {
    const controller = new AbortController();
    (global.fetch as jest.Mock).mockImplementation((_url: string, init?: { signal?: AbortSignal }) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    });

    const url = "https://cancel.example.com/index.m3u8";
    const promise = getResolutionFromM3U8(url, controller.signal);
    controller.abort();
    expect(await promise).toBeNull();
    expect(global.fetch).toHaveBeenCalledTimes(1);

    // Subsequent call without abort should fetch again
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => "#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1280x720\n720.m3u8\n",
    });
    expect(await getResolutionFromM3U8(url)).toBe("720p");
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  describe("v22 VOD duration parsing & master keptDuration", () => {
    it("sums #EXTINF durations for VOD playlists and ignores live sliding windows", () => {
      const vod = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXTINF:10.5,",
        "seg1.ts",
        "#EXTINF:12.0,",
        "seg2.ts",
        "#EXTINF:7.5,",
        "seg3.ts",
        "#EXT-X-ENDLIST",
      ].join("\n");
      expect(parseVodDurationFromM3u8(vod)).toBe(30000);

      const vodByType = [
        "#EXTM3U",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        "#EXTINF:60,",
        "seg1.ts",
      ].join("\n");
      expect(parseVodDurationFromM3u8(vodByType)).toBe(60000);

      const live = [
        "#EXTM3U",
        "#EXT-X-MEDIA-SEQUENCE:100",
        "#EXTINF:6.0,",
        "live1.ts",
        "#EXTINF:6.0,",
        "live2.ts",
      ].join("\n");
      expect(parseVodDurationFromM3u8(live)).toBeNull();
    });

    it("extracts and resolves first variant URL from master playlist", () => {
      const master = [
        "#EXTM3U",
        "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720",
        "variants/720/index.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080",
        "variants/1080/index.m3u8",
      ].join("\n");
      expect(extractFirstVariantUrl(master, "https://cdn.example.com/vod/master.m3u8")).toBe(
        "https://cdn.example.com/vod/variants/720/index.m3u8"
      );
    });

    it("getDurationFromM3U8 follows one master->variant hop and caches result", async () => {
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          url: "https://cdn.example.com/vod/master.m3u8",
          text: async () =>
            "#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1280x720\n720.m3u8\n",
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          url: "https://cdn.example.com/vod/720.m3u8",
          text: async () =>
            "#EXTM3U\n#EXTINF:100,\na.ts\n#EXTINF:150.5,\nb.ts\n#EXT-X-ENDLIST\n",
        });

      const url = "https://cdn.example.com/vod/master.m3u8";
      expect(await getDurationFromM3U8(url)).toBe(250500);
      expect(await getDurationFromM3U8(url)).toBe(250500);
      expect(global.fetch).toHaveBeenCalledTimes(2);
    });

    it("processPlaylistRecursive does not double keptDuration across multiple master variants", async () => {
      const master = [
        "#EXTM3U",
        "#EXT-X-STREAM-INF:RESOLUTION=1280x720",
        "720.m3u8",
        "#EXT-X-STREAM-INF:RESOLUTION=1920x1080",
        "1080.m3u8",
      ].join("\n");
      const media = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:100",
        "#EXTINF:120,",
        "main1.ts",
        "#EXTINF:120,",
        "main2.ts",
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = await processPlaylistRecursive("https://cdn.example.com/master.m3u8", {
        fetchText: async (u) => ({
          finalUrl: u,
          text: u.endsWith("master.m3u8") ? master : media,
        }),
        registerPlaylist: () => "http://127.0.0.1:12346/adfilter/1/token.m3u8",
      });

      expect(result.estimatedDurationSec).toBeCloseTo(240, 3);
      // Aggregated stats.keptDuration preserves the existing sum contract (240 + 240).
      expect(result.stats?.keptDuration).toBeCloseTo(480, 3);
    });
  });
});
