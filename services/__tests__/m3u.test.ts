import {
  Channel,
  buildGroupedChannels,
  ensureUniqueChannelIds,
  fetchAndParseM3u,
  parseM3U,
} from "../m3u";

describe("services/m3u unique channel IDs and Map grouping", () => {
  it("assigns strictly unique ids when multiple M3U entries share the same URL", () => {
    const m3u = `#EXTM3U
#EXTINF:-1 group-title="新聞",中天新聞 主線
https://stream.example.com/same.m3u8
#EXTINF:-1 group-title="新聞",中天新聞 備線
https://stream.example.com/same.m3u8
#EXTINF:-1 group-title="綜合",中天新聞 轉發
https://stream.example.com/same.m3u8
#EXTINF:-1 group-title="綜合",華視
https://stream.example.com/cts.m3u8`;

    const channels = parseM3U(m3u);
    expect(channels).toHaveLength(4);
    expect(channels.map((c) => c.id)).toEqual([
      "https://stream.example.com/same.m3u8",
      "https://stream.example.com/same.m3u8#2",
      "https://stream.example.com/same.m3u8#3",
      "https://stream.example.com/cts.m3u8",
    ]);
    expect(new Set(channels.map((c) => c.id)).size).toBe(channels.length);
  });

  it("ensureUniqueChannelIds deduplicates ids across merged user + public playlists", () => {
    const user: Channel[] = [
      { id: "https://a/1.m3u8", url: "https://a/1.m3u8", name: "自訂台", logo: "", group: "自訂" },
    ];
    const pub: Channel[] = [
      { id: "https://a/1.m3u8", url: "https://a/1.m3u8", name: "公開台", logo: "", group: "公開", origin: "iptv-org" },
    ];

    const merged = ensureUniqueChannelIds([...user, ...pub]);
    expect(merged.map((c) => c.id)).toEqual(["https://a/1.m3u8", "https://a/1.m3u8#2"]);
  });

  it("buildGroupedChannels uses Map safely with prototype-colliding group names", () => {
    const channels: Channel[] = [
      { id: "1", url: "https://a/1", name: "A", logo: "", group: "__proto__" },
      { id: "2", url: "https://a/2", name: "B", logo: "", group: "constructor" },
      { id: "3", url: "https://a/3", name: "C", logo: "", group: "toString" },
      { id: "4", url: "https://a/4", name: "D", logo: "", group: "hasOwnProperty" },
      { id: "5", url: "https://a/5", name: "E", logo: "", group: "__proto__" },
      { id: "6", url: "https://a/6", name: "F", logo: "", group: "" },
    ];

    const { groups, groupNames } = buildGroupedChannels(channels);
    expect(groups instanceof Map).toBe(true);
    expect(groupNames).toEqual([
      "__proto__",
      "constructor",
      "toString",
      "hasOwnProperty",
      "未分類",
    ]);
    expect(groups.get("__proto__")?.map((c) => c.id)).toEqual(["1", "5"]);
    expect(groups.get("constructor")?.map((c) => c.id)).toEqual(["2"]);
    expect(groups.get("toString")?.map((c) => c.id)).toEqual(["3"]);
    expect(groups.get("hasOwnProperty")?.map((c) => c.id)).toEqual(["4"]);
    expect(groups.get("未分類")?.map((c) => c.id)).toEqual(["6"]);
  });

  it("preserves commas in channel names and ignores commas inside quoted attributes", () => {
    const m3u = `#EXTM3U
#EXTINF:-1 tvg-id="CNN.us" tvg-logo="https://logo/cnn.png" group-title="新聞,國際",CNN, International, HD
https://stream.example.com/cnn.m3u8
#EXTINF:-1,台視, 主頻
https://stream.example.com/ttv.m3u8`;

    const channels = parseM3U(m3u);
    expect(channels).toHaveLength(2);
    expect(channels[0]).toMatchObject({
      name: "CNN, International, HD",
      group: "新聞,國際",
      logo: "https://logo/cnn.png",
      tvgId: "CNN.us",
      url: "https://stream.example.com/cnn.m3u8",
    });
    expect(channels[1]).toMatchObject({
      name: "台視, 主頻",
      group: "Default",
      url: "https://stream.example.com/ttv.m3u8",
    });
  });

  it("fetchAndParseM3u falls back to [] on timeout without hanging", async () => {
    const fetchMock = jest.fn((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("Aborted"));
        });
      });
    }) as unknown as typeof fetch;

    const result = await fetchAndParseM3u("https://example.com/slow.m3u", {
      fetchImpl: fetchMock,
      timeoutMs: 20,
    });
    expect(result).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("fetchAndParseM3u aborts and falls back to [] when stream or Content-Length exceeds maxBytes", async () => {
    // 1. Oversized Content-Length header
    let abortedByHeader = false;
    const headerFetch = jest.fn(async (_url: string, init?: RequestInit) => {
      init?.signal?.addEventListener("abort", () => {
        abortedByHeader = true;
      });
      return {
        ok: true,
        headers: { get: (k: string) => (k.toLowerCase() === "content-length" ? "9999" : null) },
        text: async () => "#EXTM3U",
      };
    }) as unknown as typeof fetch;

    const resHeader = await fetchAndParseM3u("https://example.com/big.m3u", {
      fetchImpl: headerFetch,
      maxBytes: 100,
    });
    expect(resHeader).toEqual([]);
    expect(abortedByHeader).toBe(true);

    // 2. Streaming reader exceeds maxBytes mid-stream
    const cancelSpy = jest.fn(async () => undefined);
    let readCount = 0;
    let abortedByStream = false;
    const chunk = new Uint8Array(60).fill(65); // 60 bytes per chunk
    const streamFetch = jest.fn(async (_url: string, init?: RequestInit) => {
      init?.signal?.addEventListener("abort", () => {
        abortedByStream = true;
      });
      return {
        ok: true,
        headers: { get: () => null },
        body: {
          getReader: () => ({
            read: async () => {
              readCount += 1;
              if (readCount <= 5) {
                return { done: false, value: chunk };
              }
              return { done: true, value: undefined };
            },
            cancel: cancelSpy,
          }),
        },
      };
    }) as unknown as typeof fetch;

    const resStream = await fetchAndParseM3u("https://example.com/stream.m3u", {
      fetchImpl: streamFetch,
      maxBytes: 100,
    });
    expect(resStream).toEqual([]);
    expect(readCount).toBe(2); // Stopped at 120 bytes > 100 without reading all 5 chunks
    expect(cancelSpy).toHaveBeenCalled();
    expect(abortedByStream).toBe(true);
  });
});
