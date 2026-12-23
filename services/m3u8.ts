import Logger from '@/utils/Logger';
import { isM3u8Url } from '@/services/m3u8AdFilter';

const logger = Logger.withTag('M3U8');

interface CacheEntry {
  resolution: string | null;
  timestamp: number;
}

const resolutionCache: { [url: string]: CacheEntry } = {};
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes
const NEGATIVE_CACHE_DURATION = 60 * 1000; // 60 seconds for failed / non-master results
const FETCH_TIMEOUT_MS = 4000; // 4 seconds timeout

export const clearResolutionCache = () => {
  for (const key of Object.keys(resolutionCache)) {
    delete resolutionCache[key];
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
