import Logger from '@/utils/Logger';

const logger = Logger.withTag('M3U');

export const M3U_FETCH_TIMEOUT_MS = 15000; // 15 seconds
export const M3U_MAX_BYTES = 10 * 1024 * 1024; // 10 MB upper bound

export interface FetchM3uOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxBytes?: number;
}

export interface Channel {
  id: string;
  name: string;
  url: string;
  logo: string;
  group: string;
  tvgId?: string;
  origin?: "user" | "iptv-org";
}

/**
 * Ensure every channel in a playlist has a strictly unique `id`, even when
 * multiple entries share the same stream URL (e.g., across groups or merged playlists).
 * Preserves the original URL as `id` for the first occurrence, and appends a
 * counter suffix (`#2`, `#3`, ...) for duplicates.
 */
export const ensureUniqueChannelIds = (channels: Channel[]): Channel[] => {
  const counts = new Map<string, number>();
  const usedIds = new Set<string>();

  return channels.map((ch) => {
    const baseId = ch.url || ch.id || "channel";
    const seen = counts.get(baseId) ?? 0;
    let candidate = seen === 0 && !usedIds.has(baseId) ? baseId : `${baseId}#${seen + 1}`;
    let nextCount = seen + 1;
    while (usedIds.has(candidate)) {
      nextCount += 1;
      candidate = `${baseId}#${nextCount}`;
    }
    counts.set(baseId, nextCount);
    usedIds.add(candidate);
    if (ch.id === candidate) {
      return ch;
    }
    return { ...ch, id: candidate };
  });
};

/**
 * Group channels by group name using a Map (immune to Object.prototype key
 * collisions like `__proto__`, `constructor`, `toString`, `hasOwnProperty`).
 */
export const buildGroupedChannels = (
  list: Channel[]
): { groups: Map<string, Channel[]>; groupNames: string[] } => {
  const groups = new Map<string, Channel[]>();
  const groupNames: string[] = [];
  for (const channel of list) {
    const groupName = channel.group || "未分類";
    let bucket = groups.get(groupName);
    if (!bucket) {
      bucket = [];
      groups.set(groupName, bucket);
      groupNames.push(groupName);
    }
    bucket.push(channel);
  }
  return { groups, groupNames };
};

/**
 * Find the first unquoted comma after `#EXTINF:` so channel names containing commas
 * are preserved intact while commas inside quoted attributes (e.g. group-title="A,B")
 * are ignored.
 */
function findExtinfNameCommaIndex(line: string): number {
  let inQuotes = false;
  for (let i = 8; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      return i;
    }
  }
  return -1;
}

export const parseM3U = (m3uText: string): Channel[] => {
  const parsedChannels: Channel[] = [];
  const lines = m3uText.split('\n');
  let currentChannelInfo: Partial<Channel> | null = null;

  for (const line of lines) {
    const trimmedLine = line.trim();
    if (trimmedLine.startsWith('#EXTINF:')) {
      currentChannelInfo = {}; // Start a new channel
      const commaIndex = findExtinfNameCommaIndex(trimmedLine);
      if (commaIndex !== -1) {
        currentChannelInfo.name = trimmedLine.substring(commaIndex + 1).trim();
        const attributesPart = trimmedLine.substring(8, commaIndex);
        const logoMatch = attributesPart.match(/tvg-logo="([^"]*)"/i);
        if (logoMatch && logoMatch[1]) {
          currentChannelInfo.logo = logoMatch[1];
        }
        const groupMatch = attributesPart.match(/group-title="([^"]*)"/i);
        if (groupMatch && groupMatch[1]) {
          currentChannelInfo.group = groupMatch[1];
        }
        const tvgIdMatch = attributesPart.match(/tvg-id="([^"]*)"/i);
        if (tvgIdMatch && tvgIdMatch[1]) {
          currentChannelInfo.tvgId = tvgIdMatch[1].trim();
        }
      } else {
        currentChannelInfo.name = trimmedLine.substring(8).trim();
      }
    } else if (currentChannelInfo && trimmedLine && !trimmedLine.startsWith('#') && trimmedLine.includes('://')) {
      currentChannelInfo.url = trimmedLine;
      currentChannelInfo.id = currentChannelInfo.url; // Base ID; uniquified below
      
      // Ensure all required fields are present, providing defaults if necessary
      const finalChannel: Channel = {
        id: currentChannelInfo.id,
        url: currentChannelInfo.url,
        name: currentChannelInfo.name || 'Unknown',
        logo: currentChannelInfo.logo || '',
        group: currentChannelInfo.group || 'Default',
        ...(currentChannelInfo.tvgId ? { tvgId: currentChannelInfo.tvgId } : {}),
      };
      
      parsedChannels.push(finalChannel);
      currentChannelInfo = null; // Reset for the next channel
    }
  }
  return ensureUniqueChannelIds(parsedChannels);
};

function estimateUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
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

async function readResponseTextWithByteLimit(
  response: Response,
  maxBytes: number,
  controller: AbortController | null
): Promise<string> {
  const contentLengthHeader = response.headers?.get?.('content-length');
  if (contentLengthHeader) {
    const declaredBytes = parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      try {
        controller?.abort();
      } catch {
        // Ignore abort errors
      }
      throw new Error(`M3U payload exceeds limit (${declaredBytes} > ${maxBytes} bytes)`);
    }
  }

  const body = (response as unknown as {
    body?: { getReader?: () => { read: () => Promise<{ done: boolean; value?: Uint8Array }>; cancel?: () => Promise<unknown> } };
  }).body;

  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const decoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
    let totalBytes = 0;
    let result = '';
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
          throw new Error(`M3U stream exceeds limit (${totalBytes} > ${maxBytes} bytes)`);
        }
        if (decoder) {
          result += decoder.decode(value, { stream: true });
        } else {
          result += String.fromCharCode(...Array.from(value));
        }
      }
      if (decoder) {
        result += decoder.decode();
      }
      return result;
    } catch (err) {
      try {
        await reader.cancel?.();
      } catch {
        // Ignore cancel errors
      }
      throw err;
    }
  }

  const text = await response.text();
  if (estimateUtf8ByteLength(text) > maxBytes) {
    throw new Error(`M3U text exceeds limit (> ${maxBytes} bytes)`);
  }
  return text;
}

export const fetchAndParseM3u = async (
  m3uUrl: string,
  options: FetchM3uOptions = {}
): Promise<Channel[]> => {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? M3U_FETCH_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? M3U_MAX_BYTES;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  try {
    timerId = setTimeout(() => {
      try {
        controller?.abort();
      } catch {
        // Ignore abort errors
      }
    }, timeoutMs);

    const response = await fetchImpl(m3uUrl, {
      signal: controller?.signal,
    });
    if (!response || !response.ok) {
      throw new Error(`Failed to fetch M3U: ${response?.statusText || 'unknown error'}`);
    }
    const m3uText = await readResponseTextWithByteLimit(response, maxBytes, controller);
    return parseM3U(m3uText);
  } catch (error) {
    logger.info("Error fetching or parsing M3U:", error);
    return []; // Fallback to empty array on timeout, size limit, or network error
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
};

export const getPlayableUrl = (originalUrl: string | null): string | null => {
  if (!originalUrl) {
    return null;
  }
  // In React Native, we use the proxy for all http streams to avoid potential issues.
  // if (originalUrl.toLowerCase().startsWith('http://')) {
  //   // Use the baseURL from the existing api instance.
  //   if (!api.baseURL) {
  //       console.warn("API base URL is not set. Cannot create proxy URL.")
  //       return originalUrl; // Fallback to original URL
  //   }
  //   return `${api.baseURL}/proxy?url=${encodeURIComponent(originalUrl)}`;
  // }
  // HTTPS streams can be played directly.
  return originalUrl;
};
