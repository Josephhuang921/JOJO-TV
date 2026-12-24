import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Channel } from "./m3u";

/**
 * EPG source: https://epg.pw/xmltv/epg_TW.xml
 * (Public XMLTV, Traditional Chinese, ~329 channels / ~50k programmes / ~19MB).
 * Note: iptv-org's official prebuilt guide was discontinued and kanya guide had 0%
 * match rate for Taiwan channels, so epg.pw is used instead.
 */
export const EPG_SOURCE_URL = "https://epg.pw/xmltv/epg_TW.xml";
export const EPG_CACHE_KEY = "epgCache:v1";
export const EPG_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const EPG_FETCH_TIMEOUT_MS = 20000; // 20 seconds
export const EPG_MAX_BYTES = 30 * 1024 * 1024; // 30 MB stream safety limit
export const EPG_MAX_PROGRAMMES_PER_CHANNEL = 60;
export const EPG_WINDOW_PAST_MS = 0; // keep ongoing/future programmes (stop > now)
export const EPG_WINDOW_FUTURE_MS = 12 * 60 * 60 * 1000; // now + 12h
export const EPG_PARSE_YIELD_INTERVAL = 2000;
export const EPG_RETRY_BASE_DELAY_MS = 30 * 1000; // 30s initial failure backoff
export const EPG_RETRY_MAX_DELAY_MS = 5 * 60 * 1000; // 5min max backoff
export const EPG_MAX_CONSECUTIVE_RETRIES = 6;

/**
 * Exponential backoff delay for failed EPG fetches (30s, 60s, 120s, 240s, capped at 5min).
 */
export function computeEpgRetryDelayMs(
  failureCount: number,
  baseMs: number = EPG_RETRY_BASE_DELAY_MS,
  maxMs: number = EPG_RETRY_MAX_DELAY_MS
): number {
  const safeFailures =
    Number.isFinite(failureCount) && failureCount > 0 ? Math.floor(failureCount) : 1;
  const exp = Math.min(20, safeFailures - 1);
  return Math.min(maxMs, baseMs * Math.pow(2, exp));
}

/**
 * Return true when an EPG fetch timestamp has expired past its TTL (6h default).
 */
export function isEpgExpired(
  fetchedAt: number,
  now: number = Date.now(),
  ttlMs: number = EPG_CACHE_TTL_MS
): boolean {
  if (!Number.isFinite(fetchedAt) || fetchedAt <= 0 || !Number.isFinite(now)) {
    return true;
  }
  return now - fetchedAt >= ttlMs;
}

export const TVG_ID_EPG_ALIASES: Record<string, string[]> = {
  AXNAsia: ["AXN"],
  BeautifulLifeTV: ["人間衛視"],
  CinemaxAsia: ["CINEMAX"],
  CTiVariety: ["中天綜合台"],
  CTS: ["華視"],
  CTSNews: ["華視新聞"],
  DaAi1: ["大愛電視"],
  DaAi2: ["大愛二台"],
  DiscoveryAsiaTaiwan: ["Discovery Asia", "Discovery"],
  EBCFinancialNews: ["東森財經新聞台"],
  EBCForeignMovie: ["東森洋片台"],
  EBCNews: ["東森新聞台"],
  FTV: ["民視"],
  FTVOne: ["民視第一台"],
  Good2: ["好消息2台"],
  GoodTV: ["好消息"],
  HakkaTV: ["客家電視台"],
  HBOAsia: ["HBO"],
  IndigenousTV: ["原住民族電視台"],
  PTS3: ["公視台語台"],
  SETNews: ["三立新聞台"],
  TTV: ["台視"],
  TTVNews: ["台視新聞台"],
  TVBSNews: ["TVBS 新聞台"],
  TVBSAsia: ["TVBS"],
  TaiwanIndigenousTV: ["原住民頻道"],
  WXTV: ["唯心電視台"],
};

export interface EpgProgramme {
  title: string;
  start: number; // epoch ms
  stop: number; // epoch ms
}

export interface EpgNowNext {
  now?: EpgProgramme;
  next?: EpgProgramme;
}

interface EpgCachePayload {
  fetchedAt: number;
  coveredNames: string[];
  programmesByName: Record<string, EpgProgramme[]>;
}

// ==================== Pure XMLTV Parsing Helpers ====================

const XML_NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

export function decodeXmlEntities(input: string): string {
  if (!input || input.indexOf("&") === -1) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (entity.startsWith("#")) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return XML_NAMED_ENTITIES[entity] ?? match;
  });
}

/**
 * Parse XMLTV timestamp like "20261224070000 +0800" (or without timezone, treated as +0800).
 */
export function parseXmltvTime(raw: string | undefined | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(
    /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-]\d{4}|Z))?$/i
  );
  if (!match) return null;

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10) - 1;
  const day = parseInt(match[3], 10);
  const hour = parseInt(match[4], 10);
  const minute = parseInt(match[5], 10);
  const second = parseInt(match[6], 10);
  const tz = (match[7] || "+0800").toUpperCase();

  let offsetMinutes = 8 * 60; // default +0800
  if (tz === "Z") {
    offsetMinutes = 0;
  } else {
    const sign = tz[0] === "-" ? -1 : 1;
    const tzHours = parseInt(tz.slice(1, 3), 10);
    const tzMins = parseInt(tz.slice(3, 5), 10);
    offsetMinutes = sign * (tzHours * 60 + tzMins);
  }

  const utcMs = Date.UTC(year, month, day, hour, minute, second) - offsetMinutes * 60 * 1000;
  return Number.isFinite(utcMs) ? utcMs : null;
}

export function normalizeChannelName(name: string | undefined | null): string {
  if (!name) return "";
  return name
    .replace(/\(\s*(?:\d{3,4}[pi]|hd|fhd|uhd|4k|sd|geo-blocked|not\s*24\/7|alt)\s*\)/gi, "")
    .replace(/\[\s*(?:geo-blocked|not\s*24\/7|hd|fhd|uhd|4k|sd)\s*\]/gi, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

export function getTvgIdBase(tvgId?: string | null): string {
  if (!tvgId) return "";
  const atIndex = tvgId.indexOf("@");
  const base = atIndex >= 0 ? tvgId.slice(0, atIndex) : tvgId;
  return base.trim();
}

function lookupTvgIdAliases(tvgId?: string | null): string[] {
  const base = getTvgIdBase(tvgId);
  if (!base) return [];
  if (TVG_ID_EPG_ALIASES[base]) {
    return TVG_ID_EPG_ALIASES[base];
  }
  const dotIdx = base.indexOf(".");
  if (dotIdx > 0) {
    const prefix = base.slice(0, dotIdx);
    if (TVG_ID_EPG_ALIASES[prefix]) {
      return TVG_ID_EPG_ALIASES[prefix];
    }
  }
  return [];
}

const XML_ATTR_REGEX_CACHE: Record<string, RegExp> = {
  id: /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
  channel: /(?:^|\s)channel\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
  start: /(?:^|\s)start\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
  stop: /(?:^|\s)stop\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
};

function getXmlAttr(attrs: string, name: string): string | null {
  let re = XML_ATTR_REGEX_CACHE[name];
  if (!re) {
    re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
    XML_ATTR_REGEX_CACHE[name] = re;
  }
  const m = re.exec(attrs);
  if (!m) return null;
  return decodeXmlEntities(m[1] ?? m[2] ?? "");
}

function isTagBoundaryChar(ch: string | undefined): boolean {
  return ch === ">" || ch === "/" || ch === " " || ch === "\t" || ch === "\r" || ch === "\n";
}

function isSelfClosingTag(xml: string, openEndIdx: number, gtIdx: number): boolean {
  let i = gtIdx - 1;
  while (i >= openEndIdx) {
    const ch = xml[i];
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      i -= 1;
      continue;
    }
    return ch === "/";
  }
  return false;
}

function extractFirstTagText(block: string, tagName: string): string | null {
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let searchPos = 0;

  while (searchPos < block.length) {
    const startIdx = block.indexOf(openToken, searchPos);
    if (startIdx === -1) return null;
    const openEnd = startIdx + openToken.length;
    if (!isTagBoundaryChar(block[openEnd])) {
      searchPos = openEnd;
      continue;
    }
    const gtIdx = block.indexOf(">", openEnd);
    if (gtIdx === -1) return null;
    if (isSelfClosingTag(block, openEnd, gtIdx)) {
      searchPos = gtIdx + 1;
      continue;
    }
    const closeIdx = block.indexOf(closeToken, gtIdx + 1);
    if (closeIdx === -1) return null;
    return decodeXmlEntities(block.slice(gtIdx + 1, closeIdx).trim());
  }
  return null;
}

function extractAllTagTexts(block: string, tagName: string): string[] {
  const results: string[] = [];
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let searchPos = 0;

  while (searchPos < block.length) {
    const startIdx = block.indexOf(openToken, searchPos);
    if (startIdx === -1) break;
    const openEnd = startIdx + openToken.length;
    if (!isTagBoundaryChar(block[openEnd])) {
      searchPos = openEnd;
      continue;
    }
    const gtIdx = block.indexOf(">", openEnd);
    if (gtIdx === -1) break;
    if (isSelfClosingTag(block, openEnd, gtIdx)) {
      searchPos = gtIdx + 1;
      continue;
    }
    const closeIdx = block.indexOf(closeToken, gtIdx + 1);
    if (closeIdx === -1) break;
    const text = decodeXmlEntities(block.slice(gtIdx + 1, closeIdx).trim());
    if (text) results.push(text);
    searchPos = closeIdx + closeToken.length;
  }
  return results;
}

function buildNormalizedToCanonical(wantedDisplayNames: Set<string>): Map<string, string> {
  const normalizedToCanonical = new Map<string, string>();
  for (const name of wantedDisplayNames) {
    const norm = normalizeChannelName(name);
    if (norm && !normalizedToCanonical.has(norm)) {
      normalizedToCanonical.set(norm, name);
    }
  }
  return normalizedToCanonical;
}

function findFirstTagIndex(xmlText: string, openToken: string): number {
  let pos = 0;
  while (pos < xmlText.length) {
    const idx = xmlText.indexOf(openToken, pos);
    if (idx === -1) return -1;
    const end = idx + openToken.length;
    if (isTagBoundaryChar(xmlText[end])) {
      return idx;
    }
    pos = end;
  }
  return -1;
}

function scanXmltvChannels(
  xmlText: string,
  wantedDisplayNames: Set<string>,
  normalizedToCanonical: Map<string, string>,
  scanLimit: number = xmlText.length
): Map<string, string[]> {
  const xmltvIdToWanted = new Map<string, string[]>();
  const limit = Math.min(scanLimit, xmlText.length);
  let pos = 0;
  const chClose = "</channel>";
  while (pos < limit) {
    const openIdx = xmlText.indexOf("<channel", pos);
    if (openIdx === -1 || openIdx >= limit) break;
    const openEnd = openIdx + 8;
    if (!isTagBoundaryChar(xmlText[openEnd])) {
      pos = openEnd;
      continue;
    }
    const gtIdx = xmlText.indexOf(">", openEnd);
    if (gtIdx === -1 || gtIdx >= limit) break;
    if (isSelfClosingTag(xmlText, openEnd, gtIdx)) {
      pos = gtIdx + 1;
      continue;
    }
    const closeIdx = xmlText.indexOf(chClose, gtIdx + 1);
    if (closeIdx === -1 || closeIdx >= limit) break;

    const attrs = xmlText.slice(openEnd, gtIdx);
    const channelId = getXmlAttr(attrs, "id");
    if (channelId) {
      const body = xmlText.slice(gtIdx + 1, closeIdx);
      const displayNames = extractAllTagTexts(body, "display-name");
      const matched = new Set<string>();
      for (const dn of displayNames) {
        const norm = normalizeChannelName(dn);
        if (norm) {
          const canonical = normalizedToCanonical.get(norm);
          if (canonical) matched.add(canonical);
        } else if (wantedDisplayNames.has(dn)) {
          matched.add(dn);
        }
      }
      if (matched.size > 0) {
        xmltvIdToWanted.set(channelId, Array.from(matched));
      }
    }
    pos = closeIdx + chClose.length;
  }
  return xmltvIdToWanted;
}

function processProgrammeElement(
  xmlText: string,
  openEnd: number,
  gtIdx: number,
  closeIdx: number,
  xmltvIdToWanted: Map<string, string[]>,
  windowStart: number,
  windowEnd: number,
  result: Map<string, EpgProgramme[]>
): void {
  const attrs = xmlText.slice(openEnd, gtIdx);
  const channelId = getXmlAttr(attrs, "channel");
  const matchedNames = channelId ? xmltvIdToWanted.get(channelId) : undefined;
  if (!matchedNames) return;

  const start = parseXmltvTime(getXmlAttr(attrs, "start"));
  const stop = parseXmltvTime(getXmlAttr(attrs, "stop"));
  if (start !== null && stop !== null && stop > windowStart && start < windowEnd && stop > start) {
    const body = xmlText.slice(gtIdx + 1, closeIdx);
    const title = extractFirstTagText(body, "title");
    if (title) {
      const prog: EpgProgramme = { title, start, stop };
      for (const wantedName of matchedNames) {
        let list = result.get(wantedName);
        if (!list) {
          list = [];
          result.set(wantedName, list);
        }
        list.push(prog);
      }
    }
  }
}

function finalizeProgrammesMap(result: Map<string, EpgProgramme[]>): Map<string, EpgProgramme[]> {
  for (const [name, list] of result.entries()) {
    list.sort((a, b) => a.start - b.start);
    if (list.length > EPG_MAX_PROGRAMMES_PER_CHANNEL) {
      result.set(name, list.slice(0, EPG_MAX_PROGRAMMES_PER_CHANNEL));
    }
  }
  return result;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Parse XMLTV text using fast linear indexOf scanning (safe for ~19MB / 50k programmes).
 * Keeps only channels matching `wantedDisplayNames` (deduplicated by normalized name),
 * filtered to stop > now and start < now + 12h, capped at 60 programmes per channel.
 * Returns Map<canonicalWantedDisplayName, EpgProgramme[]>.
 */
export function parseXmltvProgrammes(
  xmlText: string,
  wantedDisplayNames: Set<string>,
  now = Date.now()
): Map<string, EpgProgramme[]> {
  const result = new Map<string, EpgProgramme[]>();
  if (!xmlText || !wantedDisplayNames || wantedDisplayNames.size === 0) {
    return result;
  }
  const firstProgrammeIdx = findFirstTagIndex(xmlText, "<programme");
  if (firstProgrammeIdx === -1 || xmlText.indexOf("<channel") === -1) {
    return result;
  }

  const normalizedToCanonical = buildNormalizedToCanonical(wantedDisplayNames);
  const xmltvIdToWanted = scanXmltvChannels(
    xmlText,
    wantedDisplayNames,
    normalizedToCanonical,
    firstProgrammeIdx
  );
  if (xmltvIdToWanted.size === 0) {
    return result;
  }

  const windowStart = now - EPG_WINDOW_PAST_MS;
  const windowEnd = now + EPG_WINDOW_FUTURE_MS;
  const progClose = "</programme>";
  let pos = firstProgrammeIdx;

  while (pos < xmlText.length) {
    const openIdx = xmlText.indexOf("<programme", pos);
    if (openIdx === -1) break;
    const openEnd = openIdx + 10;
    if (!isTagBoundaryChar(xmlText[openEnd])) {
      pos = openEnd;
      continue;
    }
    const gtIdx = xmlText.indexOf(">", openEnd);
    if (gtIdx === -1) break;
    if (isSelfClosingTag(xmlText, openEnd, gtIdx)) {
      pos = gtIdx + 1;
      continue;
    }
    const closeIdx = xmlText.indexOf(progClose, gtIdx + 1);
    if (closeIdx === -1) break;

    processProgrammeElement(
      xmlText,
      openEnd,
      gtIdx,
      closeIdx,
      xmltvIdToWanted,
      windowStart,
      windowEnd,
      result
    );

    pos = closeIdx + progClose.length;
  }

  return finalizeProgrammesMap(result);
}

/**
 * Chunked async XMLTV parser that yields to the event loop every `yieldInterval`
 * scanned `<programme>` elements. Produces identical results to `parseXmltvProgrammes`.
 */
export async function parseXmltvProgrammesAsync(
  xmlText: string,
  wantedDisplayNames: Set<string>,
  now = Date.now(),
  yieldInterval = EPG_PARSE_YIELD_INTERVAL
): Promise<Map<string, EpgProgramme[]>> {
  const result = new Map<string, EpgProgramme[]>();
  if (!xmlText || !wantedDisplayNames || wantedDisplayNames.size === 0) {
    return result;
  }
  const firstProgrammeIdx = findFirstTagIndex(xmlText, "<programme");
  if (firstProgrammeIdx === -1 || xmlText.indexOf("<channel") === -1) {
    return result;
  }

  const normalizedToCanonical = buildNormalizedToCanonical(wantedDisplayNames);
  const xmltvIdToWanted = scanXmltvChannels(
    xmlText,
    wantedDisplayNames,
    normalizedToCanonical,
    firstProgrammeIdx
  );
  if (xmltvIdToWanted.size === 0) {
    return result;
  }

  const windowStart = now - EPG_WINDOW_PAST_MS;
  const windowEnd = now + EPG_WINDOW_FUTURE_MS;
  const progClose = "</programme>";
  const safeYieldInterval = yieldInterval > 0 ? yieldInterval : EPG_PARSE_YIELD_INTERVAL;
  let pos = firstProgrammeIdx;
  let scanned = 0;

  while (pos < xmlText.length) {
    const openIdx = xmlText.indexOf("<programme", pos);
    if (openIdx === -1) break;
    const openEnd = openIdx + 10;
    if (!isTagBoundaryChar(xmlText[openEnd])) {
      pos = openEnd;
      continue;
    }
    const gtIdx = xmlText.indexOf(">", openEnd);
    if (gtIdx === -1) break;
    if (isSelfClosingTag(xmlText, openEnd, gtIdx)) {
      pos = gtIdx + 1;
      scanned += 1;
      if (scanned % safeYieldInterval === 0) {
        await yieldToEventLoop();
      }
      continue;
    }
    const closeIdx = xmlText.indexOf(progClose, gtIdx + 1);
    if (closeIdx === -1) break;

    processProgrammeElement(
      xmlText,
      openEnd,
      gtIdx,
      closeIdx,
      xmltvIdToWanted,
      windowStart,
      windowEnd,
      result
    );

    pos = closeIdx + progClose.length;
    scanned += 1;
    if (scanned % safeYieldInterval === 0) {
      await yieldToEventLoop();
    }
  }

  return finalizeProgrammesMap(result);
}

export function getNowNext(
  programmes: EpgProgramme[] | undefined | null,
  now = Date.now()
): EpgNowNext {
  if (!programmes || programmes.length === 0) {
    return {};
  }

  let nowProg: EpgProgramme | undefined;
  let nextProg: EpgProgramme | undefined;

  for (let i = 0; i < programmes.length; i++) {
    const p = programmes[i];
    if (p.start <= now && now < p.stop) {
      if (!nowProg || p.start < nowProg.start) {
        nowProg = p;
      }
      continue;
    }
    if (p.start > now && (!nextProg || p.start < nextProg.start)) {
      nextProg = p;
    }
  }

  if (nowProg && nextProg && nextProg.start < nowProg.stop) {
    nextProg = undefined;
    for (let i = 0; i < programmes.length; i++) {
      const p = programmes[i];
      if (p.start > now && p.start >= nowProg.stop && (!nextProg || p.start < nextProg.start)) {
        nextProg = p;
      }
    }
  }

  return {
    ...(nowProg ? { now: { title: nowProg.title, start: nowProg.start, stop: nowProg.stop } } : {}),
    ...(nextProg
      ? { next: { title: nextProg.title, start: nextProg.start, stop: nextProg.stop } }
      : {}),
  };
}

export function getChannelEpgCandidates(channel: Pick<Channel, "name" | "tvgId">): string[] {
  const candidates: string[] = [];
  for (const alias of lookupTvgIdAliases(channel.tvgId)) {
    if (!candidates.includes(alias)) candidates.push(alias);
  }
  const normalizedName = normalizeChannelName(channel.name);
  if (normalizedName && !candidates.includes(channel.name.trim())) {
    candidates.push(channel.name.trim());
  }
  return candidates;
}

function mapProgrammesToChannels(
  channels: Channel[],
  programmesByName: Map<string, EpgProgramme[]>
): Map<string, EpgProgramme[]> {
  const out = new Map<string, EpgProgramme[]>();
  if (programmesByName.size === 0 || channels.length === 0) {
    return out;
  }

  // Also index normalized keys for resilient fallback matching
  const byNorm = new Map<string, EpgProgramme[]>();
  for (const [key, list] of programmesByName.entries()) {
    const norm = normalizeChannelName(key);
    if (norm && !byNorm.has(norm)) {
      byNorm.set(norm, list);
    }
  }

  for (const ch of channels) {
    const candidates = getChannelEpgCandidates(ch);
    for (const cand of candidates) {
      const exact = programmesByName.get(cand);
      if (exact && exact.length > 0) {
        out.set(ch.id, exact);
        break;
      }
      const norm = normalizeChannelName(cand);
      const normHit = norm ? byNorm.get(norm) : undefined;
      if (normHit && normHit.length > 0) {
        out.set(ch.id, normHit);
        break;
      }
    }
  }

  return out;
}

// ==================== Cache & Fetch Wrapper ====================

interface InFlightEpgRequest {
  promise: Promise<Map<string, EpgProgramme[]>>;
  coveredNames: Set<string>;
}

let memoryCache: EpgCachePayload | null = null;
const activeInFlightRequests: InFlightEpgRequest[] = [];

function isCacheFresh(payload: EpgCachePayload | null, now: number): payload is EpgCachePayload {
  if (
    !payload ||
    typeof payload.fetchedAt !== "number" ||
    !Number.isFinite(payload.fetchedAt) ||
    payload.fetchedAt <= 0 ||
    !payload.programmesByName ||
    typeof payload.programmesByName !== "object" ||
    !Array.isArray(payload.coveredNames)
  ) {
    return false;
  }
  return now - payload.fetchedAt < EPG_CACHE_TTL_MS && now >= payload.fetchedAt - 60_000;
}

function setCoversChannels(coveredSet: Set<string>, channels: Channel[]): boolean {
  for (const ch of channels) {
    for (const cand of getChannelEpgCandidates(ch)) {
      const norm = normalizeChannelName(cand);
      if (norm && !coveredSet.has(norm)) {
        return false;
      }
    }
  }
  return true;
}

function cacheCoversChannels(payload: EpgCachePayload, channels: Channel[]): boolean {
  return setCoversChannels(new Set(payload.coveredNames), channels);
}

function collectNormalizedNames(names: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const name of names) {
    const norm = normalizeChannelName(name);
    if (norm) out.add(norm);
  }
  return Array.from(out);
}

function recordToMap(record: Record<string, EpgProgramme[]>): Map<string, EpgProgramme[]> {
  const map = new Map<string, EpgProgramme[]>();
  for (const [k, v] of Object.entries(record)) {
    if (Array.isArray(v)) {
      map.set(k, v);
    }
  }
  return map;
}

function mapToNormalizedRecord(map: Map<string, EpgProgramme[]>): Record<string, EpgProgramme[]> {
  const rec: Record<string, EpgProgramme[]> = {};
  for (const [k, v] of map.entries()) {
    const norm = normalizeChannelName(k);
    if (norm && !rec[norm]) {
      rec[norm] = v;
    }
  }
  return rec;
}

function isValidProgrammeItem(item: unknown): item is EpgProgramme {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  const p = item as Record<string, unknown>;
  return (
    typeof p.title === "string" &&
    p.title.length > 0 &&
    typeof p.start === "number" &&
    Number.isFinite(p.start) &&
    typeof p.stop === "number" &&
    Number.isFinite(p.stop) &&
    p.stop > p.start
  );
}

/**
 * Read and sanitize cached EPG payload entry-by-entry so a single corrupt channel
 * or programme entry is skipped instead of invalidating the entire cache.
 */
async function readCacheFromStorage(): Promise<EpgCachePayload | null> {
  try {
    const raw = await AsyncStorage.getItem(EPG_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      typeof parsed.fetchedAt !== "number" ||
      !Number.isFinite(parsed.fetchedAt) ||
      parsed.fetchedAt <= 0 ||
      !parsed.programmesByName ||
      typeof parsed.programmesByName !== "object" ||
      Array.isArray(parsed.programmesByName) ||
      !Array.isArray(parsed.coveredNames)
    ) {
      return null;
    }

    const sanitizedCoveredNames: string[] = [];
    const seenCovered = new Set<string>();
    for (const entry of parsed.coveredNames) {
      if (typeof entry === "string" && entry.length > 0 && !seenCovered.has(entry)) {
        seenCovered.add(entry);
        sanitizedCoveredNames.push(entry);
      }
    }

    const sanitizedProgrammes: Record<string, EpgProgramme[]> = {};
    for (const [key, list] of Object.entries(parsed.programmesByName as Record<string, unknown>)) {
      if (!key || !Array.isArray(list)) continue;
      const validList: EpgProgramme[] = [];
      for (const item of list) {
        if (isValidProgrammeItem(item)) {
          validList.push({
            title: item.title,
            start: item.start,
            stop: item.stop,
          });
        }
      }
      if (validList.length > 0) {
        sanitizedProgrammes[key] = validList;
      }
    }

    return {
      fetchedAt: parsed.fetchedAt,
      coveredNames: sanitizedCoveredNames,
      programmesByName: sanitizedProgrammes,
    };
  } catch {
    return null;
  }
}

function writeCacheToStorageSilent(payload: EpgCachePayload): void {
  try {
    AsyncStorage.setItem(EPG_CACHE_KEY, JSON.stringify(payload)).catch(() => {});
  } catch {
    // Silent failure
  }
}

function estimateUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).byteLength;
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

async function readEpgResponseWithLimit(
  resp: Response,
  maxBytes: number,
  controller: AbortController | null
): Promise<string | null> {
  const contentLengthHeader = resp.headers?.get?.("content-length");
  if (contentLengthHeader) {
    const declaredBytes = parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      try {
        controller?.abort();
      } catch {
        // Ignore abort errors
      }
      return null;
    }
  }

  const body = (resp as unknown as {
    body?: {
      getReader?: () => {
        read: () => Promise<{ done: boolean; value?: Uint8Array }>;
        cancel?: () => Promise<unknown>;
      };
    };
  }).body;

  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    const decoder = typeof TextDecoder !== "undefined" ? new TextDecoder("utf-8") : null;
    let totalBytes = 0;
    let text = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          try {
            await reader.cancel?.();
          } catch {
            // Ignore cancel errors
          }
          try {
            controller?.abort();
          } catch {
            // Ignore abort errors
          }
          return null;
        }
        if (decoder) {
          text += decoder.decode(value, { stream: true });
        } else {
          text += String.fromCharCode(...Array.from(value));
        }
      }
      if (decoder) {
        text += decoder.decode();
      }
      return text;
    } catch {
      try {
        await reader.cancel?.();
      } catch {
        // Ignore cancel errors
      }
      return null;
    }
  }

  const text = await resp.text();
  if (!text || estimateUtf8ByteLength(text) > maxBytes) {
    return null;
  }
  return text;
}

export interface FetchEpgOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
  now?: number;
  forceRefresh?: boolean;
}

/**
 * Fetch and parse XMLTV EPG data for the given channels, with 6h memory + AsyncStorage cache.
 * Never throws: returns an empty Map on network/parse/timeout/size-limit errors.
 */
export async function fetchEpgForChannels(
  channels: Channel[],
  options: FetchEpgOptions = {}
): Promise<Map<string, EpgProgramme[]>> {
  if (!channels || channels.length === 0) {
    return new Map();
  }

  const now = options.now ?? Date.now();
  const forceRefresh = options.forceRefresh === true;

  if (!forceRefresh && isCacheFresh(memoryCache, now) && cacheCoversChannels(memoryCache, channels)) {
    return mapProgrammesToChannels(channels, recordToMap(memoryCache.programmesByName));
  }

  if (!forceRefresh) {
    const stored = await readCacheFromStorage();
    if (isCacheFresh(stored, now)) {
      memoryCache = stored;
      if (cacheCoversChannels(stored, channels)) {
        return mapProgrammesToChannels(channels, recordToMap(stored.programmesByName));
      }
    }
  }

  // Only coalesce onto an in-flight fetch whose coveredNames superset covers ALL requested channels
  if (!forceRefresh) {
    const coveringInFlight = activeInFlightRequests.find((req) =>
      setCoversChannels(req.coveredNames, channels)
    );
    if (coveringInFlight) {
      const fetchedMap = await coveringInFlight.promise;
      return mapProgrammesToChannels(channels, fetchedMap);
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? EPG_FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? EPG_MAX_BYTES;

  const wantedDisplayNames = new Set<string>();
  for (const aliases of Object.values(TVG_ID_EPG_ALIASES)) {
    for (const a of aliases) wantedDisplayNames.add(a);
  }
  for (const ch of channels) {
    for (const cand of getChannelEpgCandidates(ch)) {
      wantedDisplayNames.add(cand);
    }
  }
  const normalizedWanted = collectNormalizedNames(wantedDisplayNames);
  const coveredSet = new Set(normalizedWanted);

  const requestEntry: InFlightEpgRequest = {
    coveredNames: coveredSet,
    promise: Promise.resolve(new Map()),
  };

  requestEntry.promise = (async (): Promise<Map<string, EpgProgramme[]>> => {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    try {
      timerId = setTimeout(() => {
        try {
          controller?.abort();
        } catch {
          // Ignore abort errors
        }
      }, timeoutMs);

      const resp = await fetchImpl(EPG_SOURCE_URL, {
        method: "GET",
        signal: controller?.signal,
      });
      if (!resp || !resp.ok) {
        return new Map();
      }
      const xmlText = await readEpgResponseWithLimit(resp, maxBytes, controller);
      if (!xmlText) {
        return new Map();
      }

      const parsedMap = await parseXmltvProgrammesAsync(xmlText, wantedDisplayNames, now);
      if (parsedMap.size > 0) {
        const freshParsedRecord = mapToNormalizedRecord(parsedMap);
        let mergedCovered = normalizedWanted;
        let mergedProgrammes = freshParsedRecord;

        // Merge with existing fresh cache (unless forceRefresh) so concurrent requests for
        // disjoint channel sets preserve each other's cached entries.
        if (!forceRefresh && isCacheFresh(memoryCache, now)) {
          mergedCovered = Array.from(new Set([...memoryCache.coveredNames, ...normalizedWanted]));
          mergedProgrammes = {
            ...memoryCache.programmesByName,
            ...freshParsedRecord,
          };
        }

        const payload: EpgCachePayload = {
          fetchedAt: now,
          coveredNames: mergedCovered,
          programmesByName: mergedProgrammes,
        };
        memoryCache = payload;
        writeCacheToStorageSilent(payload);
      }
      return parsedMap;
    } catch {
      return new Map();
    } finally {
      if (timerId !== null) {
        clearTimeout(timerId);
      }
      const idx = activeInFlightRequests.indexOf(requestEntry);
      if (idx >= 0) {
        activeInFlightRequests.splice(idx, 1);
      }
    }
  })();

  activeInFlightRequests.push(requestEntry);
  const fetchedMap = await requestEntry.promise;
  return mapProgrammesToChannels(channels, fetchedMap);
}

/**
 * Reset in-memory EPG cache (for unit tests).
 */
export function _resetEpgMemoryCache(): void {
  memoryCache = null;
  activeInFlightRequests.length = 0;
}
