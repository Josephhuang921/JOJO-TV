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

import {
  EPG_CACHE_KEY,
  EPG_CACHE_TTL_MS,
  EPG_MAX_PROGRAMMES_PER_CHANNEL,
  EPG_RETRY_BASE_DELAY_MS,
  EPG_RETRY_MAX_DELAY_MS,
  EPG_WINDOW_FUTURE_MS,
  EPG_WINDOW_PAST_MS,
  _resetEpgMemoryCache,
  computeEpgRetryDelayMs,
  decodeXmlEntities,
  fetchEpgForChannels,
  getChannelEpgCandidates,
  getNowNext,
  isEpgExpired,
  normalizeChannelName,
  parseXmltvProgrammes,
  parseXmltvProgrammesAsync,
  parseXmltvTime,
} from "../epg";
import type { Channel } from "../m3u";

const NOW = Date.UTC(2026, 11, 24, 2, 0, 0); // 2026-12-24 10:00:00 +0800

describe("epg pure helpers", () => {
  it("decodes named and numeric XML entities in a single pass", () => {
    expect(decodeXmlEntities("新聞 &amp; 財經 &lt;特別篇&gt; &quot;A&quot; &apos;B&apos;")).toBe(
      '新聞 & 財經 <特別篇> "A" \'B\''
    );
    expect(decodeXmlEntities("&#x4E2D;&#25991;")).toBe("中文");
    // Double-escaped entity must only decode once
    expect(decodeXmlEntities("&amp;lt;")).toBe("&lt;");
  });

  it("parses XMLTV timestamps with explicit timezone and defaults missing tz to +0800", () => {
    expect(parseXmltvTime("20261224100000 +0800")).toBe(NOW);
    expect(parseXmltvTime("20261224100000")).toBe(NOW);
    expect(parseXmltvTime("20261224020000 +0000")).toBe(NOW);
    expect(parseXmltvTime("20261224020000 Z")).toBe(NOW);
    expect(parseXmltvTime("invalid")).toBeNull();
  });

  it("normalizes channel names and maps tvg-id aliases stripping @feed suffix", () => {
    expect(normalizeChannelName("TVBS 新聞台 (1080p) [Geo-blocked]")).toBe("tvbs新聞台");
    expect(getChannelEpgCandidates({ name: "CTS (1080p)", tvgId: "CTS.tw@SD" })[0]).toBe("華視");
    expect(getChannelEpgCandidates({ name: "華視 (1080p)", tvgId: "CTS@HD" })[0]).toBe("華視");
    expect(getChannelEpgCandidates({ name: "Discovery Asia", tvgId: "DiscoveryAsiaTaiwan@HD" })).toEqual(
      expect.arrayContaining(["Discovery Asia", "Discovery"])
    );
  });

  it("parses XMLTV with varied attribute order, [now, now+12h) window filtering, and 60-item cap", () => {
    expect(EPG_WINDOW_PAST_MS).toBe(0);
    expect(EPG_WINDOW_FUTURE_MS).toBe(12 * 60 * 60 * 1000);

    const manyProgrammes = Array.from({ length: 70 }, (_, idx) => {
      const hour = 10 + Math.floor(idx / 6);
      const min = (idx % 6) * 10;
      const startH = String(hour).padStart(2, "0");
      const startM = String(min).padStart(2, "0");
      const stopTotal = hour * 60 + min + 10;
      const stopH = String(Math.floor(stopTotal / 60)).padStart(2, "0");
      const stopM = String(stopTotal % 60).padStart(2, "0");
      return `<programme stop="20261224${stopH}${stopM}00 +0800" channel="ch-cts" start="20261224${startH}${startM}00 +0800"><title>節目 ${idx + 1} &amp; Live</title></programme>`;
    }).join("\n");

    // NOW is 2026-12-24 10:00:00 +0800, future window ends at 22:00:00 +0800
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="ch-cts"><display-name>華視</display-name></channel>
  <channel id="ch-other"><display-name>其他台</display-name></channel>
  <programme start="20261224080000 +0800" stop="20261224095959 +0800" channel="ch-cts"><title>已結束節目</title></programme>
  <programme start="20261224090000 +0800" stop="20261224100000 +0800" channel="ch-cts"><title>剛好結束</title></programme>
  <programme start="20261224020000 +0800" stop="20261224110000 +0800" channel="ch-cts"><title>進行中長片</title></programme>
  <programme start="20261224220000 +0800" stop="20261224230000 +0800" channel="ch-cts"><title>超過12小時</title></programme>
  <programme start="20261224100000 +0800" stop="20261224110000 +0800" channel="ch-other"><title>不該出現</title></programme>
  ${manyProgrammes}
</tv>`;

    const map = parseXmltvProgrammes(xml, new Set(["華視"]), NOW);
    expect(map.has("其他台")).toBe(false);
    const list = map.get("華視") || [];
    expect(list).toHaveLength(EPG_MAX_PROGRAMMES_PER_CHANNEL);
    expect(list[0].title).toBe("進行中長片");
    expect(list[1].title).toBe("節目 1 & Live");
    expect(
      list.some(
        (p) => p.title === "已結束節目" || p.title === "剛好結束" || p.title === "超過12小時"
      )
    ).toBe(false);
  });

  it("skips self-closing XML tags without swallowing subsequent tags", () => {
    const xml = `<tv>
  <channel id="empty1"/>
  <channel id="empty2" />
  <channel id="ch-cts">
    <display-name/>
    <display-name lang="zh" />
    <display-name>華視</display-name>
  </channel>
  <programme channel="ch-cts" start="20261224093000 +0800" stop="20261224103000 +0800"/>
  <programme channel="ch-cts" start="20261224094500 +0800" stop="20261224104500 +0800" />
  <programme channel="ch-cts" start="20261224100000 +0800" stop="20261224110000 +0800">
    <title lang="zh"/>
    <title lang="en" />
    <title>正牌節目</title>
  </programme>
</tv>`;

    const map = parseXmltvProgrammes(xml, new Set(["華視"]), NOW);
    const list = map.get("華視") || [];
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("正牌節目");
  });

  it("deduplicates alias and variant channel names by normalized key in parseXmltvProgrammes", () => {
    const xml = `<tv>
  <channel id="tvbsn"><display-name>TVBS 新聞台</display-name><display-name>TVBS新聞台</display-name></channel>
  <programme channel="tvbsn" start="20261224100000 +0800" stop="20261224110000 +0800"><title>整點新聞</title></programme>
</tv>`;

    const map = parseXmltvProgrammes(
      xml,
      new Set(["TVBS 新聞台", "TVBS新聞台", "TVBS 新聞台 (1080p)"]),
      NOW
    );
    expect(map.size).toBe(1);
    expect(map.get("TVBS 新聞台")?.[0].title).toBe("整點新聞");
  });

  it("produces identical results between sync and chunked async parsers", async () => {
    const programmes = Array.from({ length: 15 }, (_, i) => {
      const startH = String(10 + Math.floor(i / 2)).padStart(2, "0");
      const startM = i % 2 === 0 ? "00" : "30";
      const stopTotal = (10 + Math.floor(i / 2)) * 60 + (i % 2 === 0 ? 30 : 60);
      const stopH = String(Math.floor(stopTotal / 60)).padStart(2, "0");
      const stopM = String(stopTotal % 60).padStart(2, "0");
      const ch = i % 3 === 0 ? "ch-cts" : "ch-skip";
      return `<programme channel="${ch}" start="20261224${startH}${startM}00 +0800" stop="20261224${stopH}${stopM}00 +0800"><title>P${i}</title></programme>`;
    }).join("\n");
    const xml = `<tv>
  <channel id="ch-empty"/>
  <channel id="ch-cts"><display-name>華視</display-name></channel>
  <programme channel="ch-cts" start="20261224090000 +0800" stop="20261224093000 +0800"/>
  ${programmes}
</tv>`;

    const syncMap = parseXmltvProgrammes(xml, new Set(["華視"]), NOW);
    const timeoutSpy = jest.spyOn(global, "setTimeout");
    try {
      const asyncMap = await parseXmltvProgrammesAsync(xml, new Set(["華視"]), NOW, 5);
      expect(Array.from(asyncMap.entries())).toEqual(Array.from(syncMap.entries()));
      expect(timeoutSpy).toHaveBeenCalledWith(expect.any(Function), 0);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("computes now and next programmes accurately including unsorted and overlapping inputs", () => {
    const progs = [
      { title: "午間專題", start: NOW + 1800_000, stop: NOW + 5400_000 },
      { title: "早報", start: NOW - 3600_000, stop: NOW - 1000 },
      { title: "晚間新聞", start: NOW + 5400_000, stop: NOW + 9000_000 },
      { title: "整點新聞", start: NOW - 600_000, stop: NOW + 1800_000 },
    ];
    const nn = getNowNext(progs, NOW);
    expect(nn.now?.title).toBe("整點新聞");
    expect(nn.next?.title).toBe("午間專題");

    // Overlapping programme starting before nowProg.stop should be skipped for next
    const overlapping = [
      { title: "重疊短訊", start: NOW + 600_000, stop: NOW + 1200_000 },
      { title: "正式下一檔", start: NOW + 1800_000, stop: NOW + 3600_000 },
      { title: "目前長片", start: NOW - 600_000, stop: NOW + 1800_000 },
    ];
    const nnOverlap = getNowNext(overlapping, NOW);
    expect(nnOverlap.now?.title).toBe("目前長片");
    expect(nnOverlap.next?.title).toBe("正式下一檔");

    // Only future unsorted programmes
    const futureOnly = [
      { title: "較晚", start: NOW + 7200_000, stop: NOW + 9000_000 },
      { title: "最早", start: NOW + 600_000, stop: NOW + 1800_000 },
    ];
    expect(getNowNext(futureOnly, NOW)).toEqual({
      next: { title: "最早", start: NOW + 600_000, stop: NOW + 1800_000 },
    });

    // Only past programmes
    expect(getNowNext([{ title: "已播完", start: NOW - 3600_000, stop: NOW - 1000 }], NOW)).toEqual(
      {}
    );

    expect(getNowNext([], NOW)).toEqual({});
    expect(getNowNext(null, NOW)).toEqual({});
  });

  it("returns empty Map on malformed XML without throwing", () => {
    expect(parseXmltvProgrammes("not xml at all <<<", new Set(["華視"]), NOW).size).toBe(0);
    expect(parseXmltvProgrammes("<tv><channel id='a'><display-name>華視", new Set(["華視"]), NOW).size).toBe(0);
  });
});

describe("fetchEpgForChannels caching and fallback", () => {
  const sampleChannels: Channel[] = [
    {
      id: "http://example.com/cts.m3u8",
      name: "CTS (1080p)",
      url: "http://example.com/cts.m3u8",
      logo: "",
      group: "公開頻道·台灣",
      tvgId: "CTS@HD",
      origin: "iptv-org",
    },
  ];

  const sampleXml = `<tv>
  <channel id="1"><display-name>華視</display-name></channel>
  <programme channel="1" start="20261224093000 +0800" stop="20261224103000 +0800"><title>華視晨間新聞</title></programme>
</tv>`;

  beforeEach(() => {
    mockStorage.clear();
    _resetEpgMemoryCache();
  });

  it("fetches, maps via tvg-id alias, caches in AsyncStorage, and reuses cache within 6h", async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      text: async () => sampleXml,
    })) as unknown as typeof fetch;

    const first = await fetchEpgForChannels(sampleChannels, { fetchImpl: fetchMock, now: NOW });
    expect(first.get(sampleChannels[0].id)?.[0].title).toBe("華視晨間新聞");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(mockStorage.has(EPG_CACHE_KEY)).toBe(true);

    // Reload memory cache, ensure AsyncStorage cache prevents re-fetch
    _resetEpgMemoryCache();
    const second = await fetchEpgForChannels(sampleChannels, {
      fetchImpl: fetchMock,
      now: NOW + 60_000,
    });
    expect(second.get(sampleChannels[0].id)?.[0].title).toBe("華視晨間新聞");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns empty Map on network failure without throwing", async () => {
    const failingFetch = jest.fn(async () => {
      throw new Error("Network down");
    }) as unknown as typeof fetch;

    const result = await fetchEpgForChannels(sampleChannels, { fetchImpl: failingFetch, now: NOW });
    expect(result.size).toBe(0);
  });

  it("treats cache miss when new channel candidate is outside coveredNames or old format lacks coveredNames", async () => {
    const extraChannel: Channel = {
      id: "http://example.com/new.m3u8",
      name: "新頻道 (1080p)",
      url: "http://example.com/new.m3u8",
      logo: "",
      group: "自訂",
      origin: "user",
    };
    const xmlWithBoth = `<tv>
  <channel id="1"><display-name>華視</display-name></channel>
  <channel id="2"><display-name>新頻道</display-name></channel>
  <channel id="3"><display-name>TVBS 新聞台</display-name></channel>
  <programme channel="1" start="20261224093000 +0800" stop="20261224103000 +0800"><title>華視晨間新聞</title></programme>
  <programme channel="2" start="20261224093000 +0800" stop="20261224103000 +0800"><title>新頻道節目</title></programme>
  <programme channel="3" start="20261224093000 +0800" stop="20261224103000 +0800"><title>TVBS新聞節目</title></programme>
</tv>`;

    const tvbsChannel: Channel = {
      id: "http://example.com/tvbs.m3u8",
      name: "TVBS新聞台",
      url: "http://example.com/tvbs.m3u8",
      logo: "",
      group: "公開頻道·台灣",
      tvgId: "TVBSNews@HD",
      origin: "iptv-org",
    };

    const fetchMock = jest.fn(async () => ({
      ok: true,
      text: async () => xmlWithBoth,
    })) as unknown as typeof fetch;

    await fetchEpgForChannels([...sampleChannels, tvbsChannel], {
      fetchImpl: fetchMock,
      now: NOW,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await Promise.resolve();

    const cachedPayload = JSON.parse(mockStorage.get(EPG_CACHE_KEY) || "{}");
    expect(Array.isArray(cachedPayload.coveredNames)).toBe(true);
    // Normalized single key deduplication for alias ("TVBS 新聞台") vs channel name ("TVBS新聞台")
    expect(cachedPayload.programmesByName["tvbs新聞台"]).toHaveLength(1);
    expect(cachedPayload.programmesByName["TVBS 新聞台"]).toBeUndefined();
    expect(cachedPayload.programmesByName["TVBS新聞台"]).toBeUndefined();

    // New channel not in coveredNames -> triggers re-fetch
    const second = await fetchEpgForChannels([...sampleChannels, extraChannel], {
      fetchImpl: fetchMock,
      now: NOW + 60_000,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(second.get(extraChannel.id)?.[0].title).toBe("新頻道節目");

    // Old format cache (without coveredNames) -> treated as miss
    _resetEpgMemoryCache();
    mockStorage.set(
      EPG_CACHE_KEY,
      JSON.stringify({
        fetchedAt: NOW + 60_000,
        programmesByName: { 華視: [{ title: "舊快取", start: NOW, stop: NOW + 3600_000 }] },
      })
    );
    const afterLegacy = await fetchEpgForChannels(sampleChannels, {
      fetchImpl: fetchMock,
      now: NOW + 120_000,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(afterLegacy.get(sampleChannels[0].id)?.[0].title).toBe("華視晨間新聞");
  });

  it("computes exponential EPG failure retry backoff capped at max delay and detects TTL expiry", () => {
    expect(computeEpgRetryDelayMs(1)).toBe(EPG_RETRY_BASE_DELAY_MS);
    expect(computeEpgRetryDelayMs(2)).toBe(EPG_RETRY_BASE_DELAY_MS * 2);
    expect(computeEpgRetryDelayMs(3)).toBe(EPG_RETRY_BASE_DELAY_MS * 4);
    expect(computeEpgRetryDelayMs(4)).toBe(EPG_RETRY_BASE_DELAY_MS * 8);
    expect(computeEpgRetryDelayMs(5)).toBe(EPG_RETRY_MAX_DELAY_MS);
    expect(computeEpgRetryDelayMs(10)).toBe(EPG_RETRY_MAX_DELAY_MS);

    expect(isEpgExpired(0, NOW)).toBe(true);
    expect(isEpgExpired(NOW, NOW + EPG_CACHE_TTL_MS - 1)).toBe(false);
    expect(isEpgExpired(NOW, NOW + EPG_CACHE_TTL_MS)).toBe(true);
  });

  it("coalesces concurrent in-flight requests only when covered, and never loses disjoint channel sets", async () => {
    const chA: Channel = {
      id: "http://example.com/customA.m3u8",
      name: "自訂台A",
      url: "http://example.com/customA.m3u8",
      logo: "",
      group: "自訂",
    };
    const chB: Channel = {
      id: "http://example.com/customB.m3u8",
      name: "自訂台B",
      url: "http://example.com/customB.m3u8",
      logo: "",
      group: "自訂",
    };
    const xmlBoth = `<tv>
  <channel id="a"><display-name>自訂台A</display-name></channel>
  <channel id="b"><display-name>自訂台B</display-name></channel>
  <programme channel="a" start="20261224093000 +0800" stop="20261224103000 +0800"><title>節目A</title></programme>
  <programme channel="b" start="20261224093000 +0800" stop="20261224103000 +0800"><title>節目B</title></programme>
</tv>`;

    const resolvers: (() => void)[] = [];
    const fetchMock = jest.fn(
      () =>
        new Promise((resolve) => {
          resolvers.push(() =>
            resolve({
              ok: true,
              headers: { get: () => null },
              text: async () => xmlBoth,
            })
          );
        })
    ) as unknown as typeof fetch;

    // Start fetch for chA
    const pA1 = fetchEpgForChannels([chA], { fetchImpl: fetchMock, now: NOW });
    // Concurrent fetch for same chA -> MUST coalesce onto pA1 (still 1 fetch)
    const pA2 = fetchEpgForChannels([chA], { fetchImpl: fetchMock, now: NOW });
    // Concurrent fetch for disjoint chB -> NOT covered by pA1, must fetch separately
    const pB = fetchEpgForChannels([chB], { fetchImpl: fetchMock, now: NOW });

    // Wait a tick so AsyncStorage read completes and fetches are registered
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    resolvers.forEach((r) => r());
    const [resA1, resA2, resB] = await Promise.all([pA1, pA2, pB]);

    expect(resA1.get(chA.id)?.[0].title).toBe("節目A");
    expect(resA2.get(chA.id)?.[0].title).toBe("節目A");
    expect(resB.get(chB.id)?.[0].title).toBe("節目B");

    // Subsequent request for both chA & chB hits merged cache with 0 extra fetches
    const mergedHit = await fetchEpgForChannels([chA, chB], { fetchImpl: fetchMock, now: NOW + 1000 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mergedHit.get(chA.id)?.[0].title).toBe("節目A");
    expect(mergedHit.get(chB.id)?.[0].title).toBe("節目B");
  });

  it("validates cached entries individually, skipping bad entries without invalidating the whole cache", async () => {
    mockStorage.set(
      EPG_CACHE_KEY,
      JSON.stringify({
        fetchedAt: NOW,
        coveredNames: ["華視", 123, null, "", "cts"],
        programmesByName: {
          華視: [
            { title: "好節目", start: NOW - 1000, stop: NOW + 3600_000 },
            { title: "", start: NOW, stop: NOW + 1000 }, // invalid empty title
            { title: "倒轉時間", start: NOW + 5000, stop: NOW + 1000 }, // invalid stop <= start
            null,
          ],
          壞頻道: "not-an-array",
        },
      })
    );

    const fetchMock = jest.fn() as unknown as typeof fetch;
    const res = await fetchEpgForChannels(sampleChannels, {
      fetchImpl: fetchMock,
      now: NOW + 60_000,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.get(sampleChannels[0].id)).toEqual([
      { title: "好節目", start: NOW - 1000, stop: NOW + 3600_000 },
    ]);
  });

  it("aborts EPG stream fetch immediately when response exceeds maxBytes", async () => {
    const cancelSpy = jest.fn(async () => undefined);
    let readCalls = 0;
    let aborted = false;
    const chunk = new Uint8Array(64).fill(60);

    const streamFetch = jest.fn(async (_url: string, init?: RequestInit) => {
      init?.signal?.addEventListener("abort", () => {
        aborted = true;
      });
      return {
        ok: true,
        headers: { get: () => null },
        body: {
          getReader: () => ({
            read: async () => {
              readCalls += 1;
              if (readCalls <= 10) return { done: false, value: chunk };
              return { done: true, value: undefined };
            },
            cancel: cancelSpy,
          }),
        },
      };
    }) as unknown as typeof fetch;

    const result = await fetchEpgForChannels(sampleChannels, {
      fetchImpl: streamFetch,
      maxBytes: 100,
      now: NOW,
    });
    expect(result.size).toBe(0);
    expect(readCalls).toBe(2);
    expect(cancelSpy).toHaveBeenCalled();
    expect(aborted).toBe(true);
  });

  it("stops channel scanning at the first <programme> element", () => {
    const xml = `<tv>
  <channel id="1"><display-name>華視</display-name></channel>
  <programme channel="1" start="20261224093000 +0800" stop="20261224103000 +0800"><title>華視節目</title></programme>
  <channel id="late"><display-name>延後頻道</display-name></channel>
  <programme channel="late" start="20261224093000 +0800" stop="20261224103000 +0800"><title>不應被掃到</title></programme>
</tv>`;

    const map = parseXmltvProgrammes(xml, new Set(["華視", "延後頻道"]), NOW);
    expect(map.get("華視")?.[0].title).toBe("華視節目");
    expect(map.has("延後頻道")).toBe(false);
  });
});
