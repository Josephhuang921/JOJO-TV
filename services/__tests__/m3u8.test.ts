import { getResolutionFromM3U8, clearResolutionCache } from "../m3u8";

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
});
