import * as m3u8AdFilter from "../m3u8AdFilter";
import {
  isM3u8Url,
  resolveUrl,
  urlDirPrefix,
  isMasterPlaylist,
  isLivePlaylist,
  filterMediaPlaylist,
  validateMediaPlaylist,
  validateMasterPlaylist,
  processPlaylistRecursive,
} from "../m3u8AdFilter";

const makeSegments = (count: number, duration: number, pathPrefix: string, startIdx = 0): string => {
  const lines: string[] = [];
  for (let i = 0; i < count; i++) {
    lines.push(`#EXTINF:${duration.toFixed(3)},`);
    lines.push(`${pathPrefix}seg_${startIdx + i}.ts`);
  }
  return lines.join("\n");
};

describe("m3u8AdFilter", () => {
  describe("URL helpers", () => {
    it("resolves relative, root-relative, parent, and protocol-relative URIs", () => {
      const base = "https://cdn.example.com/videos/ep1/index.m3u8?token=abc";
      expect(resolveUrl(base, "seg_001.ts")).toBe("https://cdn.example.com/videos/ep1/seg_001.ts");
      expect(resolveUrl(base, "./sub/seg.ts")).toBe("https://cdn.example.com/videos/ep1/sub/seg.ts");
      expect(resolveUrl(base, "../keys/enc.key")).toBe("https://cdn.example.com/videos/keys/enc.key");
      expect(resolveUrl(base, "/abs/init.mp4")).toBe("https://cdn.example.com/abs/init.mp4");
      expect(resolveUrl(base, "//other.cdn.com/ad/a.ts")).toBe("https://other.cdn.com/ad/a.ts");
      expect(resolveUrl(base, "https://full.example.com/x.ts")).toBe("https://full.example.com/x.ts");
      expect(resolveUrl(base, "seg.ts?exp=99")).toBe("https://cdn.example.com/videos/ep1/seg.ts?exp=99");
    });

    it("computes directory prefix normalized to lowercase scheme and host", () => {
      expect(urlDirPrefix("HTTPS://CDN.Example.COM/main/v1/seg_01.ts?q=1")).toBe(
        "https://cdn.example.com/main/v1/"
      );
    });
  });

  describe("Rule 1: short block (<=30s) sandwiched between long blocks (>=120s)", () => {
    it("removes short ad block and preserves main content and footer", () => {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-VERSION:3",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-MEDIA-SEQUENCE:0",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "https://cdn.example.com/main/"), // 150s
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "https://cdn.example.com/ad/"), // 20s (<=30s, 20/320 = 6.25% <= 15%)
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "https://cdn.example.com/main/", 15), // 150s
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn.example.com/main/index.m3u8");
      expect(result.stats.origBlocks).toBe(3);
      expect(result.stats.keptBlocks).toBe(2);
      expect(result.stats.removedBlocks).toBe(1);
      expect(result.stats.safetyTripped).toBe(false);
      expect(result.text).not.toContain("/ad/seg_");
      expect(result.text).toContain("https://cdn.example.com/main/seg_0.ts");
      expect(result.text).toContain("https://cdn.example.com/main/seg_29.ts");
      expect(result.text).toContain("#EXT-X-ENDLIST");
    });
  });

  describe("Rule 2: minority path prefix (dominant >=80%) and block <=60s", () => {
    it("removes minority-prefix short block even if >30s", () => {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(20, 10, "main/", 0), // 200s, 20 segs
        "#EXT-X-DISCONTINUITY",
        makeSegments(4, 10, "https://ad.tracker.example/promo/", 0), // 40s (<=60s), 4 segs
        "#EXT-X-DISCONTINUITY",
        makeSegments(20, 10, "main/", 20), // 200s, 20 segs -> main share = 40/44 = 90.9% >= 80%
        "#EXT-X-ENDLIST",
      ].join("\n");

      // Removed duration = 40 / 440 = 9.09% <= 15%
      const result = filterMediaPlaylist(playlist, "https://cdn.example.com/stream/index.m3u8");
      expect(result.stats.removedBlocks).toBe(1);
      expect(result.stats.safetyTripped).toBe(false);
      expect(result.text).not.toContain("ad.tracker.example");
      expect(result.text).toContain("https://cdn.example.com/stream/main/seg_0.ts");
      expect(result.text).toContain("https://cdn.example.com/stream/main/seg_39.ts");
    });
  });

  describe("Rule 3: repeated short minority-prefix block", () => {
    it("removes repeated minority-prefix blocks whose first segment appears >=3 times", () => {
      const makeRepeatedAd = () =>
        [
          "#EXTINF:5.000,",
          "https://ads.example.com/bumper/intro.ts",
          "#EXTINF:5.000,",
          "https://cdn.example.com/main/tail_a.ts",
          "#EXTINF:5.000,",
          "https://cdn.example.com/main/tail_b.ts",
        ].join("\n");

      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(20, 10, "https://cdn.example.com/main/", 0),
        "#EXT-X-DISCONTINUITY",
        makeRepeatedAd(),
        "#EXT-X-DISCONTINUITY",
        makeSegments(20, 10, "https://cdn.example.com/main/", 20),
        "#EXT-X-DISCONTINUITY",
        makeRepeatedAd(),
        "#EXT-X-DISCONTINUITY",
        makeSegments(20, 10, "https://cdn.example.com/main/", 40),
        "#EXT-X-DISCONTINUITY",
        makeRepeatedAd(),
        "#EXT-X-DISCONTINUITY",
        makeSegments(20, 10, "https://cdn.example.com/main/", 60),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn.example.com/main/index.m3u8");
      // 3 bumper blocks * 15s = 45s out of 845s (5.3%)
      // Dominant prefix segments = 86 / 89 = 96.6%
      expect(result.stats.removedBlocks).toBe(3);
      expect(result.stats.safetyTripped).toBe(false);
      expect(result.text).not.toContain("ads.example.com/bumper/intro.ts");
    });
  });

  describe("Safety valve (>15% total duration)", () => {
    it("keeps entire playlist unchanged when removal would exceed 15%", () => {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(12, 10, "https://cdn.example.com/main/", 0), // 120s
        "#EXT-X-DISCONTINUITY",
        makeSegments(3, 10, "https://cdn.example.com/ad/", 0), // 30s
        "#EXT-X-DISCONTINUITY",
        makeSegments(3, 10, "https://cdn.example.com/ad/", 3), // 30s
        "#EXT-X-DISCONTINUITY",
        makeSegments(12, 10, "https://cdn.example.com/main/", 12), // 120s -> removed 60/300 = 20% > 15%
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn.example.com/main/index.m3u8");
      expect(result.stats.safetyTripped).toBe(true);
      expect(result.stats.removedBlocks).toBe(0);
      expect(result.stats.keptBlocks).toBe(result.stats.origBlocks);
      expect(result.text).toContain("https://cdn.example.com/ad/seg_0.ts");
      expect(result.text).toContain("https://cdn.example.com/ad/seg_5.ts");
    });
  });

  describe("No discontinuity safety gate", () => {
    it("never removes segments when there is no #EXT-X-DISCONTINUITY tag", () => {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "main/", 0),
        "#EXTINF:5.000,",
        "https://other.example.com/clip.ts",
        makeSegments(5, 10, "main/", 15),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn.example.com/video/index.m3u8");
      expect(result.stats.hasDiscontinuity).toBe(false);
      expect(result.stats.removedBlocks).toBe(0);
      expect(result.text).toContain("https://other.example.com/clip.ts");
      expect(result.text).toContain("https://cdn.example.com/video/main/seg_0.ts");
    });
  });

  describe("KEY/MAP and relative segment URI absolutization", () => {
    it("absolutizes #EXT-X-KEY, #EXT-X-MAP, and relative segment paths", () => {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-TARGETDURATION:10",
        '#EXT-X-KEY:METHOD=AES-128,URI="../keys/video.key",IV=0x01',
        '#EXT-X-MAP:URI="init/segment.mp4"',
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "chunks/", 0),
        "#EXT-X-DISCONTINUITY",
        '#EXT-X-KEY:METHOD=NONE',
        makeSegments(2, 10, "/ads/", 0),
        "#EXT-X-DISCONTINUITY",
        '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.example.com/keys/video.key"',
        makeSegments(15, 10, "chunks/", 15),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(
        playlist,
        "https://cdn.example.com/vod/ep1/playlist.m3u8"
      );
      expect(result.stats.removedBlocks).toBe(1);
      expect(result.text).toContain('URI="https://cdn.example.com/vod/keys/video.key"');
      expect(result.text).toContain('URI="https://cdn.example.com/vod/ep1/init/segment.mp4"');
      expect(result.text).toContain("https://cdn.example.com/vod/ep1/chunks/seg_0.ts");
      expect(result.text).not.toContain("/ads/seg_0.ts");
    });

    it("keeps all blocks when removeAds is false while still absolutizing URIs", () => {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        '#EXT-X-KEY:METHOD=AES-128,URI="enc.key"',
        makeSegments(15, 10, "main/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "ad/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "main/", 15),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn.example.com/ep1/index.m3u8", {
        removeAds: false,
      });
      expect(result.stats.removedBlocks).toBe(0);
      expect(result.text).toContain('URI="https://cdn.example.com/ep1/enc.key"');
      expect(result.text).toContain("https://cdn.example.com/ep1/ad/seg_0.ts");
    });
  });

  describe("Live playlist detection", () => {
    it("identifies live sliding-window playlists without ENDLIST or VOD", () => {
      const liveText = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:6",
        "#EXT-X-MEDIA-SEQUENCE:1001",
        makeSegments(5, 6, "live/", 1001),
      ].join("\n");
      expect(isLivePlaylist(liveText)).toBe(true);
    });

    it("returns original URL conservatively for live playlists", async () => {
      const liveUrl = "https://live.example.com/channel/index.m3u8";
      const liveText = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:6",
        "#EXT-X-MEDIA-SEQUENCE:50",
        makeSegments(15, 10, "live/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "ad/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "live/", 15),
      ].join("\n");

      const registerPlaylist = jest.fn(() => "http://127.0.0.1:12346/adfilter/x/y.m3u8");
      const res = await processPlaylistRecursive(liveUrl, {
        fetchText: async (u) => ({ finalUrl: u, text: liveText }),
        registerPlaylist,
      });

      expect(res.filtered).toBe(false);
      expect(res.reason).toBe("live");
      expect(res.url).toBe(liveUrl);
      expect(registerPlaylist).not.toHaveBeenCalled();
    });
  });

  describe("Master playlist recursive processing", () => {
    it("filters child media playlists and rewrites master playlist to local URLs", async () => {
      const masterUrl = "https://cdn.example.com/movie/master.m3u8";
      const masterText = [
        "#EXTM3U",
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="Default",URI="audio/index.m3u8"',
        "#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720",
        "720p/index.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080",
        "1080p/index.m3u8",
      ].join("\n");

      const cleanMedia = [
        "#EXTM3U",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(5, 10, "seg/"),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const adMedia = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "main/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "ad/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "main/", 15),
        "#EXT-X-ENDLIST",
      ].join("\n");

      expect(isMasterPlaylist(masterText)).toBe(true);

      const stored: Record<string, string> = {};
      let seq = 0;

      const res = await processPlaylistRecursive(masterUrl, {
        fetchText: async (url) => {
          if (url === masterUrl) return { finalUrl: url, text: masterText };
          if (url.endsWith("/audio/index.m3u8")) return { finalUrl: url, text: cleanMedia };
          if (url.endsWith("/720p/index.m3u8")) return { finalUrl: url, text: adMedia };
          if (url.endsWith("/1080p/index.m3u8")) throw new Error("Simulated child timeout");
          throw new Error(`Unexpected URL: ${url}`);
        },
        registerPlaylist: (body) => {
          seq += 1;
          const localUrl = `http://127.0.0.1:12346/adfilter/id-${seq}/0123456789abcdef.m3u8`;
          stored[localUrl] = body;
          return localUrl;
        },
      });

      expect(res.filtered).toBe(true);
      expect(res.reason).toBe("master");
      expect(res.childCount).toBe(3);
      expect(res.rewrittenChildren).toBe(1);
      // Aggregated stats include cleanMedia (1 block, 5 segs, 50s) + adMedia (3->2 blocks, 32->30 segs, 320->300s)
      expect(res.stats).toBeDefined();
      expect(res.stats?.origBlocks).toBe(4);
      expect(res.stats?.keptBlocks).toBe(3);
      expect(res.stats?.removedBlocks).toBe(1);
      expect(res.stats?.origSegments).toBe(37);
      expect(res.stats?.keptSegments).toBe(35);
      expect(res.stats?.origDuration).toBeCloseTo(370, 3);
      expect(res.stats?.keptDuration).toBeCloseTo(350, 3);
      expect(res.stats?.removedDuration).toBeCloseTo(20, 3);
      expect(res.stats?.filterApplied).toBe(true);
      expect(res.stats?.isLive).toBe(false);

      const rewrittenMaster = stored[res.url];
      expect(rewrittenMaster).toBeDefined();
      // Audio stayed unchanged -> absolute original URL
      expect(rewrittenMaster).toContain('URI="https://cdn.example.com/movie/audio/index.m3u8"');
      // 720p was filtered -> local URL containing filtered playlist
      expect(rewrittenMaster).toContain("http://127.0.0.1:12346/adfilter/id-1/0123456789abcdef.m3u8");
      expect(stored["http://127.0.0.1:12346/adfilter/id-1/0123456789abcdef.m3u8"]).not.toContain("/ad/seg_");
      // 1080p failed -> conservative fallback to absolute original URL
      expect(rewrittenMaster).toContain("https://cdn.example.com/movie/1080p/index.m3u8");
    });
  });

  describe("Redirect finalUrl absolutization, discontinuity-sequence, and validation", () => {
    it("absolutizes relative segments, KEY, and MAP URIs using redirected finalUrl", async () => {
      const originalUrl = "https://entry.example.com/play.m3u8";
      const redirectedUrl = "https://cdn-edge.example.net/hls/ep9/index.m3u8";
      const playlist = [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-TARGETDURATION:10",
        '#EXT-X-KEY:METHOD=AES-128,URI="keys/enc.key"',
        '#EXT-X-MAP:URI="../init/header.mp4"',
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "seg/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "https://ads.example.net/ad/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "seg/", 15),
        "#EXT-X-ENDLIST",
      ].join("\n");

      let registered = "";
      const res = await processPlaylistRecursive(originalUrl, {
        fetchText: async () => ({ finalUrl: redirectedUrl, text: playlist }),
        registerPlaylist: (body) => {
          registered = body;
          return "http://127.0.0.1:12346/adfilter/1/0123456789abcdef.m3u8";
        },
      });

      expect(res.filtered).toBe(true);
      expect(registered).toContain('URI="https://cdn-edge.example.net/hls/ep9/keys/enc.key"');
      expect(registered).toContain('URI="https://cdn-edge.example.net/hls/init/header.mp4"');
      expect(registered).toContain("https://cdn-edge.example.net/hls/ep9/seg/seg_0.ts");
      expect(registered).not.toContain("ads.example.net");
      expect(validateMediaPlaylist(registered, playlist)).toEqual({ valid: true, count: 30 });
    });

    it("removes #EXT-X-DISCONTINUITY-SEQUENCE when discontinuity blocks are removed", () => {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-DISCONTINUITY-SEQUENCE:2",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "https://cdn.example.com/main/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "https://cdn.example.com/ad/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "https://cdn.example.com/main/", 15),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const filtered = filterMediaPlaylist(playlist, "https://cdn.example.com/main/index.m3u8");
      expect(filtered.stats.removedBlocks).toBe(1);
      expect(filtered.text).not.toContain("#EXT-X-DISCONTINUITY-SEQUENCE");
      expect(filtered.text).toContain("#EXT-X-ENDLIST");

      // When no blocks are removed, keep #EXT-X-DISCONTINUITY-SEQUENCE untouched
      const kept = filterMediaPlaylist(playlist, "https://cdn.example.com/main/index.m3u8", {
        removeAds: false,
      });
      expect(kept.stats.removedBlocks).toBe(0);
      expect(kept.text).toContain("#EXT-X-DISCONTINUITY-SEQUENCE:2");
    });

    it("validateMediaPlaylist rejects missing #EXTM3U, lost #EXT-X-ENDLIST, 0 segments, or relative URIs", () => {
      expect(validateMediaPlaylist("NOT_M3U8").valid).toBe(false);
      expect(
        validateMediaPlaylist("#EXTM3U\n#EXTINF:10,\nhttps://a.com/1.ts\n", "#EXTM3U\n#EXT-X-ENDLIST\n").valid
      ).toBe(false);
      expect(validateMediaPlaylist("#EXTM3U\n#EXT-X-ENDLIST\n").valid).toBe(false);
      expect(validateMediaPlaylist("#EXTM3U\n#EXTINF:10,\nrelative/1.ts\n").valid).toBe(false);
      expect(validateMediaPlaylist("#EXTM3U\n#EXTINF:10,\nhttps://a.com/1.ts\n#EXT-X-ENDLIST\n", "#EXTM3U\n#EXT-X-ENDLIST\n").valid).toBe(true);
    });

    it("validateMasterPlaylist rejects missing #EXTM3U, 0 variants, or relative variant URIs", () => {
      expect(validateMasterPlaylist("BAD").valid).toBe(false);
      expect(validateMasterPlaylist("#EXTM3U\n#EXT-X-ENDLIST\n").valid).toBe(false);
      expect(
        validateMasterPlaylist("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\n720p/index.m3u8\n").valid
      ).toBe(false);
      expect(
        validateMasterPlaylist(
          "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=100\nhttp://127.0.0.1:12346/adfilter/1/abc.m3u8\n"
        ).valid
      ).toBe(true);
    });

    it("falls back without registering when rewritten media playlist fails validation", async () => {
      // Non-http finalUrl causes resolved segments to fail absolute http(s) validation
      const finalUrl = "custom://broken-origin/index.m3u8";
      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "main/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "ad/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "main/", 15),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const registerPlaylist = jest.fn(() => "http://127.0.0.1:12346/adfilter/1/abc.m3u8");
      const res = await processPlaylistRecursive("https://cdn.example.com/start.m3u8", {
        fetchText: async () => ({ finalUrl, text: playlist }),
        registerPlaylist,
      });

      expect(res.filtered).toBe(false);
      expect(res.reason).toBe("validation_failed");
      expect(registerPlaylist).not.toHaveBeenCalled();
    });
  });

  describe("Rule 4: repeated short block with identical first segment (>=2 times)", () => {
    it("removes short block repeated >=2 times even without dominant prefix or >=120s neighbors", () => {
      const repeatedAd = [
        "#EXTINF:10.000,",
        "https://cdn-a.example.com/20261003/84_9109598f/2000k/hls/ad0.ts",
        "#EXTINF:15.800,",
        "https://cdn-a.example.com/20261003/84_9109598f/2000k/hls/ad1.ts",
      ].join("\n");

      // Split main prefixes so dominant share is < 80%, and keep each main block < 120s so Rule 1 & Rule 2 cannot fire.
      // Total duration = 4 * 100s + 2 * 25.8s = 451.6s; removed = 51.6s (11.4% <= 15%).
      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:16",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(10, 10, "https://cdn-a.example.com/part1/", 0), // 100s
        "#EXT-X-DISCONTINUITY",
        repeatedAd, // 25.8s
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-a.example.com/part2/", 10), // 100s
        "#EXT-X-DISCONTINUITY",
        repeatedAd, // 25.8s
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-a.example.com/part3/", 20), // 100s
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-a.example.com/part4/", 30), // 100s
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn-a.example.com/index.m3u8");
      expect(result.stats.safetyTripped).toBe(false);
      expect(result.stats.removedBlocks).toBe(2);
      expect(result.stats.removedDuration).toBeCloseTo(51.6, 3);
      expect(result.text).not.toContain("84_9109598f");
      expect(result.text).toContain("part1/seg_0.ts");
      expect(result.text).toContain("part4/seg_39.ts");
    });

    it("does NOT remove repeated blocks longer than 60s", () => {
      const longRepeatedBlock = makeSegments(
        7,
        10,
        "https://cdn-a.example.com/repeated-long/",
        0
      ); // 70s (> 60s)

      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(50, 10, "https://cdn-a.example.com/main1/", 0), // 500s
        "#EXT-X-DISCONTINUITY",
        longRepeatedBlock, // 70s
        "#EXT-X-DISCONTINUITY",
        makeSegments(50, 10, "https://cdn-a.example.com/main2/", 50), // 500s
        "#EXT-X-DISCONTINUITY",
        longRepeatedBlock, // 70s
        "#EXT-X-DISCONTINUITY",
        makeSegments(50, 10, "https://cdn-a.example.com/main3/", 100), // 500s
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn-a.example.com/index.m3u8");
      expect(result.stats.removedBlocks).toBe(0);
      expect(result.stats.safetyTripped).toBe(false);
      expect(result.text).toContain("repeated-long/seg_0.ts");
    });

    it("keeps entire playlist when Rule 4 removal exceeds 15% safety valve", () => {
      const repeatedAd = makeSegments(3, 10, "https://cdn-a.example.com/ad-dup/", 0); // 30s

      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(10, 10, "https://cdn-a.example.com/main/", 0), // 100s
        "#EXT-X-DISCONTINUITY",
        repeatedAd, // 30s
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-a.example.com/main/", 10), // 100s
        "#EXT-X-DISCONTINUITY",
        repeatedAd, // 30s -> 60 / 260 = 23.1% > 15%
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn-a.example.com/index.m3u8");
      expect(result.stats.safetyTripped).toBe(true);
      expect(result.stats.removedBlocks).toBe(0);
      expect(result.text).toContain("ad-dup/seg_0.ts");
    });
  });

  describe("v19 disabled stripDiscontinuity option (preserves DISCONTINUITY tags)", () => {
    const sampleVod = [
      "#EXTM3U",
      "#EXT-X-TARGETDURATION:10",
      "#EXT-X-PLAYLIST-TYPE:VOD",
      makeSegments(2, 10, "https://cdn.example.com/main/", 0),
      "#EXT-X-DISCONTINUITY",
      makeSegments(2, 10, "https://cdn.example.com/other/", 0),
      "#EXT-X-DISCONTINUITY",
      makeSegments(2, 10, "https://cdn.example.com/main/", 2),
      "#EXT-X-ENDLIST",
    ].join("\n");

    it("removes stripDiscontinuityTags export", () => {
      expect((m3u8AdFilter as any).stripDiscontinuityTags).toBeUndefined();
    });

    it("preserves #EXT-X-DISCONTINUITY and #EXT-X-DISCONTINUITY-SEQUENCE tags even when stripDiscontinuity is true", () => {
      const withSeq = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-DISCONTINUITY-SEQUENCE:3",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(2, 10, "https://cdn.example.com/main/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "https://cdn.example.com/other/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "https://cdn.example.com/main/", 2),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const res = filterMediaPlaylist(withSeq, "https://cdn.example.com/index.m3u8", {
        removeAds: true,
        stripDiscontinuity: true,
      });
      expect(res.stats.removedBlocks).toBe(0);
      expect(res.stats.keptSegments).toBe(6);
      expect((res.stats as any).discontinuityStripped).toBeUndefined();
      expect(res.text).toContain("#EXT-X-DISCONTINUITY-SEQUENCE:3");
      const discMatches = res.text.match(/^#EXT-X-DISCONTINUITY$/gm);
      expect(discMatches).toHaveLength(2);
      expect(res.text).toContain("https://cdn.example.com/other/seg_0.ts");
      expect(res.text).toContain("https://cdn.example.com/main/seg_3.ts");
    });

    it("does not filter or register media/master playlists when stripDiscontinuity is true and Rule 1-4 removes 0 blocks", async () => {
      const master = [
        "#EXTM3U",
        "#EXT-X-STREAM-INF:BANDWIDTH=1000000",
        "variant1.m3u8",
      ].join("\n");
      const registerPlaylist = jest.fn(
        () => "http://127.0.0.1:12346/adfilter/id-1/0123456789abcdef.m3u8"
      );

      const masterRes = await processPlaylistRecursive("https://cdn.example.com/master.m3u8", {
        removeAds: true,
        stripDiscontinuity: true,
        fetchText: async (url) => ({
          finalUrl: url,
          text: url.includes("master") ? master : sampleVod,
        }),
        registerPlaylist,
      });
      expect(masterRes.filtered).toBe(false);
      expect(masterRes.url).toBe("https://cdn.example.com/master.m3u8");
      expect(masterRes.rewrittenChildren).toBe(0);
      expect((masterRes.stats as any)?.discontinuityStripped).toBeUndefined();
      expect(registerPlaylist).not.toHaveBeenCalled();

      const mediaRes = await processPlaylistRecursive("https://cdn.example.com/variant1.m3u8", {
        removeAds: true,
        stripDiscontinuity: true,
        fetchText: async (url) => ({ finalUrl: url, text: sampleVod }),
        registerPlaylist,
      });
      expect(mediaRes.filtered).toBe(false);
      expect(mediaRes.reason).toBe("unchanged");
      expect(mediaRes.url).toBe("https://cdn.example.com/variant1.m3u8");
      expect(registerPlaylist).not.toHaveBeenCalled();
    });

    it("preserves live guard when stripDiscontinuity is true", async () => {
      const liveText = sampleVod
        .replace("#EXT-X-PLAYLIST-TYPE:VOD\n", "")
        .replace("\n#EXT-X-ENDLIST", "");
      const resLive = filterMediaPlaylist(liveText, "https://cdn.example.com/live.m3u8", {
        removeAds: true,
        stripDiscontinuity: true,
      });
      expect(resLive.stats.isLive).toBe(true);
      expect(resLive.text).toContain("#EXT-X-DISCONTINUITY");

      const registerPlaylist = jest.fn(() => "http://127.0.0.1:12346/adfilter/x/y.m3u8");
      const recLive = await processPlaylistRecursive("https://cdn.example.com/live.m3u8", {
        removeAds: true,
        stripDiscontinuity: true,
        fetchText: async (url) => ({ finalUrl: url, text: liveText }),
        registerPlaylist,
      });
      expect(recLive.filtered).toBe(false);
      expect(recLive.reason).toBe("live");
      expect(registerPlaylist).not.toHaveBeenCalled();
    });

    it("still applies Rule 1-4 normally while keeping remaining #EXT-X-DISCONTINUITY tags even if stripDiscontinuity is true", () => {
      const rule1Playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "https://cdn.example.com/main/", 0), // 150s
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "https://cdn.example.com/ad/", 0), // 20s removed by Rule 1
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "https://cdn.example.com/main/", 15), // 150s
        "#EXT-X-ENDLIST",
      ].join("\n");

      const res = filterMediaPlaylist(rule1Playlist, "https://cdn.example.com/main/index.m3u8", {
        removeAds: true,
        stripDiscontinuity: true,
      });
      expect(res.stats.removedBlocks).toBe(1);
      expect(res.stats.keptSegments).toBe(30);
      expect(res.text).not.toContain("/ad/seg_");
      // The remaining discontinuity boundary between kept main blocks is preserved
      expect(res.text).toContain("#EXT-X-DISCONTINUITY");
    });
  });

  describe("v18 hardening: isM3u8Url, Rule 1/4, unknown duration, KEY/MAP inheritance, master concurrency & subtitles", () => {
    it("isM3u8Url inspects URL path only (rejects .m3u8 only in query/host, accepts path.m3u8?query)", () => {
      expect(isM3u8Url("https://cdn.example.com/hls/index.m3u8")).toBe(true);
      expect(isM3u8Url("https://cdn.example.com/hls/index.M3U8?token=abc&exp=123")).toBe(true);
      expect(isM3u8Url("https://cdn.example.com/hls/index.m3u8#frag")).toBe(true);

      expect(isM3u8Url("https://cdn.example.com/play?next=index.m3u8")).toBe(false);
      expect(isM3u8Url("https://cdn.example.com/video.mp4?format=.m3u8")).toBe(false);
      expect(isM3u8Url("https://a.m3u8.example.com/video.mp4")).toBe(false);
      expect(isM3u8Url("https://cdn.example.com/index.m3u8.mp4")).toBe(false);
      expect(isM3u8Url("file:///local/index.m3u8")).toBe(false);
    });

    it("Rule 1 requires BOTH neighbors >= 120s (does NOT remove single-sided first or last short block)", () => {
      // Short opening block (20s) followed by 150s main block (same prefix so Rule 2 doesn't trigger)
      const leadingShort = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(2, 10, "https://cdn.example.com/main/", 0), // 20s
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "https://cdn.example.com/main/", 2), // 150s
        "#EXT-X-ENDLIST",
      ].join("\n");
      const resLead = filterMediaPlaylist(leadingShort, "https://cdn.example.com/main/index.m3u8");
      expect(resLead.stats.removedBlocks).toBe(0);
      expect(resLead.text).toContain("seg_0.ts");

      // Short ending block (20s) preceded by 150s main block
      const trailingShort = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "https://cdn.example.com/main/", 0), // 150s
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "https://cdn.example.com/main/", 15), // 20s
        "#EXT-X-ENDLIST",
      ].join("\n");
      const resTrail = filterMediaPlaylist(trailingShort, "https://cdn.example.com/main/index.m3u8");
      expect(resTrail.stats.removedBlocks).toBe(0);
      expect(resTrail.text).toContain("seg_16.ts");
    });

    it("never removes blocks with missing or unparseable EXTINF duration", () => {
      const unknownDurPlaylist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "https://cdn.example.com/main/", 0),
        "#EXT-X-DISCONTINUITY",
        // Missing EXTINF
        "https://ads.example.com/unknown/seg_a.ts",
        "#EXT-X-DISCONTINUITY",
        // Unparseable EXTINF
        "#EXTINF:invalid,",
        "https://ads.example.com/unknown/seg_b.ts",
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "https://cdn.example.com/main/", 15),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(unknownDurPlaylist, "https://cdn.example.com/main/index.m3u8");
      expect(result.stats.removedBlocks).toBe(0);
      expect(result.text).toContain("seg_a.ts");
      expect(result.text).toContain("seg_b.ts");
    });

    it("Rule 4 distinguishes segments by #EXT-X-BYTERANGE (different ranges kept, identical repeated ranges removed)", () => {
      // Different BYTERANGE on same .mp4 file -> NOT repeated -> must NOT be removed
      const distinctByteranges = [
        "#EXTM3U",
        "#EXT-X-VERSION:4",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(10, 10, "https://cdn.example.com/p1/", 0), // 100s
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:10.0,\n#EXT-X-BYTERANGE:1000@0\nhttps://cdn.example.com/p2/media.mp4",
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn.example.com/p3/", 10), // 100s
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:10.0,\n#EXT-X-BYTERANGE:1000@1000\nhttps://cdn.example.com/p2/media.mp4",
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn.example.com/p4/", 20), // 100s
        "#EXT-X-ENDLIST",
      ].join("\n");

      const resDistinct = filterMediaPlaylist(distinctByteranges, "https://cdn.example.com/index.m3u8");
      expect(resDistinct.stats.removedBlocks).toBe(0);

      // Identical URI + BYTERANGE repeated >= 2 times -> Rule 4 removes both
      const repeatedByteranges = [
        "#EXTM3U",
        "#EXT-X-VERSION:4",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(10, 10, "https://cdn.example.com/p1/", 0), // 100s
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:10.0,\n#EXT-X-BYTERANGE:1000@0\nhttps://cdn.example.com/p2/ad.mp4",
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn.example.com/p3/", 10), // 100s
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:10.0,\n#EXT-X-BYTERANGE:1000@0\nhttps://cdn.example.com/p2/ad.mp4",
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn.example.com/p4/", 20), // 100s
        "#EXT-X-ENDLIST",
      ].join("\n");

      const resRepeated = filterMediaPlaylist(repeatedByteranges, "https://cdn.example.com/index.m3u8");
      expect(resRepeated.stats.removedBlocks).toBe(2);
      expect(resRepeated.text).not.toContain("ad.mp4");
    });

    it("preserves cross-block #EXT-X-KEY and #EXT-X-MAP declared inside a removed block when kept segments rely on them", () => {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-TARGETDURATION:10",
        '#EXT-X-KEY:METHOD=AES-128,URI="keys/initial.key"',
        '#EXT-X-MAP:URI="init/init0.mp4"',
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "main/", 0), // 150s (uses initial.key + init0.mp4)
        "#EXT-X-DISCONTINUITY",
        '#EXT-X-KEY:METHOD=AES-128,URI="keys/rotated.key"',
        '#EXT-X-MAP:URI="init/init_rotated.mp4"',
        makeSegments(2, 10, "https://ads.example.com/ad/", 0), // 20s (removed)
        "#EXT-X-DISCONTINUITY",
        // Kept block does NOT redeclare KEY or MAP -> inherits rotated.key & init_rotated.mp4!
        makeSegments(15, 10, "main/", 15), // 150s
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn.example.com/vod/index.m3u8");
      expect(result.stats.removedBlocks).toBe(1);
      expect(result.text).not.toContain("ads.example.com");

      const keyPos = result.text.indexOf('URI="https://cdn.example.com/vod/keys/rotated.key"');
      const mapPos = result.text.indexOf('URI="https://cdn.example.com/vod/init/init_rotated.mp4"');
      const keptSegPos = result.text.indexOf("https://cdn.example.com/vod/main/seg_15.ts");
      expect(keyPos).toBeGreaterThan(-1);
      expect(mapPos).toBeGreaterThan(-1);
      expect(keyPos).toBeLessThan(keptSegPos);
      expect(mapPos).toBeLessThan(keptSegPos);
    });

    it("skips TYPE=SUBTITLES MEDIA lines (never fetched or rewritten), limits master child concurrency, and prevents cycle/duplicate fetches", async () => {
      const masterUrl = "https://cdn.example.com/movie/master.m3u8";
      const subtitleLine =
        '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="中文",LANGUAGE="zh",URI="subs/zh.m3u8"';
      const masterText = [
        "#EXTM3U",
        subtitleLine,
        "#EXT-X-STREAM-INF:BANDWIDTH=1000000",
        "v1.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=2000000",
        "v2.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=3000000",
        "v3.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=4000000",
        "v4.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=5000000",
        "v5.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=6000000",
        "v6.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=7000000",
        "cycle.m3u8",
      ].join("\n");

      const adMedia = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(15, 10, "main/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(2, 10, "ad/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(15, 10, "main/", 15),
        "#EXT-X-ENDLIST",
      ].join("\n");

      // Nested master that loops back to masterUrl and also references shared v1.m3u8
      const cycleMaster = [
        "#EXTM3U",
        "#EXT-X-STREAM-INF:BANDWIDTH=500000",
        "master.m3u8",
        "#EXT-X-STREAM-INF:BANDWIDTH=1000000",
        "v1.m3u8",
      ].join("\n");

      let inFlight = 0;
      let maxInFlight = 0;
      const fetchCounts = new Map<string, number>();
      const stored: Record<string, string> = {};
      let seq = 0;

      const res = await processPlaylistRecursive(masterUrl, {
        concurrency: 3,
        fetchText: async (url) => {
          fetchCounts.set(url, (fetchCounts.get(url) || 0) + 1);
          inFlight += 1;
          if (inFlight > maxInFlight) maxInFlight = inFlight;
          await new Promise((r) => setTimeout(r, 10));
          inFlight -= 1;

          if (url === masterUrl) return { finalUrl: url, text: masterText };
          if (url.endsWith("/cycle.m3u8")) return { finalUrl: url, text: cycleMaster };
          return { finalUrl: url, text: adMedia };
        },
        registerPlaylist: (body) => {
          seq += 1;
          const localUrl = `http://127.0.0.1:12346/adfilter/c-${seq}/0123456789abcdef.m3u8`;
          stored[localUrl] = body;
          return localUrl;
        },
      });

      expect(res.filtered).toBe(true);
      // Bounded concurrency <= 3
      expect(maxInFlight).toBeLessThanOrEqual(3);
      // Subtitles must NOT be fetched and line must remain untouched
      expect(fetchCounts.has("https://cdn.example.com/movie/subs/zh.m3u8")).toBe(false);
      expect(stored[res.url]).toContain(subtitleLine);
      // Cycle back to masterUrl and duplicate reference to v1.m3u8 must NOT re-fetch
      expect(fetchCounts.get(masterUrl)).toBe(1);
      expect(fetchCounts.get("https://cdn.example.com/movie/v1.m3u8")).toBe(1);
    });
  });

  describe("Rule 4 query normalization & Rule 5 ad-path detection (multi-source ads)", () => {
    it("Rule 4 matches repeated ad blocks even when signed query tokens differ", () => {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(10, 10, "https://cdn-a.example.com/part1/", 0), // 100s
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:10.000,",
        "https://cdn-a.example.com/20261003/84_9109598f/2000k/hls/ad0.ts?token=aaa&t=1",
        "#EXTINF:15.800,",
        "https://cdn-a.example.com/20261003/84_9109598f/2000k/hls/ad1.ts?token=aaa&t=1",
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-a.example.com/part2/", 10), // 100s
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:10.000,",
        "https://cdn-a.example.com/20261003/84_9109598f/2000k/hls/ad0.ts?token=bbb&t=2",
        "#EXTINF:15.800,",
        "https://cdn-a.example.com/20261003/84_9109598f/2000k/hls/ad1.ts?token=bbb&t=2",
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-a.example.com/part3/", 20), // 100s
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-a.example.com/part4/", 30), // 100s
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn-a.example.com/index.m3u8");
      expect(result.stats.removedBlocks).toBe(2);
      expect(result.stats.safetyTripped).toBe(false);
      expect(result.text).not.toContain("84_9109598f");
    });

    it("Rule 5 removes short single-occurrence ad block with explicit ad path token without dominant prefix", () => {
      const playlist = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        "#EXTINF:10.000,",
        "https://cdn-ad.example.com/adjump/promo_01.ts",
        "#EXTINF:10.000,",
        "https://cdn-ad.example.com/adjump/promo_02.ts",
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-1.example.com/part1/", 0), // 100s
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-2.example.com/part2/", 10), // 100s
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-3.example.com/part3/", 20), // 100s
        "#EXT-X-ENDLIST",
      ].join("\n");

      const result = filterMediaPlaylist(playlist, "https://cdn-1.example.com/index.m3u8");
      expect(result.stats.removedBlocks).toBe(1);
      expect(result.stats.safetyTripped).toBe(false);
      expect(result.text).not.toContain("adjump/promo_");
      expect(result.text).toContain("part1/seg_0.ts");
    });

    it("Rule 5 does NOT false-positive on words like upload/download/blade/broadcast or when >=20% match", () => {
      const benignWords = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        "#EXTINF:10.000,",
        "https://cdn.example.com/upload/blade_01.ts",
        "#EXTINF:10.000,",
        "https://cdn.example.com/download/broadcast_02.ts",
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-1.example.com/part1/", 0),
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn-2.example.com/part2/", 10),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const resBenign = filterMediaPlaylist(benignWords, "https://cdn.example.com/index.m3u8");
      expect(resBenign.stats.removedBlocks).toBe(0);

      const mostlyAdNamed = [
        "#EXTM3U",
        "#EXT-X-TARGETDURATION:10",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        makeSegments(10, 10, "https://cdn.example.com/ad/ep1/", 0), // 100% match /ad/
        "#EXT-X-DISCONTINUITY",
        makeSegments(10, 10, "https://cdn.example.com/ad/ep2/", 10),
        "#EXT-X-ENDLIST",
      ].join("\n");

      const resMajority = filterMediaPlaylist(mostlyAdNamed, "https://cdn.example.com/index.m3u8");
      expect(resMajority.stats.removedBlocks).toBe(0);
    });
  });
});
