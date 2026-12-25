import Logger from '@/utils/Logger';
import { isHttpUrl, isM3u8Url, resolveUrl } from '@/services/m3u8AdFilter';

const logger = Logger.withTag('M3U8');

interface CacheEntry {
  resolution: string | null;
  timestamp: number;
}

interface DurationCacheEntry {
  durationMillis: number | null;
  timestamp: number;
}

const resolutionCache: { [url: string]: CacheEntry } = {};
const durationCache: { [url: string]: DurationCacheEntry } = {};
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes
const NEGATIVE_CACHE_DURATION = 60 * 1000; // 60 seconds for failed / non-master results
const FETCH_TIMEOUT_MS = 4000; // 4 seconds timeout
const EXTINF_LINE_RE = /^#EXTINF:\s*([0-9]+(?:\.[0-9]+)?)/i;
const VOD_PLAYLIST_TYPE_RE = /^#EXT-X-PLAYLIST-TYPE:\s*VOD\b/i;

export const clearResolutionCache = () => {
  for (const key of Object.keys(resolutionCache)) {
    delete resolutionCache[key];
  }
  for (const key of Object.keys(durationCache)) {
    delete durationCache[key];
  }
};

/**
 * Sum #EXTINF segment durations (in ms) for a VOD media playlist.
 * Returns null for live sliding-window playlists (no #EXT-X-ENDLIST and not VOD).
 */
export const parseVodDurationFromM3u8 = (playlistText: string): number | null => {
  if (!playlistText || typeof playlistText !== "string") {
    return null;
  }
  const trimmed = playlistText.trimStart();
  if (!trimmed.startsWith("#EXTM3U")) {
    return null;
  }

  const lines = trimmed.split(/\r?\n/);
  let hasEndList = false;
  let isVod = false;
  let totalSeconds = 0;
  let segmentCount = 0;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line === "#EXT-X-ENDLIST") {
      hasEndList = true;
      continue;
    }
    if (VOD_PLAYLIST_TYPE_RE.test(line)) {
      isVod = true;
      continue;
    }
    const match = EXTINF_LINE_RE.exec(line);
    if (match) {
      const sec = parseFloat(match[1]);
      if (Number.isFinite(sec) && sec > 0) {
        totalSeconds += sec;
        segmentCount += 1;
      }
    }
  }

  if (segmentCount === 0 || totalSeconds <= 0) {
    return null;
  }
  if (!hasEndList && !isVod) {
    return null;
  }
  return Math.round(totalSeconds * 1000);
};

/**
 * Extract the first variant playlist URL from a master playlist, resolved against baseUrl.
 */
export const extractFirstVariantUrl = (playlistText: string, baseUrl: string): string | null => {
  if (!playlistText || !baseUrl) {
    return null;
  }
  const lines = playlistText.split(/\r?\n/);
  let expectingUri = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith("#EXT-X-STREAM-INF")) {
      expectingUri = true;
      continue;
    }
    if (expectingUri) {
      if (line.startsWith("#")) {
        continue;
      }
      const resolved = resolveUrl(baseUrl, line);
      return isHttpUrl(resolved) ? resolved : null;
    }
  }
  return null;
};

/**
 * Best-effort VOD duration lookup from an HLS playlist (follows at most 1 master->variant hop).
 * Non-blocking helper for players whose native status omits durationMillis.
 */
export const getDurationFromM3U8 = async (
  url: string,
  signal?: AbortSignal
): Promise<number | null> => {
  const cached = durationCache[url];
  if (cached) {
    const ttl = cached.durationMillis !== null ? CACHE_DURATION : NEGATIVE_CACHE_DURATION;
    if (Date.now() - cached.timestamp < ttl) {
      return cached.durationMillis;
    }
  }

  if (!isM3u8Url(url)) {
    return null;
  }

  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, FETCH_TIMEOUT_MS);

  const onExternalAbort = () => {
    timeoutController.abort();
  };

  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      return null;
    }
    signal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const fetchPlaylistText = async (targetUrl: string): Promise<{ finalUrl: string; text: string } | null> => {
    const response = await fetch(targetUrl, { signal: timeoutController.signal });
    if (!response || !response.ok) {
      return null;
    }
    const text = await response.text();
    const finalUrl = response.url && isHttpUrl(response.url) ? response.url : targetUrl;
    return { finalUrl, text };
  };

  try {
    const root = await fetchPlaylistText(url);
    if (!root) {
      durationCache[url] = { durationMillis: null, timestamp: Date.now() };
      return null;
    }

    let durationMillis = parseVodDurationFromM3u8(root.text);
    if (durationMillis === null) {
      const variantUrl = extractFirstVariantUrl(root.text, root.finalUrl);
      if (variantUrl) {
        const variant = await fetchPlaylistText(variantUrl);
        if (variant) {
          durationMillis = parseVodDurationFromM3u8(variant.text);
        }
      }
    }

    durationCache[url] = { durationMillis, timestamp: Date.now() };
    return durationMillis;
  } catch {
    if (!signal?.aborted || timedOut) {
      durationCache[url] = { durationMillis: null, timestamp: Date.now() };
    }
    return null;
  } finally {
    clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener("abort", onExternalAbort);
    }
  }
};

export const getResolutionFromM3U8 = async (
  url: string,
  signal?: AbortSignal
): Promise<string | null> => {
  const perfStart = performance.now();
  logger.info(`[PERF] M3U8 resolution detection START - url: ${url.substring(0, 100)}...`);
  
  // 1. Check cache first (positive results live 5m, negative results live 60s)
  const cachedEntry = resolutionCache[url];
  if (cachedEntry) {
    const ttl = cachedEntry.resolution ? CACHE_DURATION : NEGATIVE_CACHE_DURATION;
    if (Date.now() - cachedEntry.timestamp < ttl) {
      const perfEnd = performance.now();
      logger.info(`[PERF] M3U8 resolution detection CACHED - took ${(perfEnd - perfStart).toFixed(2)}ms, resolution: ${cachedEntry.resolution}`);
      return cachedEntry.resolution;
    }
  }

  if (!isM3u8Url(url)) {
    logger.info(`[PERF] M3U8 resolution detection SKIPPED - not M3U8 file`);
    return null;
  }

  const timeoutController = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, FETCH_TIMEOUT_MS);

  const onExternalAbort = () => {
    timeoutController.abort();
  };

  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      return null;
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const fetchStart = performance.now();
    const response = await fetch(url, { signal: timeoutController.signal });
    const fetchEnd = performance.now();
    logger.info(`[PERF] M3U8 fetch took ${(fetchEnd - fetchStart).toFixed(2)}ms, status: ${response.status}`);
    
    if (!response.ok) {
      resolutionCache[url] = {
        resolution: null,
        timestamp: Date.now(),
      };
      return null;
    }
    
    const parseStart = performance.now();
    const playlist = await response.text();
    const lines = playlist.split("\n");
    let highestResolution = 0;
    let resolutionString: string | null = null;

    for (const line of lines) {
      if (line.startsWith("#EXT-X-STREAM-INF")) {
        const resolutionMatch = line.match(/RESOLUTION=(\d+)x(\d+)/);
        if (resolutionMatch) {
          const height = parseInt(resolutionMatch[2], 10);
          if (height > highestResolution) {
            highestResolution = height;
            resolutionString = `${height}p`;
          }
        }
      }
    }
    
    const parseEnd = performance.now();
    logger.info(`[PERF] M3U8 parsing took ${(parseEnd - parseStart).toFixed(2)}ms, lines: ${lines.length}`);

    // 2. Store result in cache (positive or negative)
    resolutionCache[url] = {
      resolution: resolutionString,
      timestamp: Date.now(),
    };

    const perfEnd = performance.now();
    logger.info(`[PERF] M3U8 resolution detection COMPLETE - took ${(perfEnd - perfStart).toFixed(2)}ms, resolution: ${resolutionString}`);
    
    return resolutionString;
  } catch (error) {
    // Only negative-cache genuine failures/timeouts, not caller-initiated aborts
    if (!signal?.aborted || timedOut) {
      resolutionCache[url] = {
        resolution: null,
        timestamp: Date.now(),
      };
    }
    const perfEnd = performance.now();
    logger.info(`[PERF] M3U8 resolution detection ERROR - took ${(perfEnd - perfStart).toFixed(2)}ms, timedOut: ${timedOut}, error: ${error}`);
    return null;
  } finally {
    clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
};
