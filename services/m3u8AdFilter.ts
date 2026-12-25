/**
 * Pure TypeScript HLS (m3u8) ad-filtering engine.
 *
 * Rules are ported from lunatv-adproxy/server.py (verified in production):
 *  - Rule 1: Drop short blocks (<= 30s) sandwiched between long blocks (>= 120s).
 *  - Rule 2: When a dominant segment directory prefix covers >= 80% of segments,
 *            drop short blocks (<= 60s) where > 50% of segments use a minority prefix.
 *  - Rule 3: When a dominant prefix covers >= 80% of segments, drop short blocks (<= 60s)
 *            starting with a minority-prefix segment repeated as block-start >= 3 times.
 *  - Rule 4: Drop short blocks (<= 60s) whose first segment path (ignoring query/fragment,
 *            preserving BYTERANGE identity) repeats across >= 2 blocks in the same playlist.
 *  - Rule 5: Drop short discontinuity blocks (<= 60s) where > 50% of segment URL paths match
 *            explicit ad directory/file tokens (/ad/, /ads/, /adjump/, /advert/, /guanggao/, etc.),
 *            only when < 20% of total playlist segments match (prevents false positives).
 *  - Safety gate: If the playlist has NO #EXT-X-DISCONTINUITY tag, never drop segments
 *                 (only absolutize URIs).
 *  - Safety valve: If all blocks would be removed OR removed duration > 15% of total,
 *                  keep the entire playlist unchanged (still absolutized).
 *  - Live guard: Media playlists without #EXT-X-ENDLIST and not marked VOD are treated
 *                as live streams and conservatively fall back to the original URL.
 *
 * Contains zero React Native dependencies so it runs identically in Hermes, Node, and Jest.
 */

const EXTINF_RE = /^#EXTINF:\s*([0-9]+(?:\.[0-9]+)?)/;
const BYTERANGE_RE = /^#EXT-X-BYTERANGE:\s*(\d+)(?:@(\d+))?/i;
const SUBTITLE_MEDIA_RE = /\bTYPE\s*=\s*"?SUBTITLES"?(?=,|$)/i;
const AD_PATH_TOKEN_RE = /(?:^|[/_.-])(?:adjump|advert|advertisement|guanggao|ad|ads)(?:$|[/_.-])/i;
const URI_ATTR_RE = /URI="([^"]*)"/g;
const SEGMENT_ENTRY_TAGS = [
  "#EXTINF:",
  "#EXT-X-BYTERANGE:",
  "#EXT-X-PROGRAM-DATE-TIME:",
  "#EXT-X-BITRATE:",
  "#EXT-X-GAP",
  "#EXT-X-PART:",
];

const ABS_URL_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//;
export const DEFAULT_MASTER_CHILD_CONCURRENCY = 4;

export interface FilterStats {
  origBlocks: number;
  keptBlocks: number;
  removedBlocks: number;
  origSegments: number;
  keptSegments: number;
  origDuration: number;
  keptDuration: number;
  removedDuration?: number;
  hasDiscontinuity: boolean;
  safetyTripped: boolean;
  filterApplied: boolean;
  isLive: boolean;
}

export interface FilterResult {
  text: string;
  stats: FilterStats;
}

interface PlaylistBlock {
  hasDiscontinuity: boolean;
  lines: string[];
  segments: string[];
  segmentKeys: string[];
  duration: number;
  hasUnknownDuration: boolean;
  lastSegmentLineIdx: number;
  inheritedKey: string | null;
  inheritedMap: string | null;
  hasLeadingKey: boolean;
  hasLeadingMap: boolean;
}

export function isHttpUrl(url: string): boolean {
  if (!url || /[\r\n\0]/.test(url)) {
    return false;
  }
  const match = url.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]+)/);
  if (!match) {
    return false;
  }
  const scheme = match[1].toLowerCase();
  return scheme === "http" || scheme === "https";
}

export function isM3u8Url(url: string): boolean {
  const trimmed = (url || "").trim();
  if (!isHttpUrl(trimmed)) {
    return false;
  }
  const parts = splitUrl(trimmed);
  if (!parts) {
    return false;
  }
  return parts.path.toLowerCase().endsWith(".m3u8");
}

function splitUrl(url: string): {
  scheme: string;
  authority: string;
  path: string;
  query: string;
  fragment: string;
} | null {
  const m = url.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/);
  if (!m) {
    return null;
  }
  return {
    scheme: m[1].toLowerCase(),
    authority: m[2],
    path: m[3] || "",
    query: m[4] || "",
    fragment: m[5] || "",
  };
}

function normalizePath(path: string): string {
  const isAbs = path.startsWith("/");
  const segments = path.split("/");
  const out: string[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (seg === ".") {
      // Preserve trailing slash when path ends with "/."
      if (i === segments.length - 1) {
        out.push("");
      }
      continue;
    }
    if (seg === "..") {
      if (out.length > 0 && out[out.length - 1] !== "") {
        out.pop();
      } else if (out.length === 1 && out[0] === "" && isAbs) {
        // Clamp at root
      }
      if (i === segments.length - 1) {
        out.push("");
      }
      continue;
    }
    out.push(seg);
  }

  let normalized = out.join("/");
  if (isAbs && !normalized.startsWith("/")) {
    normalized = "/" + normalized;
  }
  return normalized || (isAbs ? "/" : "");
}

/**
 * Resolve a possibly-relative URI reference against a base HTTP(S) URL.
 * Pure implementation avoids React Native URL polyfill inconsistencies.
 */
export function resolveUrl(baseUrl: string, rawRef: string): string {
  const ref = rawRef.trim();
  if (!ref) {
    return baseUrl;
  }

  // Already absolute URL (http://, https://, data:, etc.)
  if (ABS_URL_RE.test(ref)) {
    return ref;
  }

  // Non-http schemes without // (e.g. skd:, urn:, data:)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(ref) && !ref.startsWith("/")) {
    return ref;
  }

  const base = splitUrl(baseUrl);
  if (!base) {
    return ref;
  }

  // Protocol-relative URL: //cdn.example.com/path
  if (ref.startsWith("//")) {
    return `${base.scheme}:${ref}`;
  }

  // Fragment-only
  if (ref.startsWith("#")) {
    return `${base.scheme}://${base.authority}${base.path}${base.query}${ref}`;
  }

  // Query-only
  if (ref.startsWith("?")) {
    return `${base.scheme}://${base.authority}${base.path}${ref}`;
  }

  const qIdx = ref.indexOf("?");
  const hIdx = ref.indexOf("#");
  let refPath = ref;
  let refQuery = "";
  let refFrag = "";

  if (hIdx >= 0) {
    refFrag = ref.slice(hIdx);
    refPath = ref.slice(0, hIdx);
  }
  if (qIdx >= 0 && (hIdx < 0 || qIdx < hIdx)) {
    const end = hIdx >= 0 ? hIdx : ref.length;
    refQuery = ref.slice(qIdx, end);
    refPath = ref.slice(0, qIdx);
  }

  let resolvedPath: string;
  if (refPath.startsWith("/")) {
    resolvedPath = normalizePath(refPath);
  } else {
    const slash = base.path.lastIndexOf("/");
    const baseDir = slash >= 0 ? base.path.slice(0, slash + 1) : "/";
    resolvedPath = normalizePath(baseDir + refPath);
  }

  return `${base.scheme}://${base.authority}${resolvedPath}${refQuery}${refFrag}`;
}

export function urlDirPrefix(url: string): string {
  const parts = splitUrl(url);
  if (!parts) {
    const slash = url.lastIndexOf("/");
    return slash >= 0 ? url.slice(0, slash + 1) : url;
  }
  const slash = parts.path.lastIndexOf("/");
  const dirPath = slash >= 0 ? parts.path.slice(0, slash + 1) : "/";
  return `${parts.scheme}://${parts.authority.toLowerCase()}${dirPath}`;
}

/**
 * Normalize a segment URL for repeat-ad detection (Rule 3 & Rule 4).
 * Strips query string and fragment so repeated ad segments with per-insertion
 * signed/timestamp tokens still match, while preserving the full original URL
 * for playback.
 */
export function segmentIdentityKey(url: string): string {
  const parts = splitUrl(url);
  if (!parts) {
    return url.split(/[?#]/, 1)[0];
  }
  return `${parts.scheme}://${parts.authority.toLowerCase()}${parts.path}`;
}

/**
 * Returns true when the segment URL path (never host or query) contains an
 * explicit standalone ad token such as /ad/, /ads/, /adjump/, /guanggao/.
 */
export function hasAdPathToken(url: string): boolean {
  const parts = splitUrl(url);
  const pathOnly = parts ? parts.path : url.split(/[?#]/, 1)[0];
  return AD_PATH_TOKEN_RE.test(pathOnly);
}

function absolutizeUriAttr(line: string, baseUrl: string): string {
  return line.replace(URI_ATTR_RE, (_match, rawUri: string) => {
    const absUri = resolveUrl(baseUrl, rawUri);
    return `URI="${absUri}"`;
  });
}

function replaceUriAttr(
  line: string,
  baseUrl: string,
  mapper: (absUri: string) => string
): string {
  return line.replace(URI_ATTR_RE, (_match, rawUri: string) => {
    const absUri = resolveUrl(baseUrl, rawUri);
    return `URI="${mapper(absUri)}"`;
  });
}

export function isMasterPlaylist(text: string): boolean {
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    if (rawLine.trim().startsWith("#EXT-X-STREAM-INF")) {
      return true;
    }
  }
  return false;
}

export function isLivePlaylist(text: string): boolean {
  if (isMasterPlaylist(text)) {
    return false;
  }
  let hasEndList = false;
  let isVod = false;
  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim().toUpperCase();
    if (line === "#EXT-X-ENDLIST") {
      hasEndList = true;
      break;
    }
    if (line.startsWith("#EXT-X-PLAYLIST-TYPE:") && line.includes("VOD")) {
      isVod = true;
    }
  }
  return !hasEndList && !isVod;
}

function isSegmentEntryTag(line: string): boolean {
  for (const prefix of SEGMENT_ENTRY_TAGS) {
    if (line.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function isSubtitleMediaLine(line: string): boolean {
  return line.startsWith("#EXT-X-MEDIA:") && SUBTITLE_MEDIA_RE.test(line);
}

export function rewriteMasterPlaylist(
  text: string,
  finalUrl: string,
  mapChildUrl: (absUrl: string) => string
): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let nextIsVariant = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      out.push("");
      continue;
    }
    if (line.startsWith("#EXT-X-STREAM-INF")) {
      nextIsVariant = true;
      out.push(line);
    } else if (isSubtitleMediaLine(line)) {
      // Subtitle playlists are neither processed nor rewritten
      out.push(line);
    } else if (
      line.startsWith("#EXT-X-MEDIA:") ||
      line.startsWith("#EXT-X-I-FRAME-STREAM-INF:")
    ) {
      out.push(
        replaceUriAttr(line, finalUrl, (absUri) =>
          isHttpUrl(absUri) ? mapChildUrl(absUri) : absUri
        )
      );
    } else if (line.startsWith("#")) {
      out.push(line);
    } else if (nextIsVariant) {
      nextIsVariant = false;
      const absUrl = resolveUrl(finalUrl, line);
      out.push(isHttpUrl(absUrl) ? mapChildUrl(absUrl) : absUrl);
    } else {
      out.push(resolveUrl(finalUrl, line));
    }
  }

  return out.join("\n") + "\n";
}

export function extractMasterChildUrls(text: string, finalUrl: string): string[] {
  const lines = text.split(/\r?\n/);
  const found = new Set<string>();
  let nextIsVariant = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("#EXT-X-STREAM-INF")) {
      nextIsVariant = true;
    } else if (isSubtitleMediaLine(line)) {
      // Do not fetch or process subtitle media playlists
      continue;
    } else if (
      line.startsWith("#EXT-X-MEDIA:") ||
      line.startsWith("#EXT-X-I-FRAME-STREAM-INF:")
    ) {
      line.replace(URI_ATTR_RE, (_m, rawUri: string) => {
        const abs = resolveUrl(finalUrl, rawUri);
        if (isHttpUrl(abs)) {
          found.add(abs);
        }
        return _m;
      });
    } else if (line.startsWith("#")) {
      continue;
    } else if (nextIsVariant) {
      nextIsVariant = false;
      const abs = resolveUrl(finalUrl, line);
      if (isHttpUrl(abs)) {
        found.add(abs);
      }
    }
  }

  return Array.from(found);
}

/**
 * Absolutize a media playlist and conservatively remove ad discontinuity blocks.
 */
export function filterMediaPlaylist(
  text: string,
  finalUrl: string,
  options: {
    removeAds?: boolean;
    /** @deprecated v19 已停用（移除分段標記在 ExoPlayer 會造成卡頓），傳入 true 亦一律忽略 */
    stripDiscontinuity?: boolean;
  } = {}
): FilterResult {
  const removeAds = options.removeAds !== false;
  const createEmptyBlock = (hasDiscontinuity: boolean): PlaylistBlock => ({
    hasDiscontinuity,
    lines: [],
    segments: [],
    segmentKeys: [],
    duration: 0,
    hasUnknownDuration: false,
    lastSegmentLineIdx: -1,
    inheritedKey: null,
    inheritedMap: null,
    hasLeadingKey: false,
    hasLeadingMap: false,
  });

  const rawLines = text.split(/\r?\n/);
  const header: string[] = [];
  const blocks: PlaylistBlock[] = [];
  let current: PlaylistBlock | null = null;
  let hasAnyDiscontinuity = false;
  let pendingExtinfDuration: number | null = null;
  let pendingExtinfInvalid = false;
  let pendingByterange: { length: number; offset: number | null } | null = null;
  const lastByterangeEndByUri = new Map<string, number>();

  const consumeSegmentEntryTag = (line: string, block: PlaylistBlock) => {
    if (line.startsWith("#EXTINF:")) {
      const m = EXTINF_RE.exec(line);
      if (m) {
        const parsed = parseFloat(m[1]);
        if (Number.isFinite(parsed) && parsed > 0) {
          pendingExtinfDuration = parsed;
          pendingExtinfInvalid = false;
        } else {
          pendingExtinfDuration = null;
          pendingExtinfInvalid = true;
          block.hasUnknownDuration = true;
        }
      } else {
        pendingExtinfDuration = null;
        pendingExtinfInvalid = true;
        block.hasUnknownDuration = true;
      }
    } else if (line.toUpperCase().startsWith("#EXT-X-BYTERANGE:")) {
      const m = BYTERANGE_RE.exec(line);
      if (m) {
        const length = parseInt(m[1], 10);
        const offset = m[2] !== undefined ? parseInt(m[2], 10) : null;
        if (Number.isFinite(length) && length >= 0 && (offset === null || Number.isFinite(offset))) {
          pendingByterange = { length, offset };
        }
      }
    }
  };

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    if (line === "#EXT-X-DISCONTINUITY") {
      hasAnyDiscontinuity = true;
      pendingExtinfDuration = null;
      pendingExtinfInvalid = false;
      pendingByterange = null;
      current = createEmptyBlock(true);
      blocks.push(current);
      continue;
    }

    if (line.startsWith("#EXT-X-KEY:") || line.startsWith("#EXT-X-MAP:")) {
      const absLine = absolutizeUriAttr(line, finalUrl);
      if (current === null) {
        header.push(absLine);
      } else {
        current.lines.push(absLine);
      }
      continue;
    }

    if (line.startsWith("#")) {
      if (current === null) {
        if (isSegmentEntryTag(line)) {
          current = createEmptyBlock(false);
          blocks.push(current);
          consumeSegmentEntryTag(line, current);
          current.lines.push(line);
        } else {
          header.push(line);
        }
      } else {
        consumeSegmentEntryTag(line, current);
        current.lines.push(line);
      }
      continue;
    }

    // Segment URI line
    const absSeg = resolveUrl(finalUrl, line);
    if (current === null) {
      current = createEmptyBlock(false);
      blocks.push(current);
    }

    if (pendingExtinfDuration !== null && !pendingExtinfInvalid) {
      current.duration += pendingExtinfDuration;
    } else {
      current.hasUnknownDuration = true;
    }
    pendingExtinfDuration = null;
    pendingExtinfInvalid = false;

    const identityBase = segmentIdentityKey(absSeg);
    let segKey = identityBase;
    const activeByterange = pendingByterange as { length: number; offset: number | null } | null;
    if (activeByterange !== null) {
      const effectiveOffset =
        activeByterange.offset !== null
          ? activeByterange.offset
          : lastByterangeEndByUri.get(absSeg) ?? 0;
      lastByterangeEndByUri.set(absSeg, effectiveOffset + activeByterange.length);
      segKey = `${identityBase}#byterange=${activeByterange.length}@${effectiveOffset}`;
      pendingByterange = null;
    }

    current.segments.push(absSeg);
    current.segmentKeys.push(segKey);
    current.lines.push(absSeg);
    current.lastSegmentLineIdx = current.lines.length - 1;
  }

  // Separate trailing footer tags (e.g. #EXT-X-ENDLIST) from the last block
  let footer: string[] = [];
  while (blocks.length > 0 && blocks[blocks.length - 1].segments.length === 0) {
    const empty = blocks.pop()!;
    footer = [...empty.lines, ...footer];
  }
  if (blocks.length > 0) {
    const last = blocks[blocks.length - 1];
    if (last.lastSegmentLineIdx < last.lines.length - 1) {
      const cut = last.lastSegmentLineIdx + 1;
      footer = [...last.lines.slice(cut), ...footer];
      last.lines = last.lines.slice(0, cut);
    }
  }

  // Track active #EXT-X-KEY and #EXT-X-MAP across all blocks (including empty blocks)
  // so kept blocks inherit declarations made inside removed blocks.
  let activeKey: string | null = null;
  let activeMap: string | null = null;
  for (const h of header) {
    if (h.startsWith("#EXT-X-KEY:")) activeKey = h;
    else if (h.startsWith("#EXT-X-MAP:")) activeMap = h;
  }
  for (const blk of blocks) {
    blk.inheritedKey = activeKey;
    blk.inheritedMap = activeMap;
    let seenSegment = false;
    for (const l of blk.lines) {
      if (l.startsWith("#EXT-X-KEY:")) {
        if (!seenSegment) blk.hasLeadingKey = true;
        activeKey = l;
      } else if (l.startsWith("#EXT-X-MAP:")) {
        if (!seenSegment) blk.hasLeadingMap = true;
        activeMap = l;
      } else if (l && !l.startsWith("#")) {
        seenSegment = true;
      }
    }
  }

  const segBlocks = blocks.filter((b) => b.segments.length > 0);
  const allSegments = segBlocks.flatMap((b) => b.segments);
  const origSegments = allSegments.length;
  const origDuration = segBlocks.reduce((acc, b) => acc + b.duration, 0);
  const isLive = isLivePlaylist(text);

  const buildOutput = (kept: PlaylistBlock[], removedDiscontinuityBlocks: boolean): string => {
    // When discontinuity blocks are removed, drop any stale #EXT-X-DISCONTINUITY-SEQUENCE
    // header so ExoPlayer does not see mismatched sequence numbering.
    const filteredHeader = removedDiscontinuityBlocks
      ? header.filter((h) => !h.toUpperCase().startsWith("#EXT-X-DISCONTINUITY-SEQUENCE:"))
      : header;
    const out = [...filteredHeader];
    let emittedKey: string | null = null;
    let emittedMap: string | null = null;
    for (const h of filteredHeader) {
      if (h.startsWith("#EXT-X-KEY:")) emittedKey = h;
      else if (h.startsWith("#EXT-X-MAP:")) emittedMap = h;
    }

    let emittedAny = false;
    for (const blk of kept) {
      if (blk.hasDiscontinuity && emittedAny) {
        out.push("#EXT-X-DISCONTINUITY");
      }
      if (!blk.hasLeadingKey && blk.inheritedKey !== null && blk.inheritedKey !== emittedKey) {
        out.push(blk.inheritedKey);
        emittedKey = blk.inheritedKey;
      }
      if (!blk.hasLeadingMap && blk.inheritedMap !== null && blk.inheritedMap !== emittedMap) {
        out.push(blk.inheritedMap);
        emittedMap = blk.inheritedMap;
      }
      for (const l of blk.lines) {
        if (l.startsWith("#EXT-X-KEY:")) emittedKey = l;
        else if (l.startsWith("#EXT-X-MAP:")) emittedMap = l;
        out.push(l);
      }
      emittedAny = true;
    }
    out.push(...footer);
    return out.join("\n") + "\n";
  };

  // Strict safety gate: never remove segments when ads disabled, <= 1 block, or NO discontinuity.
  if (!removeAds || segBlocks.length <= 1 || !hasAnyDiscontinuity) {
    return {
      text: buildOutput(segBlocks, false),
      stats: {
        origBlocks: segBlocks.length,
        keptBlocks: segBlocks.length,
        removedBlocks: 0,
        origSegments,
        keptSegments: origSegments,
        origDuration,
        keptDuration: origDuration,
        removedDuration: 0,
        hasDiscontinuity: hasAnyDiscontinuity,
        safetyTripped: false,
        filterApplied: removeAds && hasAnyDiscontinuity,
        isLive,
      },
    };
  }

  // Dominant prefix calculation (Rule 2 & Rule 3)
  const prefixCounts = new Map<string, number>();
  for (const seg of allSegments) {
    const prefix = urlDirPrefix(seg);
    prefixCounts.set(prefix, (prefixCounts.get(prefix) || 0) + 1);
  }
  let domPrefix = "";
  let domCount = 0;
  for (const [prefix, count] of prefixCounts.entries()) {
    if (count > domCount) {
      domPrefix = prefix;
      domCount = count;
    }
  }
  const hasDominantPrefix = origSegments > 0 && domCount / origSegments >= 0.8;

  // Rule 3 & Rule 4 repeated first segment count across blocks (includes BYTERANGE identity)
  const firstSegCounts = new Map<string, number>();
  for (const blk of segBlocks) {
    const firstKey = blk.segmentKeys[0];
    firstSegCounts.set(firstKey, (firstSegCounts.get(firstKey) || 0) + 1);
  }

  // Rule 5 safety guard: only enable ad-path keyword matching when < 20% of all segments match,
  // so legitimate content whose own directory contains "/ad/" is never removed.
  const totalAdPathMatches = allSegments.reduce(
    (acc, u) => (hasAdPathToken(u) ? acc + 1 : acc),
    0
  );
  const allowAdPathRule = origSegments > 0 && totalAdPathMatches > 0 && totalAdPathMatches / origSegments < 0.2;

  const removedIndices = new Set<number>();
  for (let i = 0; i < segBlocks.length; i++) {
    const blk = segBlocks[i];
    // Never remove blocks with unknown or unparseable EXTINF duration
    if (blk.hasUnknownDuration || blk.duration <= 0) {
      continue;
    }

    let remove = false;

    // Rule 1: short block (<= 30s) strictly sandwiched between TWO long blocks (>= 120s)
    if (blk.duration <= 30.0 && i > 0 && i + 1 < segBlocks.length) {
      const prevBlk = segBlocks[i - 1];
      const nextBlk = segBlocks[i + 1];
      if (
        !prevBlk.hasUnknownDuration &&
        !nextBlk.hasUnknownDuration &&
        prevBlk.duration >= 120.0 &&
        nextBlk.duration >= 120.0
      ) {
        remove = true;
      }
    }

    // Rule 2: minority path prefix (dominant >= 80%) and block <= 60s
    if (!remove && hasDominantPrefix && blk.duration <= 60.0) {
      const minority = blk.segments.reduce(
        (acc, u) => (urlDirPrefix(u) !== domPrefix ? acc + 1 : acc),
        0
      );
      if (minority > blk.segments.length / 2) {
        remove = true;
      }
    }

    // Rule 3: repeated short minority-prefix block (includes BYTERANGE identity)
    if (
      !remove &&
      hasDominantPrefix &&
      blk.duration <= 60.0 &&
      urlDirPrefix(blk.segments[0]) !== domPrefix &&
      (firstSegCounts.get(blk.segmentKeys[0]) || 0) >= 3
    ) {
      remove = true;
    }

    // Rule 4: repeated short block with identical first segment+BYTERANGE (>= 2 times),
    // independent of dominant prefix ratio (catches repeated mid-roll ads such as lzi).
    if (!remove && blk.duration <= 60.0 && (firstSegCounts.get(blk.segmentKeys[0]) || 0) >= 2) {
      remove = true;
    }

    // Rule 5: explicit ad path/filename token inside short discontinuity block (<= 60s).
    // Catches single-occurrence pre-roll/mid-roll/post-roll ads across sources even when
    // dominant prefix ratio is < 80%.
    if (!remove && allowAdPathRule && blk.duration <= 60.0) {
      const adMatches = blk.segments.reduce((acc, u) => (hasAdPathToken(u) ? acc + 1 : acc), 0);
      if (adMatches > blk.segments.length / 2) {
        remove = true;
      }
    }

    if (remove) {
      removedIndices.add(i);
    }
  }

  const removedDuration = segBlocks.reduce(
    (acc, b, idx) => (removedIndices.has(idx) ? acc + b.duration : acc),
    0
  );
  const keptBlocks = segBlocks.filter((_, idx) => !removedIndices.has(idx));

  // Safety valve: never drop all blocks or > 15% of total duration
  if (keptBlocks.length === 0 || (origDuration > 0 && removedDuration / origDuration > 0.15)) {
    return {
      text: buildOutput(segBlocks, false),
      stats: {
        origBlocks: segBlocks.length,
        keptBlocks: segBlocks.length,
        removedBlocks: 0,
        origSegments,
        keptSegments: origSegments,
        origDuration,
        keptDuration: origDuration,
        removedDuration: 0,
        hasDiscontinuity: hasAnyDiscontinuity,
        safetyTripped: true,
        filterApplied: true,
        isLive,
      },
    };
  }

  const keptSegments = keptBlocks.reduce((acc, b) => acc + b.segments.length, 0);
  const keptDuration = keptBlocks.reduce((acc, b) => acc + b.duration, 0);
  const removedDiscontinuityBlocks = Array.from(removedIndices).some(
    (idx) => segBlocks[idx]?.hasDiscontinuity || segBlocks[idx + 1]?.hasDiscontinuity
  );

  return {
    text: buildOutput(keptBlocks, removedDiscontinuityBlocks),
    stats: {
      origBlocks: segBlocks.length,
      keptBlocks: keptBlocks.length,
      removedBlocks: removedIndices.size,
      origSegments,
      keptSegments,
      origDuration,
      keptDuration,
      removedDuration: Math.max(0, origDuration - keptDuration),
      hasDiscontinuity: hasAnyDiscontinuity,
      safetyTripped: false,
      filterApplied: true,
      isLive,
    },
  };
}

export interface PlaylistValidationResult {
  valid: boolean;
  reason?: string;
  count: number;
}

function hasEndListTag(text: string): boolean {
  return text
    .split(/\r?\n/)
    .some((rawLine) => rawLine.trim().toUpperCase() === "#EXT-X-ENDLIST");
}

/**
 * Validate a rewritten media playlist before serving it to ExoPlayer:
 * - starts with #EXTM3U
 * - preserves #EXT-X-ENDLIST when present in original
 * - contains at least 1 segment URI
 * - every segment URI is an absolute http(s) URL
 */
export function validateMediaPlaylist(
  rewrittenText: string,
  originalText?: string
): PlaylistValidationResult {
  const trimmed = (rewrittenText || "").trim();
  if (!trimmed.startsWith("#EXTM3U")) {
    return { valid: false, reason: "missing_extm3u", count: 0 };
  }

  if (originalText && hasEndListTag(originalText) && !hasEndListTag(rewrittenText)) {
    return { valid: false, reason: "missing_endlist", count: 0 };
  }

  const lines = rewrittenText.split(/\r?\n/);
  let segmentCount = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    if (!isHttpUrl(line)) {
      return { valid: false, reason: `non_absolute_segment:${line}`, count: segmentCount };
    }
    segmentCount += 1;
  }

  if (segmentCount === 0) {
    return { valid: false, reason: "no_segments", count: 0 };
  }

  return { valid: true, count: segmentCount };
}

/**
 * Validate a rewritten master playlist before serving it to ExoPlayer:
 * - starts with #EXTM3U
 * - contains at least 1 variant stream URI
 * - every variant stream URI is an absolute http(s) URL (including local loopback)
 */
export function validateMasterPlaylist(rewrittenText: string): PlaylistValidationResult {
  const trimmed = (rewrittenText || "").trim();
  if (!trimmed.startsWith("#EXTM3U")) {
    return { valid: false, reason: "missing_extm3u", count: 0 };
  }

  const lines = rewrittenText.split(/\r?\n/);
  let nextIsVariant = false;
  let variantCount = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-STREAM-INF")) {
      nextIsVariant = true;
      continue;
    }
    if (line.startsWith("#")) continue;

    if (nextIsVariant) {
      nextIsVariant = false;
      if (!isHttpUrl(line)) {
        return { valid: false, reason: `non_absolute_variant:${line}`, count: variantCount };
      }
      variantCount += 1;
    }
  }

  if (variantCount === 0) {
    return { valid: false, reason: "no_variants", count: 0 };
  }

  return { valid: true, count: variantCount };
}

export interface ProcessPlaylistOptions {
  fetchText: (url: string) => Promise<{ finalUrl: string; text: string }>;
  registerPlaylist: (body: string) => string;
  removeAds?: boolean;
  /** @deprecated v19 已停用（移除分段標記在 ExoPlayer 會造成卡頓），傳入 true 亦一律忽略 */
  stripDiscontinuity?: boolean;
  maxDepth?: number;
  depth?: number;
  visited?: Set<string>;
  concurrency?: number;
  _dedupeCache?: Map<string, Promise<ProcessPlaylistResult>>;
}

export interface ProcessPlaylistResult {
  url: string;
  filtered: boolean;
  reason?:
    | "disabled"
    | "master"
    | "live"
    | "unchanged"
    | "depth_limit"
    | "cycle"
    | "validation_failed"
    | "error";
  stats?: FilterStats;
  /** Representative playback duration in seconds (max non-live variant duration for master). */
  estimatedDurationSec?: number;
  childCount?: number;
  rewrittenChildren?: number;
}

/**
 * Fetch and recursively process an HLS playlist (master or media).
 * Registers filtered playlists via `registerPlaylist` and rewrites master
 * playlists to reference those local URLs. Falls back to original URL on errors.
 */
export async function processPlaylistRecursive(
  targetUrl: string,
  options: ProcessPlaylistOptions
): Promise<ProcessPlaylistResult> {
  const {
    fetchText,
    registerPlaylist,
    removeAds = true,
    maxDepth = 3,
    depth = 0,
    visited = new Set<string>(),
    concurrency = DEFAULT_MASTER_CHILD_CONCURRENCY,
    _dedupeCache = new Map<string, Promise<ProcessPlaylistResult>>(),
  } = options;

  if (!removeAds) {
    return { url: targetUrl, filtered: false, reason: "disabled" };
  }
  if (depth > maxDepth) {
    return { url: targetUrl, filtered: false, reason: "depth_limit" };
  }
  if (visited.has(targetUrl)) {
    return { url: targetUrl, filtered: false, reason: "cycle" };
  }

  const existingPromise = _dedupeCache.get(targetUrl);
  if (existingPromise) {
    return existingPromise;
  }

  const run = async (): Promise<ProcessPlaylistResult> => {
    const branchVisited = new Set<string>(visited);
    branchVisited.add(targetUrl);

    const { finalUrl, text } = await fetchText(targetUrl);
    if (finalUrl !== targetUrl && branchVisited.has(finalUrl)) {
      return { url: finalUrl, filtered: false, reason: "cycle" };
    }
    branchVisited.add(finalUrl);

    if (!text || !text.trim().startsWith("#EXTM3U")) {
      return { url: finalUrl, filtered: false, reason: "unchanged" };
    }

    if (isMasterPlaylist(text)) {
      const children = extractMasterChildUrls(text, finalUrl);
      if (children.length === 0) {
        return { url: finalUrl, filtered: false, reason: "master", childCount: 0, rewrittenChildren: 0 };
      }

      const maxWorkers = Math.max(1, Math.min(Math.floor(concurrency), children.length));
      const childResults: (ProcessPlaylistResult | null)[] = new Array(children.length).fill(null);
      let nextIdx = 0;

      const worker = async () => {
        while (true) {
          const idx = nextIdx;
          if (idx >= children.length) break;
          nextIdx += 1;
          const childUrl = children[idx];
          try {
            childResults[idx] = await processPlaylistRecursive(childUrl, {
              fetchText,
              registerPlaylist,
              removeAds,
              maxDepth,
              depth: depth + 1,
              visited: branchVisited,
              concurrency,
              _dedupeCache,
            });
          } catch {
            // Conservative fallback per variant: keep absolute original child URL
            childResults[idx] = { url: childUrl, filtered: false, reason: "error" };
          }
        }
      };

      await Promise.all(Array.from({ length: maxWorkers }, () => worker()));

      const childMap = new Map<string, string>();
      const childStatsList: FilterStats[] = [];
      let representativeDurationSec = 0;
      let rewrittenChildren = 0;

      for (let i = 0; i < children.length; i++) {
        const childUrl = children[i];
        const res = childResults[i];
        if (!res) {
          childMap.set(childUrl, childUrl);
          continue;
        }
        childMap.set(childUrl, res.url);
        if (res.stats) {
          childStatsList.push(res.stats);
          const candidate = res.estimatedDurationSec ?? (!res.stats.isLive ? res.stats.keptDuration : 0);
          if (candidate > representativeDurationSec) {
            representativeDurationSec = candidate;
          }
        }
        if (res.filtered) {
          rewrittenChildren += 1;
        }
      }

      const aggregatedStats: FilterStats | undefined =
        childStatsList.length > 0
          ? childStatsList.reduce<FilterStats>(
              (acc, s) => {
                const sRemovedDuration =
                  s.removedDuration ?? Math.max(0, s.origDuration - s.keptDuration);
                return {
                  origBlocks: acc.origBlocks + s.origBlocks,
                  keptBlocks: acc.keptBlocks + s.keptBlocks,
                  removedBlocks: acc.removedBlocks + s.removedBlocks,
                  origSegments: acc.origSegments + s.origSegments,
                  keptSegments: acc.keptSegments + s.keptSegments,
                  origDuration: acc.origDuration + s.origDuration,
                  keptDuration: acc.keptDuration + s.keptDuration,
                  removedDuration: (acc.removedDuration ?? 0) + sRemovedDuration,
                  hasDiscontinuity: acc.hasDiscontinuity || s.hasDiscontinuity,
                  safetyTripped: acc.safetyTripped || s.safetyTripped,
                  filterApplied: acc.filterApplied || s.filterApplied,
                  isLive: acc.isLive && s.isLive,
                };
              },
              {
                origBlocks: 0,
                keptBlocks: 0,
                removedBlocks: 0,
                origSegments: 0,
                keptSegments: 0,
                origDuration: 0,
                keptDuration: 0,
                removedDuration: 0,
                hasDiscontinuity: false,
                safetyTripped: false,
                filterApplied: false,
                isLive: true,
              }
            )
          : undefined;

      const estimatedDurationSec =
        representativeDurationSec > 0 ? representativeDurationSec : undefined;

      if (rewrittenChildren === 0) {
        return {
          url: finalUrl,
          filtered: false,
          reason: "master",
          stats: aggregatedStats,
          estimatedDurationSec,
          childCount: children.length,
          rewrittenChildren: 0,
        };
      }

      const masterOut = rewriteMasterPlaylist(text, finalUrl, (absUrl) => childMap.get(absUrl) || absUrl);
      const masterValidation = validateMasterPlaylist(masterOut);
      if (!masterValidation.valid) {
        return {
          url: finalUrl,
          filtered: false,
          reason: "validation_failed",
          stats: aggregatedStats,
          estimatedDurationSec,
          childCount: children.length,
          rewrittenChildren: 0,
        };
      }

      const localMasterUrl = registerPlaylist(masterOut);
      return {
        url: localMasterUrl,
        filtered: true,
        reason: "master",
        stats: aggregatedStats,
        estimatedDurationSec,
        childCount: children.length,
        rewrittenChildren,
      };
    }

    // Conservative fallback for live sliding-window playlists
    if (isLivePlaylist(text)) {
      return {
        url: finalUrl,
        filtered: false,
        reason: "live",
      };
    }

    const result = filterMediaPlaylist(text, finalUrl, { removeAds });
    const mediaEstimatedDurationSec =
      !result.stats.isLive && result.stats.keptDuration > 0
        ? result.stats.keptDuration
        : undefined;
    if (result.stats.removedBlocks === 0) {
      return {
        url: finalUrl,
        filtered: false,
        reason: "unchanged",
        stats: result.stats,
        estimatedDurationSec: mediaEstimatedDurationSec,
      };
    }

    const mediaValidation = validateMediaPlaylist(result.text, text);
    if (!mediaValidation.valid) {
      return {
        url: finalUrl,
        filtered: false,
        reason: "validation_failed",
        stats: result.stats,
        estimatedDurationSec: mediaEstimatedDurationSec,
      };
    }

    const localUrl = registerPlaylist(result.text);
    return {
      url: localUrl,
      filtered: true,
      stats: result.stats,
      estimatedDurationSec: mediaEstimatedDurationSec,
    };
  };

  const promise = run();
  _dedupeCache.set(targetUrl, promise);
  return promise;
}
