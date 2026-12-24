jest.mock("react-native-tcp-socket", () => ({
  __esModule: true,
  default: {
    createServer: jest.fn(() => ({
      listen: jest.fn((_opts: any, cb: () => void) => cb()),
      on: jest.fn(),
      close: jest.fn(),
    })),
  },
}));

jest.mock("@react-native-community/netinfo", () => ({
  __esModule: true,
  default: {
    fetch: jest.fn(async () => ({ type: "wifi", details: { ipAddress: "127.0.0.1" } })),
  },
}));

import {
  AdFilterPlaylistStore,
  DEFAULT_RESOLVE_TIMEOUT_MS,
  DEFAULT_SELF_CHECK_TIMEOUT_MS,
  MAX_PLAYLIST_FETCH_BYTES,
  PlaylistSizeLimitError,
  computeRetryBackoffMs,
  constantTimeEqual,
  defaultSelfCheckLocalPlaylist,
  parseAdFilterRequestPath,
  readResponseTextWithLimit,
  adFilterService,
} from "../adFilterService";
import { sharedTcpHttpServer } from "../tcpHttpServer";

describe("adFilterService", () => {
  afterEach(() => {
    adFilterService.clearCache();
    jest.restoreAllMocks();
  });

  it("compares tokens in constant time helper", () => {
    expect(constantTimeEqual("abcdef1234", "abcdef1234")).toBe(true);
    expect(constantTimeEqual("abcdef1234", "abcdef1235")).toBe(false);
    expect(constantTimeEqual("short", "longer")).toBe(false);
  });

  it("parses strict /adfilter/<id>/<token>.m3u8 paths and rejects arbitrary URLs", () => {
    expect(parseAdFilterRequestPath("/adfilter/1-abc12345/0123456789abcdef0123456789abcdef.m3u8")).toEqual({
      id: "1-abc12345",
      token: "0123456789abcdef0123456789abcdef",
    });
    expect(parseAdFilterRequestPath("/adfilter/../../etc/passwd")).toBeNull();
    expect(parseAdFilterRequestPath("/m3u8?url=https://evil.example.com")).toBeNull();
    expect(parseAdFilterRequestPath("/adfilter/1-abc/short.m3u8")).toBeNull();
  });

  it("evicts oldest entries when cache exceeds maxEntries", () => {
    const store = new AdFilterPlaylistStore(2, 60_000);
    const first = store.put("#EXTM3U\nfirst\n");
    const second = store.put("#EXTM3U\nsecond\n");
    const third = store.put("#EXTM3U\nthird\n");

    expect(store.size()).toBe(2);
    expect(store.get(first.id, first.token)).toBeNull();
    expect(store.get(second.id, second.token)).toBe("#EXTM3U\nsecond\n");
    expect(store.get(third.id, third.token)).toBe("#EXTM3U\nthird\n");
  });

  it("serves stored playlists only to loopback with valid token", async () => {
    const playlistWithAd = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:10",
      "#EXT-X-PLAYLIST-TYPE:VOD",
      ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i}.ts`),
      "#EXT-X-DISCONTINUITY",
      "#EXTINF:10.0,\nad/a0.ts",
      "#EXT-X-DISCONTINUITY",
      ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i + 15}.ts`),
      "#EXT-X-ENDLIST",
    ].join("\n");

    const fetchSpy = jest.spyOn(global, "fetch" as any).mockResolvedValue({
      ok: true,
      status: 200,
      url: "https://cdn.example.com/v1/index.m3u8",
      text: async () => playlistWithAd,
    });

    const result = await adFilterService.resolvePlayableUrl(
      "https://cdn.example.com/v1/index.m3u8",
      { enabled: true, selfCheck: async () => true }
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(result.filtered).toBe(true);
    expect(result.url).toMatch(/^http:\/\/127\.0\.0\.1:12346\/adfilter\/.+\.m3u8$/);

    const pathOnly = result.url.replace(/^http:\/\/127\.0\.0\.1:12346/, "");

    // Valid loopback GET
    const okResp = adFilterService.handleRequest({
      method: "GET",
      url: pathOnly,
      headers: {},
      body: "",
      remoteAddress: "127.0.0.1",
    });
    expect(okResp.statusCode).toBe(200);
    expect(okResp.headers["Content-Type"]).toContain("mpegurl");
    expect(okResp.body).not.toContain("ad/a0.ts");

    // Valid loopback HEAD
    const headResp = adFilterService.handleRequest({
      method: "HEAD",
      url: pathOnly,
      headers: {},
      body: "",
      remoteAddress: "::ffff:127.0.0.1",
    });
    expect(headResp.statusCode).toBe(200);
    expect(headResp.headOnly).toBe(true);

    // Non-loopback rejected
    const lanResp = adFilterService.handleRequest({
      method: "GET",
      url: pathOnly,
      headers: {},
      body: "",
      remoteAddress: "192.168.1.50",
    });
    expect(lanResp.statusCode).toBe(403);

    // Wrong token rejected
    const badTokenPath = pathOnly.replace(/[0-9a-f]{32}\.m3u8$/, "0".repeat(32) + ".m3u8");
    const badResp = adFilterService.handleRequest({
      method: "GET",
      url: badTokenPath,
      headers: {},
      body: "",
      remoteAddress: "127.0.0.1",
    });
    expect(badResp.statusCode).toBe(403);

    // Disallowed HTTP method
    const postResp = adFilterService.handleRequest({
      method: "POST",
      url: pathOnly,
      headers: {},
      body: "",
      remoteAddress: "127.0.0.1",
    });
    expect(postResp.statusCode).toBe(405);
  });

  it("falls back to original URL when disabled, non-m3u8, or fetch fails", async () => {
    const rawUrl = "https://cdn.example.com/movie/index.m3u8";
    const mp4Url = "https://cdn.example.com/movie/video.mp4";

    expect((await adFilterService.resolvePlayableUrl(rawUrl, { enabled: false })).url).toBe(rawUrl);
    expect((await adFilterService.resolvePlayableUrl(mp4Url, { enabled: true })).url).toBe(mp4Url);

    jest.spyOn(global, "fetch" as any).mockRejectedValue(new Error("Network down"));
    const failed = await adFilterService.resolvePlayableUrl(rawUrl, { enabled: true });
    expect(failed.filtered).toBe(false);
    expect(failed.reason).toBe("error");
    expect(failed.url).toBe(rawUrl);
  });

  it("hard-times out when startLocal hangs forever and falls back to original URL", async () => {
    const rawUrl = "https://cdn.example.com/movie/index.m3u8";
    jest.spyOn(sharedTcpHttpServer, "startLocal").mockImplementation(
      () => new Promise<string>(() => {}) // never settles
    );

    const res = await adFilterService.resolvePlayableUrl(rawUrl, {
      enabled: true,
      timeoutMs: 40,
    });
    expect(res).toEqual({ url: rawUrl, filtered: false, reason: "timeout" });
  });

  it("hard-times out when fetch hangs forever and falls back to original URL", async () => {
    const rawUrl = "https://cdn.example.com/movie/index.m3u8";
    jest.spyOn(global, "fetch" as any).mockImplementation(
      () => new Promise(() => {}) // never settles
    );

    const res = await adFilterService.resolvePlayableUrl(rawUrl, {
      enabled: true,
      timeoutMs: 40,
    });
    expect(res).toEqual({ url: rawUrl, filtered: false, reason: "timeout" });
  });

  it("falls back to original URL when local playlist self-check fails", async () => {
    const rawUrl = "https://cdn.example.com/v1/index.m3u8";
    const playlistWithAd = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:10",
      "#EXT-X-PLAYLIST-TYPE:VOD",
      ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i}.ts`),
      "#EXT-X-DISCONTINUITY",
      "#EXTINF:10.0,\nad/a0.ts",
      "#EXT-X-DISCONTINUITY",
      ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i + 15}.ts`),
      "#EXT-X-ENDLIST",
    ].join("\n");

    jest.spyOn(global, "fetch" as any).mockResolvedValue({
      ok: true,
      status: 200,
      url: rawUrl,
      text: async () => playlistWithAd,
    });

    const selfCheck = jest.fn(async () => false);
    const res = await adFilterService.resolvePlayableUrl(rawUrl, {
      enabled: true,
      selfCheck,
    });
    expect(selfCheck).toHaveBeenCalledTimes(2);
    expect(res.filtered).toBe(false);
    expect(res.reason).toBe("self_check_failed");
    expect(res.url).toBe(rawUrl);
  });

  it("uses updated timeout constants and sends mpegurl Accept header", async () => {
    expect(DEFAULT_RESOLVE_TIMEOUT_MS).toBe(12000);
    expect(DEFAULT_SELF_CHECK_TIMEOUT_MS).toBe(3000);

    const rawUrl = "https://cdn.example.com/v1/index.m3u8";
    const fetchSpy = jest.spyOn(global, "fetch" as any).mockResolvedValue({
      ok: true,
      status: 200,
      url: rawUrl,
      text: async () => "#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:10,\nmain/s0.ts\n#EXT-X-ENDLIST\n",
    });

    const res = await adFilterService.resolvePlayableUrl(rawUrl, { enabled: true });
    expect(res.reason).toBe("unchanged");
    expect(fetchSpy).toHaveBeenCalledWith(
      rawUrl,
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: "application/vnd.apple.mpegurl,*/*",
        }),
      })
    );
  });

  it("does not retry HTTP 404 and reports reason=http_404", async () => {
    const rawUrl = "https://cdn.example.com/missing/index.m3u8";
    const fetchSpy = jest.spyOn(global, "fetch" as any).mockResolvedValue({
      ok: false,
      status: 404,
      url: rawUrl,
      text: async () => "Not Found",
    });

    const res = await adFilterService.resolvePlayableUrl(rawUrl, { enabled: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(res).toEqual({ url: rawUrl, filtered: false, reason: "http_404" });
  });

  it("retries once on HTTP 5xx and succeeds if second attempt recovers", async () => {
    const rawUrl = "https://cdn.example.com/flaky/index.m3u8";
    const playlistWithAd = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:10",
      "#EXT-X-PLAYLIST-TYPE:VOD",
      ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i}.ts`),
      "#EXT-X-DISCONTINUITY",
      "#EXTINF:10.0,\nad/a0.ts",
      "#EXT-X-DISCONTINUITY",
      ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i + 15}.ts`),
      "#EXT-X-ENDLIST",
    ].join("\n");

    const fetchSpy = jest
      .spyOn(global, "fetch" as any)
      .mockResolvedValueOnce({ ok: false, status: 503, url: rawUrl, text: async () => "Busy" })
      .mockResolvedValueOnce({ ok: true, status: 200, url: rawUrl, text: async () => playlistWithAd });

    const res = await adFilterService.resolvePlayableUrl(rawUrl, {
      enabled: true,
      selfCheck: async () => true,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(res.filtered).toBe(true);
    expect(res.stats?.removedBlocks).toBe(1);
  });

  it("retries self-check once and succeeds when second check returns true", async () => {
    const rawUrl = "https://cdn.example.com/v1/index.m3u8";
    const playlistWithAd = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:10",
      "#EXT-X-PLAYLIST-TYPE:VOD",
      ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i}.ts`),
      "#EXT-X-DISCONTINUITY",
      "#EXTINF:10.0,\nad/a0.ts",
      "#EXT-X-DISCONTINUITY",
      ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i + 15}.ts`),
      "#EXT-X-ENDLIST",
    ].join("\n");

    jest.spyOn(global, "fetch" as any).mockResolvedValue({
      ok: true,
      status: 200,
      url: rawUrl,
      text: async () => playlistWithAd,
    });

    const selfCheck = jest
      .fn<Promise<boolean>, [string, number]>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    const res = await adFilterService.resolvePlayableUrl(rawUrl, {
      enabled: true,
      selfCheck,
    });
    expect(selfCheck).toHaveBeenCalledTimes(2);
    expect(res.filtered).toBe(true);
  });

  it("defaultSelfCheckLocalPlaylist requires HTTP 200 and #EXTM3U header", async () => {
    const fetchSpy = jest.spyOn(global, "fetch" as any);

    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => "#EXTM3U\n#EXT-X-ENDLIST\n",
    });
    expect(await defaultSelfCheckLocalPlaylist("http://127.0.0.1:12346/adfilter/a/b.m3u8", 500)).toBe(true);

    fetchSpy.mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () => "Forbidden",
    });
    expect(await defaultSelfCheckLocalPlaylist("http://127.0.0.1:12346/adfilter/a/b.m3u8", 500)).toBe(false);

    fetchSpy.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => "not a playlist",
    });
    expect(await defaultSelfCheckLocalPlaylist("http://127.0.0.1:12346/adfilter/a/b.m3u8", 500)).toBe(false);
  });

  describe("v18 hardening: sliding TTL, LRU, pinning, size limit, late timeout guard, retry backoff", () => {
    it("refreshes sliding TTL and LRU order on get()", () => {
      let now = 1_000_000;
      jest.spyOn(Date, "now").mockImplementation(() => now);

      const store = new AdFilterPlaylistStore(2, 10_000);
      const a = store.put("#EXTM3U\nA\n");
      now += 6_000;
      const b = store.put("#EXTM3U\nB\n");

      // Touch A at t=6s -> A becomes MRU and its sliding TTL extends to t=16s
      expect(store.get(a.id, a.token)).toBe("#EXTM3U\nA\n");

      // Putting C evicts LRU entry B (NOT A!)
      const c = store.put("#EXTM3U\nC\n");
      expect(store.get(b.id, b.token)).toBeNull();
      expect(store.get(a.id, a.token)).toBe("#EXTM3U\nA\n");
      expect(store.get(c.id, c.token)).toBe("#EXTM3U\nC\n");

      // Advance to t=14s (> initial 10s TTL of A, but < 10s since A was touched at t=6s)
      now = 1_014_000;
      expect(store.get(a.id, a.token)).toBe("#EXTM3U\nA\n");

      // Advance >10s without touching -> expires
      now += 11_000;
      expect(store.get(a.id, a.token)).toBeNull();
    });

    it("pins active playback entries so they are never evicted or expired while pinned", () => {
      let now = 2_000_000;
      jest.spyOn(Date, "now").mockImplementation(() => now);

      const store = new AdFilterPlaylistStore(2, 5_000);
      const pinned = store.put("#EXTM3U\npinned\n");
      store.pin(pinned.id);

      const other1 = store.put("#EXTM3U\nother1\n");
      const other2 = store.put("#EXTM3U\nother2\n");
      // other1 evicted, pinned kept!
      expect(store.get(pinned.id, pinned.token)).toBe("#EXTM3U\npinned\n");
      expect(store.get(other1.id, other1.token)).toBeNull();
      expect(store.get(other2.id, other2.token)).toBe("#EXTM3U\nother2\n");

      // Advance far past TTL -> pinned survives, unpinned expires
      now += 60_000;
      store.prune();
      expect(store.get(pinned.id, pinned.token)).toBe("#EXTM3U\npinned\n");
      expect(store.get(other2.id, other2.token)).toBeNull();

      // After unpin + TTL elapsed -> expires normally
      store.unpin(pinned.id);
      now += 10_000;
      expect(store.get(pinned.id, pinned.token)).toBeNull();
    });

    it("pins master and child playlists together via setActivePlaybackUrl", async () => {
      const masterUrl = "https://cdn.example.com/pin/master.m3u8";
      const masterText = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nchild.m3u8\n";
      const childText = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i}.ts`),
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:10.0,\nad/a0.ts",
        "#EXT-X-DISCONTINUITY",
        ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i + 15}.ts`),
        "#EXT-X-ENDLIST",
      ].join("\n");

      jest.spyOn(global, "fetch" as any).mockImplementation(async (rawUrl: unknown) => {
        const url = String(rawUrl);
        return {
          ok: true,
          status: 200,
          url,
          text: async () => (url.endsWith("master.m3u8") ? masterText : childText),
        };
      });

      const res = await adFilterService.resolvePlayableUrl(masterUrl, {
        enabled: true,
        selfCheck: async () => true,
      });
      expect(res.filtered).toBe(true);
      expect(adFilterService.getCacheSize()).toBe(2);

      // Pin active playback URL -> both master and child stay alive past TTL
      adFilterService.setActivePlaybackUrl(res.url);
      const baseNow = Date.now();
      jest.spyOn(Date, "now").mockReturnValue(baseNow + 60 * 60 * 1000);

      const masterPath = res.url.replace(/^http:\/\/127\.0\.0\.1:12346/, "");
      const masterResp = adFilterService.handleRequest({
        method: "GET",
        url: masterPath,
        headers: {},
        body: "",
        remoteAddress: "127.0.0.1",
      });
      expect(masterResp.statusCode).toBe(200);
      const childMatch = masterResp.body.match(/http:\/\/127\.0\.0\.1:12346(\/adfilter\/[^\s]+)/);
      expect(childMatch).not.toBeNull();
      const childResp = adFilterService.handleRequest({
        method: "GET",
        url: childMatch![1],
        headers: {},
        body: "",
        remoteAddress: "127.0.0.1",
      });
      expect(childResp.statusCode).toBe(200);

      // Unpinning allows cleanup on next access
      adFilterService.setActivePlaybackUrl(null);
    });

    it("does NOT register late resolve results into cache after timeout", async () => {
      const rawUrl = "https://cdn.example.com/slow/index.m3u8";
      const playlistWithAd = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i}.ts`),
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:10.0,\nad/a0.ts",
        "#EXT-X-DISCONTINUITY",
        ...Array.from({ length: 15 }, (_, i) => `#EXTINF:10.0,\nmain/s${i + 15}.ts`),
        "#EXT-X-ENDLIST",
      ].join("\n");

      let resolveFetch!: (val: any) => void;
      jest.spyOn(global, "fetch" as any).mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveFetch = resolve;
          })
      );

      const res = await adFilterService.resolvePlayableUrl(rawUrl, {
        enabled: true,
        timeoutMs: 25,
        selfCheck: async () => true,
      });
      expect(res).toEqual({ url: rawUrl, filtered: false, reason: "timeout" });

      // Simulate fetch completing AFTER timeout
      resolveFetch({
        ok: true,
        status: 200,
        url: rawUrl,
        text: async () => playlistWithAd,
      });
      await new Promise((r) => setTimeout(r, 20));

      expect(adFilterService.getCacheSize()).toBe(0);
    });

    it("enforces playlist fetch size limit (streaming cancel + Content-Length + text fallback)", async () => {
      expect(MAX_PLAYLIST_FETCH_BYTES).toBeGreaterThanOrEqual(2 * 1024 * 1024);
      expect(MAX_PLAYLIST_FETCH_BYTES).toBeLessThanOrEqual(5 * 1024 * 1024);

      // 1. Streaming reader overflow cancels stream and aborts controller
      const cancel = jest.fn(async () => undefined);
      let chunkIndex = 0;
      const controller = new AbortController();
      const chunks = [new Uint8Array(600), new Uint8Array(600)];
      const streamResp = {
        body: {
          getReader: () => ({
            read: async () => {
              if (chunkIndex >= chunks.length) return { done: true };
              return { done: false, value: chunks[chunkIndex++] };
            },
            cancel,
          }),
        },
        text: async () => "",
      };

      await expect(readResponseTextWithLimit(streamResp, 1000, controller)).rejects.toBeInstanceOf(
        PlaylistSizeLimitError
      );
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(controller.signal.aborted).toBe(true);

      // 2. Content-Length overflow fails fast without retrying
      const rawUrl = "https://cdn.example.com/huge/index.m3u8";
      const fetchSpy = jest.spyOn(global, "fetch" as any).mockResolvedValue({
        ok: true,
        status: 200,
        url: rawUrl,
        headers: { get: (k: string) => (k.toLowerCase() === "content-length" ? "99999999" : null) },
        text: async () => "#EXTM3U\n",
      });

      const res = await adFilterService.resolvePlayableUrl(rawUrl, {
        enabled: true,
        maxFetchBytes: 1024,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(res).toEqual({ url: rawUrl, filtered: false, reason: "size_limit" });
    });

    it("uses exponential retry backoff with cap and retry limit", async () => {
      expect(computeRetryBackoffMs(0, 200, 1000)).toBe(200);
      expect(computeRetryBackoffMs(1, 200, 1000)).toBe(400);
      expect(computeRetryBackoffMs(2, 200, 1000)).toBe(800);
      expect(computeRetryBackoffMs(3, 200, 1000)).toBe(1000);
      expect(computeRetryBackoffMs(10, 200, 1000)).toBe(1000);

      const rawUrl = "https://cdn.example.com/backoff/index.m3u8";
      const timestamps: number[] = [];
      const fetchSpy = jest.spyOn(global, "fetch" as any).mockImplementation(async () => {
        timestamps.push(Date.now());
        return { ok: false, status: 502, url: rawUrl, text: async () => "Bad Gateway" };
      });

      const res = await adFilterService.resolvePlayableUrl(rawUrl, {
        enabled: true,
        maxRetries: 2,
        retryBaseDelayMs: 25,
        retryMaxDelayMs: 60,
      });
      expect(fetchSpy).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
      expect(res).toEqual({ url: rawUrl, filtered: false, reason: "http_502" });
      // Verify backoff wait occurred between retries
      expect(timestamps[1] - timestamps[0]).toBeGreaterThanOrEqual(15);
      expect(timestamps[2] - timestamps[1]).toBeGreaterThanOrEqual(30);
    });

    it("ignores stripDiscontinuity: true in v19 and falls back to original URL unchanged when Rule 1-4 removes 0 blocks", async () => {
      const rawUrl = "https://cdn.example.com/dytt/index.m3u8";
      const playlistNoRuleMatch = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        "#EXTINF:10.0,\nmain/s0.ts",
        "#EXTINF:10.0,\nmain/s1.ts",
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:10.0,\nother/s0.ts",
        "#EXTINF:10.0,\nother/s1.ts",
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:10.0,\nmain/s2.ts",
        "#EXTINF:10.0,\nmain/s3.ts",
        "#EXT-X-ENDLIST",
      ].join("\n");

      jest.spyOn(global, "fetch" as any).mockResolvedValue({
        ok: true,
        status: 200,
        url: rawUrl,
        text: async () => playlistNoRuleMatch,
      });

      const res = await adFilterService.resolvePlayableUrl(rawUrl, {
        enabled: true,
        stripDiscontinuity: true,
        selfCheck: async () => true,
      });

      expect(res.filtered).toBe(false);
      expect(res.reason).toBe("unchanged");
      expect(res.url).toBe(rawUrl);
      expect(res.stats?.removedBlocks).toBe(0);
      expect((res.stats as any)?.discontinuityStripped).toBeUndefined();
      expect(adFilterService.getCacheSize()).toBe(0);
    });
  });
});
