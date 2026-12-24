import { Channel, parseM3U } from "./m3u";

export const IPTV_ORG_SOURCE_NOTICE = "公開頻道：iptv-org（Unlicense）";
export const IPTV_ORG_TW_URL = "https://iptv-org.github.io/iptv/countries/tw.m3u";
export const IPTV_ORG_ZHO_URL = "https://iptv-org.github.io/iptv/languages/zho.m3u";
export const IPTV_ORG_GROUP_TW = "公開頻道·台灣";
export const IPTV_ORG_GROUP_ZHO = "公開頻道·中文";
export const IPTV_ORG_ZHO_LIMIT = 300;
export const IPTV_ORG_FETCH_TIMEOUT_MS = 10000;

export interface FetchIptvOrgOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

async function fetchPlaylistText(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<string> {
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
    const resp = await fetchImpl(url, {
      method: "GET",
      signal: controller?.signal,
    });
    if (!resp || !resp.ok) {
      return "";
    }
    return await resp.text();
  } catch {
    return "";
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

/**
 * Fetch public iptv-org Taiwan and Chinese channel lists as additional groups.
 * Never throws: returns an empty array if both sources fail or time out.
 * Data license: Unlicense (public domain).
 */
export async function fetchIptvOrgChannels(
  options: FetchIptvOrgOptions = {}
): Promise<Channel[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? IPTV_ORG_FETCH_TIMEOUT_MS;

  try {
    const [twText, zhoText] = await Promise.all([
      fetchPlaylistText(IPTV_ORG_TW_URL, fetchImpl, timeoutMs),
      fetchPlaylistText(IPTV_ORG_ZHO_URL, fetchImpl, timeoutMs),
    ]);

    const seenUrls = new Set<string>();
    const twChannels: Channel[] = [];
    if (twText) {
      for (const ch of parseM3U(twText)) {
        if (!ch.url || seenUrls.has(ch.url)) continue;
        seenUrls.add(ch.url);
        twChannels.push({
          ...ch,
          group: IPTV_ORG_GROUP_TW,
          origin: "iptv-org",
        });
      }
    }

    const zhoChannels: Channel[] = [];
    if (zhoText) {
      for (const ch of parseM3U(zhoText)) {
        if (zhoChannels.length >= IPTV_ORG_ZHO_LIMIT) break;
        if (!ch.url || seenUrls.has(ch.url)) continue;
        seenUrls.add(ch.url);
        zhoChannels.push({
          ...ch,
          group: IPTV_ORG_GROUP_ZHO,
          origin: "iptv-org",
        });
      }
    }

    return [...twChannels, ...zhoChannels];
  } catch {
    return [];
  }
}
