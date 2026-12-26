import AsyncStorage from "@react-native-async-storage/async-storage";
import { normalizeTitleForMatch } from "./searchVariants";

export { normalizeTitleForMatch };

// region: --- Interface Definitions ---
export interface DoubanItem {
  title: string;
  poster: string;
  rate?: string;
}

export interface DoubanResponse {
  code: number;
  message: string;
  list: DoubanItem[];
  hasMore?: boolean;
}

const MOVIE_RECOMMENDS_TAGS = new Set([
  "剧情",
  "动作",
  "喜剧",
  "爱情",
  "科幻",
  "悬疑",
  "惊悚",
  "恐怖",
  "犯罪",
  "战争",
  "灾难",
  "冒险",
  "奇幻",
  "动画",
  "家庭",
  "历史",
  "武侠",
  "古装",
  "纪录片",
  "传记",
  "音乐",
  "歌舞",
  "西部",
  "运动",
  "儿童",
  "青春",
  "励志",
  "推理",
  "黑色电影",
  "短片",
  "同性",
]);
const TV_RECOMMENDS_TAGS = new Set([
  "动画",
  "剧情",
  "喜剧",
  "爱情",
  "悬疑",
  "犯罪",
  "科幻",
  "奇幻",
  "恐怖",
  "惊悚",
  "历史",
  "战争",
  "家庭",
  "武侠",
  "古装",
  "冒险",
  "灾难",
  "青春",
  "励志",
  "纪录片",
]);
const TV_REGION_TAGS: Record<string, string> = {
  台剧: "中国台湾",
  泰剧: "泰国",
  印度剧: "印度",
  德剧: "德国",
  法剧: "法国",
  西班牙剧: "西班牙",
  俄剧: "俄罗斯",
  意大利剧: "意大利",
};
const MOVIE_REGION_TAGS: Record<string, string> = {
  香港: "中国香港",
  台湾: "中国台湾",
  泰国: "泰国",
  印度: "印度",
  法国: "法国",
};
const RECOMMENDS_HAS_MORE_THRESHOLD = 15;

const getDoubanRecommendsRegion = (type: "movie" | "tv", tag: string): string => {
  const regionMap = type === "movie" ? MOVIE_REGION_TAGS : TV_REGION_TAGS;
  return Object.prototype.hasOwnProperty.call(regionMap, tag) ? regionMap[tag] : "";
};

export function shouldUseDoubanRecommends(type: "movie" | "tv", tag: string): boolean {
  if (getDoubanRecommendsRegion(type, tag)) {
    return true;
  }
  if (type === "movie") {
    return MOVIE_RECOMMENDS_TAGS.has(tag);
  }
  return TV_RECOMMENDS_TAGS.has(tag);
}

export interface VideoDetail {
  id: string;
  title: string;
  poster: string;
  source: string;
  source_name: string;
  desc?: string;
  type?: string;
  year?: string;
  area?: string;
  director?: string;
  actor?: string;
  remarks?: string;
}

export interface SearchResult {
  id: number;
  title: string;
  poster: string;
  episodes: string[];
  source: string;
  source_name: string;
  class?: string;
  year: string;
  desc?: string;
  type_name?: string;
}

export interface Favorite {
  cover: string;
  title: string;
  source_name: string;
  total_episodes: number;
  search_title: string;
  year: string;
  save_time?: number;
}

export interface PlayRecord {
  title: string;
  source_name: string;
  cover: string;
  index: number;
  total_episodes: number;
  play_time: number;
  total_time: number;
  save_time: number;
  year: string;
}

export interface ApiSite {
  key: string;
  api: string;
  name: string;
  detail?: string;
}

export interface ServerConfig {
  SiteName: string;
  StorageType: "localstorage" | "redis" | string;
}

export const DEFAULT_API_TIMEOUT_MS = 15_000;

export class ApiTimeoutError extends Error {
  public readonly isTimeout = true;
  public readonly timeoutMs: number;

  constructor(timeoutMs: number, message?: string) {
    super(message ?? `API request timed out after ${timeoutMs}ms`);
    this.name = "TimeoutError";
    this.timeoutMs = timeoutMs;
    Object.setPrototypeOf(this, ApiTimeoutError.prototype);
  }
}

export function isApiTimeoutError(error: unknown): error is ApiTimeoutError {
  return (
    error instanceof ApiTimeoutError ||
    (typeof error === "object" &&
      error !== null &&
      ((error as { name?: unknown }).name === "TimeoutError" ||
        (error as { isTimeout?: unknown }).isTimeout === true))
  );
}

const createAbortError = (reason?: unknown): Error => {
  if (reason instanceof Error) {
    return reason;
  }
  const err = new Error(
    typeof reason === "string" && reason ? reason : "The operation was aborted."
  );
  err.name = "AbortError";
  return err;
};

export class API {
  public baseURL: string = "";
  private defaultTimeoutMs: number = DEFAULT_API_TIMEOUT_MS;

  // 会话恢复回调（由 authStore 注册），401 时自动重登并重试一次
  private sessionRestorer: (() => Promise<boolean>) | null = null;

  constructor(baseURL?: string, timeoutMs: number = DEFAULT_API_TIMEOUT_MS) {
    if (baseURL) {
      this.baseURL = baseURL;
    }
    this.setTimeoutMs(timeoutMs);
  }

  public setBaseUrl(url: string) {
    this.baseURL = url;
  }

  public setTimeoutMs(timeoutMs: number) {
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      this.defaultTimeoutMs = timeoutMs;
    }
  }

  public setSessionRestorer(restorer: (() => Promise<boolean>) | null) {
    this.sessionRestorer = restorer;
  }

  private async _fetchWithTimeout(
    fullUrl: string,
    options: RequestInit,
    timeoutMs: number
  ): Promise<Response> {
    const effectiveTimeoutMs =
      Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : this.defaultTimeoutMs;
    const externalSignal = options.signal ?? undefined;

    if (externalSignal?.aborted) {
      throw createAbortError(externalSignal.reason);
    }

    const controller = new AbortController();
    let didTimeout = false;
    let timeoutError: ApiTimeoutError | null = null;
    let rejectAbort!: (reason?: unknown) => void;

    const abortPromise = new Promise<never>((_, reject) => {
      rejectAbort = reject;
    });

    const onExternalAbort = () => {
      if (!controller.signal.aborted) {
        if (externalSignal && externalSignal.reason !== undefined) {
          controller.abort(externalSignal.reason);
        } else {
          controller.abort();
        }
      }
    };

    const onControllerAbort = () => {
      if (didTimeout && timeoutError) {
        rejectAbort(timeoutError);
      } else {
        rejectAbort(createAbortError(externalSignal?.reason ?? controller.signal.reason));
      }
    };

    controller.signal.addEventListener("abort", onControllerAbort, { once: true });
    if (externalSignal) {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }

    const timeoutId = setTimeout(() => {
      didTimeout = true;
      timeoutError = new ApiTimeoutError(effectiveTimeoutMs);
      if (!controller.signal.aborted) {
        controller.abort(timeoutError);
      } else {
        rejectAbort(timeoutError);
      }
    }, effectiveTimeoutMs);

    const mergedOptions: RequestInit = {
      ...options,
      signal: controller.signal,
    };

    const fetchPromise = Promise.resolve().then(() => fetch(fullUrl, mergedOptions));
    // Prevent unhandled rejection if abortPromise wins the race before fetch settles
    fetchPromise.catch(() => {});

    try {
      return await Promise.race([fetchPromise, abortPromise]);
    } catch (error) {
      if (didTimeout && timeoutError) {
        throw timeoutError;
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
      controller.signal.removeEventListener("abort", onControllerAbort);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    }
  }

  private async _fetch(
    url: string,
    options: RequestInit = {},
    timeoutMs: number = this.defaultTimeoutMs
  ): Promise<Response> {
    if (!this.baseURL) {
      throw new Error("API_URL_NOT_SET");
    }

    // 框架默认会携带 cookie，无需手动设置
    const response = await this._fetchWithTimeout(`${this.baseURL}${url}`, options, timeoutMs);

    if (response.status === 401) {
      // 会话过期：自动重登后重试一次（登录接口本身除外，避免循环）
      if (this.sessionRestorer && !url.startsWith("/api/login")) {
        const restored = await this.sessionRestorer();
        if (restored) {
          const retryResponse = await this._fetchWithTimeout(
            `${this.baseURL}${url}`,
            options,
            timeoutMs
          );
          if (retryResponse.status === 401) {
            throw new Error("UNAUTHORIZED");
          }
          if (!retryResponse.ok) {
            throw new Error(`HTTP error! status: ${retryResponse.status}`);
          }
          return retryResponse;
        }
      }
      throw new Error("UNAUTHORIZED");
    }

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    return response;
  }

  async login(username?: string | undefined, password?: string): Promise<{ ok: boolean }> {
    const response = await this._fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });

    // 存储cookie到AsyncStorage
    const cookies = response.headers.get("Set-Cookie");
    if (cookies) {
      await AsyncStorage.setItem("authCookies", cookies);
    }

    return response.json();
  }

  async logout(): Promise<{ ok: boolean }> {
    const response = await this._fetch("/api/logout", {
      method: "POST",
    });
    await AsyncStorage.setItem("authCookies", '');
    return response.json();
  }

  async getServerConfig(): Promise<ServerConfig> {
    const response = await this._fetch("/api/server-config");
    return response.json();
  }

  async getFavorites(key?: string): Promise<Record<string, Favorite> | Favorite | null> {
    const url = key ? `/api/favorites?key=${encodeURIComponent(key)}` : "/api/favorites";
    const response = await this._fetch(url);
    return response.json();
  }

  async addFavorite(key: string, favorite: Omit<Favorite, "save_time">): Promise<{ success: boolean }> {
    const response = await this._fetch("/api/favorites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, favorite }),
    });
    return response.json();
  }

  async deleteFavorite(key?: string): Promise<{ success: boolean }> {
    const url = key ? `/api/favorites?key=${encodeURIComponent(key)}` : "/api/favorites";
    const response = await this._fetch(url, { method: "DELETE" });
    return response.json();
  }

  async getPlayRecords(): Promise<Record<string, PlayRecord>> {
    const response = await this._fetch("/api/playrecords");
    return response.json();
  }

  async savePlayRecord(key: string, record: Omit<PlayRecord, "save_time">): Promise<{ success: boolean }> {
    const response = await this._fetch("/api/playrecords", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, record }),
    });
    return response.json();
  }

  async deletePlayRecord(key?: string): Promise<{ success: boolean }> {
    const url = key ? `/api/playrecords?key=${encodeURIComponent(key)}` : "/api/playrecords";
    const response = await this._fetch(url, { method: "DELETE" });
    return response.json();
  }

  async getSearchHistory(): Promise<string[]> {
    const response = await this._fetch("/api/searchhistory");
    return response.json();
  }

  async addSearchHistory(keyword: string): Promise<string[]> {
    const response = await this._fetch("/api/searchhistory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyword }),
    });
    return response.json();
  }

  async deleteSearchHistory(keyword?: string): Promise<{ success: boolean }> {
    const url = keyword
      ? `/api/searchhistory?keyword=${encodeURIComponent(keyword)}`
      : "/api/searchhistory";
    const response = await this._fetch(url, { method: "DELETE" });
    return response.json();
  }

  getImageProxyUrl(imageUrl: string): string {
    return `${this.baseURL}/api/image-proxy?url=${encodeURIComponent(imageUrl)}`;
  }

  async getDoubanData(
    type: "movie" | "tv",
    tag: string,
    pageSize: number = 16,
    pageStart: number = 0
  ): Promise<DoubanResponse> {
    if (shouldUseDoubanRecommends(type, tag)) {
      const region = getDoubanRecommendsRegion(type, tag);
      const category = region ? "" : tag;
      const format = type === "tv" ? "电视剧" : "";
      const url = `/api/douban/recommends?kind=${type}&limit=${pageSize}&start=${pageStart}&category=${encodeURIComponent(category)}&format=${encodeURIComponent(format)}&region=${encodeURIComponent(region)}&year=&platform=&sort=&label=`;
      const response = await this._fetch(url);
      const data = await response.json();
      const list = Array.isArray(data?.list) ? data.list : [];
      return {
        ...data,
        list,
        hasMore: list.length >= RECOMMENDS_HAS_MORE_THRESHOLD,
      };
    }

    const url = `/api/douban?type=${type}&tag=${encodeURIComponent(tag)}&pageSize=${pageSize}&pageStart=${pageStart}`;
    const response = await this._fetch(url);
    return response.json();
  }

  async searchVideos(query: string, signal?: AbortSignal): Promise<{ results: SearchResult[] }> {
    const url = `/api/search?q=${encodeURIComponent(query)}`;
    const response = await this._fetch(url, signal ? { signal } : {});
    return response.json();
  }

  async searchVideo(query: string, resourceId: string, signal?: AbortSignal): Promise<{ results: SearchResult[] }> {
    const url = `/api/search/one?q=${encodeURIComponent(query)}&resourceId=${encodeURIComponent(resourceId)}`;
    const response = await this._fetch(url, { signal });
    const data = await response.json();
    const list = Array.isArray(data?.results) ? data.results : [];
    const normalizedQuery = normalizeTitleForMatch(query);
    return {
      results: list.filter(
        (item: any) =>
          typeof item?.title === "string" &&
          normalizeTitleForMatch(item.title) === normalizedQuery
      ),
    };
  }

  async getResources(signal?: AbortSignal): Promise<ApiSite[]> {
    const url = `/api/search/resources`;
    const response = await this._fetch(url, { signal });
    return response.json();
  }

  async getVideoDetail(source: string, id: string): Promise<VideoDetail> {
    const url = `/api/detail?source=${source}&id=${id}`;
    const response = await this._fetch(url);
    return response.json();
  }
}

// 默认实例
export let api = new API();
