import { parseM3U } from "../m3u";
import {
  IPTV_ORG_GROUP_TW,
  IPTV_ORG_GROUP_ZHO,
  IPTV_ORG_TW_URL,
  IPTV_ORG_ZHO_LIMIT,
  IPTV_ORG_ZHO_URL,
  fetchIptvOrgChannels,
} from "../iptvOrg";

describe("m3u tvg-id parsing", () => {
  it("parses tvg-id attribute while keeping legacy fields intact", () => {
    const m3u = `#EXTM3U
#EXTINF:-1 tvg-id="CTS@HD" tvg-logo="https://img/cts.png" group-title="Taiwan",CTS (1080p)
https://stream.example.com/cts.m3u8
#EXTINF:-1 group-title="Other",NoTvgId
https://stream.example.com/other.m3u8`;

    const channels = parseM3U(m3u);
    expect(channels).toHaveLength(2);
    expect(channels[0].tvgId).toBe("CTS@HD");
    expect(channels[0].logo).toBe("https://img/cts.png");
    expect(channels[0].group).toBe("Taiwan");
    expect(channels[0].name).toBe("CTS (1080p)");
    expect(channels[1].tvgId).toBeUndefined();
    expect(channels[1].group).toBe("Other");
  });
});

describe("fetchIptvOrgChannels", () => {
  it("renames groups, sets origin, deduplicates ZHO against TW, and caps ZHO at 300", async () => {
    const twM3u = `#EXTM3U
#EXTINF:-1 tvg-id="TTV@SD" group-title="News",TTV
https://cdn.example.com/ttv.m3u8
#EXTINF:-1 tvg-id="FTV@SD" group-title="General",FTV
https://cdn.example.com/ftv.m3u8`;

    const zhoLines = ["#EXTM3U"];
    // Duplicate of TW channel
    zhoLines.push('#EXTINF:-1 tvg-id="TTV@SD" group-title="Dup",TTV Dup');
    zhoLines.push("https://cdn.example.com/ttv.m3u8");
    // 320 unique Chinese channels (must be capped at 300)
    for (let i = 0; i < 320; i++) {
      zhoLines.push(`#EXTINF:-1 group-title="ZHO",ZHO ${i}`);
      zhoLines.push(`https://cdn.example.com/zho-${i}.m3u8`);
    }
    const zhoM3u = zhoLines.join("\n");

    const fetchMock = jest.fn(async (url: string) => ({
      ok: true,
      text: async () => (url === IPTV_ORG_TW_URL ? twM3u : url === IPTV_ORG_ZHO_URL ? zhoM3u : ""),
    })) as unknown as typeof fetch;

    const channels = await fetchIptvOrgChannels({ fetchImpl: fetchMock });
    const tw = channels.filter((c) => c.group === IPTV_ORG_GROUP_TW);
    const zho = channels.filter((c) => c.group === IPTV_ORG_GROUP_ZHO);

    expect(tw).toHaveLength(2);
    expect(tw.every((c) => c.origin === "iptv-org")).toBe(true);
    expect(zho).toHaveLength(IPTV_ORG_ZHO_LIMIT);
    expect(zho.every((c) => c.origin === "iptv-org")).toBe(true);
    expect(zho.some((c) => c.url === "https://cdn.example.com/ttv.m3u8")).toBe(false);
  });

  it("returns empty array without throwing when fetch fails", async () => {
    const fetchMock = jest.fn(async () => {
      throw new Error("timeout");
    }) as unknown as typeof fetch;

    const channels = await fetchIptvOrgChannels({ fetchImpl: fetchMock });
    expect(channels).toEqual([]);
  });
});
