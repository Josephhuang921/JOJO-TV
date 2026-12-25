import {
  DEFAULT_MAX_SEARCH_VARIANTS,
  _SCRIPT_MAP_SIZE,
  generateSearchVariants,
  stripBracketedSubtitleAndPunctuation,
  stripSeasonEpisodeSuffix,
  toSimplified,
  toTraditional,
} from "../searchVariants";

describe("searchVariants", () => {
  it("has a compact, clean, non-redundant S<->T mapping", () => {
    expect(_SCRIPT_MAP_SIZE.pairStringLength % 2).toBe(0);
    expect(_SCRIPT_MAP_SIZE.s2t).toBe(_SCRIPT_MAP_SIZE.pairStringLength / 2);
    expect(_SCRIPT_MAP_SIZE.t2s).toBe(_SCRIPT_MAP_SIZE.pairStringLength / 2);
    expect(_SCRIPT_MAP_SIZE.s2t).toBeLessThan(800);
  });

  it("returns empty array for blank inputs", () => {
    expect(generateSearchVariants("")).toEqual([]);
    expect(generateSearchVariants("   ")).toEqual([]);
  });

  it("strips season, part, and episode suffixes (bare and bracketed)", () => {
    expect(stripSeasonEpisodeSuffix("慶餘年 第二季")).toBe("慶餘年");
    expect(stripSeasonEpisodeSuffix("封神第一部")).toBe("封神");
    expect(stripSeasonEpisodeSuffix("怪奇物語 第4集")).toBe("怪奇物語");
    expect(stripSeasonEpisodeSuffix("怪奇物語（第四季）")).toBe("怪奇物語");
    expect(stripSeasonEpisodeSuffix("Dark Season 3")).toBe("Dark");
    expect(stripSeasonEpisodeSuffix("Breaking Bad S05")).toBe("Breaking Bad");
    expect(stripSeasonEpisodeSuffix("Breaking Bad S05E14")).toBe("Breaking Bad");
    expect(stripSeasonEpisodeSuffix("Attack on Titan EP12")).toBe("Attack on Titan");
    expect(stripSeasonEpisodeSuffix("Dune Part 2")).toBe("Dune");
    expect(stripSeasonEpisodeSuffix("Dune Part II")).toBe("Dune");
    expect(stripSeasonEpisodeSuffix("進擊的巨人 [Season 4]")).toBe("進擊的巨人");
  });

  it("strips bracketed subtitles and redundant whitespace/punctuation", () => {
    expect(stripBracketedSubtitleAndPunctuation("沙丘（IMAX版）")).toBe("沙丘");
    expect(stripBracketedSubtitleAndPunctuation("繁花  (沪语版)  ")).toBe("繁花");
    expect(stripBracketedSubtitleAndPunctuation("三體【騰訊版】::")).toBe("三體");
    expect(stripBracketedSubtitleAndPunctuation("（純括號）")).toBe("（純括號）");
  });

  it("converts common film/TV characters bidirectionally between Simplified and Traditional", () => {
    expect(toSimplified("愛國劇場時間")).toBe("爱国剧场时间");
    expect(toTraditional("爱国剧场时间")).toBe("愛國劇場時間");
    expect(toSimplified("進擊的巨人")).toBe("进击的巨人");
    expect(toTraditional("进击的巨人")).toBe("進擊的巨人");
    expect(toSimplified("間諜過家家")).toBe("间谍过家家");
    expect(toTraditional("庆余年")).toBe("慶餘年");
    expect(toTraditional("狂飙")).toBe("狂飆");
    expect(toTraditional("链锯人")).toBe("鏈鋸人");
  });

  it("generates deduplicated progressive variants with original first", () => {
    const variants = generateSearchVariants("  慶餘年 第二季（精編版） ");
    expect(variants[0]).toBe("慶餘年 第二季（精編版）");
    expect(variants).toContain("慶餘年");
    expect(variants).toContain("慶餘年 第二季");
    expect(variants).toContain("庆余年");
    expect(variants.length).toBeLessThanOrEqual(DEFAULT_MAX_SEARCH_VARIANTS);

    // No duplicates under case/whitespace/fullwidth normalization
    expect(new Set(variants.map((v) => v.toLowerCase())).size).toBe(variants.length);
  });

  it("respects custom maxVariants limit", () => {
    const capped = generateSearchVariants("慶餘年 第二季（精編版）", { maxVariants: 3 });
    expect(capped).toHaveLength(3);
    expect(capped[0]).toBe("慶餘年 第二季（精編版）");

    const single = generateSearchVariants("慶餘年 第二季", { maxVariants: 1 });
    expect(single).toEqual(["慶餘年 第二季"]);

    const clamped = generateSearchVariants("慶餘年", { maxVariants: 0 });
    expect(clamped).toEqual(["慶餘年"]);
  });

  it("does not duplicate identical variants when title has no suffix, brackets, or S/T diff", () => {
    expect(generateSearchVariants("Dark")).toEqual(["Dark"]);
    expect(generateSearchVariants("繁花")).toEqual(["繁花"]);
  });
});
