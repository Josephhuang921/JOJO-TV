/**
 * Pure helper classifying video sources by known ad-filter compatibility.
 * Zero React Native dependencies so it runs identically in app and Jest.
 */

export type SourceAdFilterBadge = "可去廣告" | "廣告難去除" | null;

const FRIENDLY_KEYWORDS = ["量子", "非凡影视", "非凡影視", "ikun"];
const HARD_KEYWORDS = ["电影天堂", "電影天堂"];

const normalizeSourceName = (sourceName?: string | null): string =>
  (sourceName || "").trim().toLowerCase();

export function isAdFilterFriendlySource(sourceName?: string | null): boolean {
  const normalized = normalizeSourceName(sourceName);
  if (!normalized) return false;
  return FRIENDLY_KEYWORDS.some((kw) => normalized.includes(kw));
}

export function isMovieHeavenSource(sourceName?: string | null): boolean {
  const normalized = normalizeSourceName(sourceName);
  if (!normalized) return false;
  return HARD_KEYWORDS.some((kw) => normalized.includes(kw));
}

export function getSourceAdFilterBadge(sourceName?: string | null): SourceAdFilterBadge {
  const normalized = normalizeSourceName(sourceName);
  if (!normalized) return null;
  if (FRIENDLY_KEYWORDS.some((kw) => normalized.includes(kw))) {
    return "可去廣告";
  }
  if (HARD_KEYWORDS.some((kw) => normalized.includes(kw))) {
    return "廣告難去除";
  }
  return null;
}
