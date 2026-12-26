jest.mock("@react-native-async-storage/async-storage", () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

import { API, shouldUseDoubanRecommends } from "../api";

const makeItems = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    title: `Title-${i}`,
    poster: `https://img.example.com/${i}.jpg`,
    rate: "8.0",
  }));

describe("API.getDoubanData v10 routing and hasMore hint", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  const mockFetchJson = (payload: any) => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload,
    })) as any;
  };

  it("routes movie genre tags (including v11 additions) to /api/douban/recommends with empty format", async () => {
    const genreTags = [
      "动作",
      "喜剧",
      "爱情",
      "科幻",
      "悬疑",
      "恐怖",
      "灾难",
      "剧情",
      "动画",
      "纪录片",
      "同性",
    ];
    const client = new API("http://example.local");

    for (const tag of genreTags) {
      expect(shouldUseDoubanRecommends("movie", tag)).toBe(true);
      mockFetchJson({ code: 200, message: "ok", list: makeItems(19) });

      const res = await client.getDoubanData("movie", tag, 20, 19);
      expect(global.fetch).toHaveBeenCalledWith(
        `http://example.local/api/douban/recommends?kind=movie&limit=20&start=19&category=${encodeURIComponent(tag)}&format=&region=&year=&platform=&sort=&label=`,
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
      expect(res.list).toHaveLength(19);
      expect(res.hasMore).toBe(true);
    }
  });

  it("routes tv genre tags (including v11 additions) to /api/douban/recommends with format=电视剧", async () => {
    const tvGenreTags = ["动画", "剧情", "科幻", "灾难", "纪录片"];
    const client = new API("http://example.local");

    for (const tag of tvGenreTags) {
      expect(shouldUseDoubanRecommends("tv", tag)).toBe(true);
      mockFetchJson({ code: 200, message: "ok", list: makeItems(20) });

      const res = await client.getDoubanData("tv", tag, 20, 0);

      expect(global.fetch).toHaveBeenCalledWith(
        `http://example.local/api/douban/recommends?kind=tv&limit=20&start=0&category=${encodeURIComponent(tag)}&format=${encodeURIComponent("电视剧")}&region=&year=&platform=&sort=&label=`,
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
      expect(res.list).toHaveLength(20);
      expect(res.hasMore).toBe(true);
    }
  });

  it("routes v11 region tags to /api/douban/recommends with empty category and mapped region", async () => {
    const client = new API("http://example.local");
    const cases: ["movie" | "tv", string, string][] = [
      ["tv", "台剧", "中国台湾"],
      ["tv", "泰剧", "泰国"],
      ["tv", "印度剧", "印度"],
      ["tv", "德剧", "德国"],
      ["tv", "法剧", "法国"],
      ["tv", "西班牙剧", "西班牙"],
      ["tv", "俄剧", "俄罗斯"],
      ["tv", "意大利剧", "意大利"],
      ["movie", "香港", "中国香港"],
      ["movie", "台湾", "中国台湾"],
      ["movie", "泰国", "泰国"],
      ["movie", "印度", "印度"],
      ["movie", "法国", "法国"],
    ];

    for (const [type, tag, expectedRegion] of cases) {
      expect(shouldUseDoubanRecommends(type, tag)).toBe(true);
      mockFetchJson({ code: 200, message: "ok", list: makeItems(20) });

      const format = type === "tv" ? "电视剧" : "";
      const res = await client.getDoubanData(type, tag, 20, 0);
      expect(global.fetch).toHaveBeenCalledWith(
        `http://example.local/api/douban/recommends?kind=${type}&limit=20&start=0&category=&format=${encodeURIComponent(format)}&region=${encodeURIComponent(expectedRegion)}&year=&platform=&sort=&label=`,
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
      expect(res.list).toHaveLength(20);
      expect(res.hasMore).toBe(true);
    }
  });

  it("keeps regular tags on /api/douban unchanged", async () => {
    const regularCases: ["movie" | "tv", string][] = [
      ["movie", "热门"],
      ["movie", "华语"],
      ["movie", "top250"],
      ["tv", "热门"],
      ["tv", "美剧"],
      ["tv", "日本动画"],
      ["tv", "综艺"],
      ["tv", "动作"],
    ];
    const client = new API("http://example.local");

    for (const [type, tag] of regularCases) {
      expect(shouldUseDoubanRecommends(type, tag)).toBe(false);
      mockFetchJson({ code: 200, message: "ok", list: makeItems(20) });

      const res = await client.getDoubanData(type, tag, 20, 0);
      expect(global.fetch).toHaveBeenCalledWith(
        `http://example.local/api/douban?type=${type}&tag=${encodeURIComponent(tag)}&pageSize=20&pageStart=0`,
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
      expect(res.hasMore).toBeUndefined();
    }
  });

  it("sets hasMore based on >= 15 threshold on recommends path and handles empty/invalid list", async () => {
    const client = new API("http://example.local");

    mockFetchJson({ code: 200, message: "ok", list: makeItems(19) });
    expect((await client.getDoubanData("movie", "动作", 20, 0)).hasMore).toBe(true);

    mockFetchJson({ code: 200, message: "ok", list: makeItems(15) });
    expect((await client.getDoubanData("movie", "动作", 20, 0)).hasMore).toBe(true);

    mockFetchJson({ code: 200, message: "ok", list: makeItems(14) });
    expect((await client.getDoubanData("movie", "动作", 20, 0)).hasMore).toBe(false);

    mockFetchJson({ code: 200, message: "ok", list: [] });
    const emptyRes = await client.getDoubanData("movie", "动作", 20, 40);
    expect(emptyRes.list).toEqual([]);
    expect(emptyRes.hasMore).toBe(false);

    mockFetchJson({ code: 200, message: "ok", list: null });
    const nullRes = await client.getDoubanData("tv", "动画", 20, 0);
    expect(nullRes.list).toEqual([]);
    expect(nullRes.hasMore).toBe(false);
  });
});
