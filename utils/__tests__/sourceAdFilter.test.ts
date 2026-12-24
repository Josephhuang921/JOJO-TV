import {
  getSourceAdFilterBadge,
  isAdFilterFriendlySource,
  isMovieHeavenSource,
} from "../sourceAdFilter";

describe("sourceAdFilter", () => {
  it("classifies ad-filter friendly sources with case and script tolerance", () => {
    expect(isAdFilterFriendlySource("量子资源")).toBe(true);
    expect(getSourceAdFilterBadge("量子资源")).toBe("可去廣告");

    expect(isAdFilterFriendlySource("非凡影视")).toBe(true);
    expect(getSourceAdFilterBadge("非凡影視")).toBe("可去廣告");

    expect(isAdFilterFriendlySource("iKun资源")).toBe(true);
    expect(isAdFilterFriendlySource("IKUN线路")).toBe(true);
    expect(getSourceAdFilterBadge("ikun")).toBe("可去廣告");
  });

  it("classifies hard-to-filter sources and movie heaven matcher", () => {
    expect(isAdFilterFriendlySource("电影天堂")).toBe(false);
    expect(isMovieHeavenSource("电影天堂资源")).toBe(true);
    expect(isMovieHeavenSource("電影天堂")).toBe(true);
    expect(isMovieHeavenSource("量子资源")).toBe(false);
    expect(getSourceAdFilterBadge("电影天堂资源")).toBe("廣告難去除");
    expect(getSourceAdFilterBadge("電影天堂")).toBe("廣告難去除");
  });

  it("returns null / false for unknown or empty source names", () => {
    expect(isAdFilterFriendlySource("未知來源")).toBe(false);
    expect(getSourceAdFilterBadge("未知來源")).toBeNull();
    expect(getSourceAdFilterBadge("")).toBeNull();
    expect(getSourceAdFilterBadge(undefined)).toBeNull();
    expect(getSourceAdFilterBadge(null)).toBeNull();
  });
});
