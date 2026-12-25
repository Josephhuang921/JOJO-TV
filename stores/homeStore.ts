import { create } from "zustand";
import { api, SearchResult, PlayRecord } from "@/services/api";
import { PlayRecordManager } from "@/services/storage";
import useAuthStore from "./authStore";
import { useSettingsStore } from "./settingsStore";
import {
  HOME_PRELOAD_TARGET,
  MAX_ITEMS_PER_CACHE,
  MAX_PRELOAD_ATTEMPTS,
  computeHasMore,
  mergeUniqueItems,
  shouldPreloadMore,
} from "@/utils/homePagination";

export type RowItem = (SearchResult | PlayRecord) & {
  id: string;
  source: string;
  title: string;
  poster: string;
  progress?: number;
  play_time?: number;
  lastPlayed?: number;
  episodeIndex?: number;
  sourceName?: string;
  totalEpisodes?: number;
  year?: string;
  rate?: string;
};

export interface Category {
  title: string;
  type?: "movie" | "tv" | "record";
  tag?: string;
  tags?: string[];
}

const initialCategories: Category[] = [
  { title: "最近播放", type: "record" },
  { title: "热门剧集", type: "tv", tag: "热门" },
  {
    title: "电视剧",
    type: "tv",
    tags: [
      "台剧",
      "美剧",
      "韩剧",
      "日剧",
      "国产剧",
      "港剧",
      "英剧",
      "泰剧",
      "动画",
      "日本动画",
      "悬疑",
      "科幻",
      "犯罪",
      "剧情",
      "喜剧",
      "爱情",
      "惊悚",
      "恐怖",
      "奇幻",
      "冒险",
      "灾难",
      "历史",
      "战争",
      "武侠",
      "古装",
      "家庭",
      "青春",
      "励志",
      "纪录片",
      "印度剧",
      "德剧",
      "法剧",
      "西班牙剧",
      "俄剧",
      "意大利剧",
    ],
  },
  {
    title: "电影",
    type: "movie",
    tags: [
      "热门",
      "最新",
      "豆瓣高分",
      "经典",
      "台湾",
      "香港",
      "华语",
      "欧美",
      "韩国",
      "日本",
      "动作",
      "科幻",
      "悬疑",
      "喜剧",
      "爱情",
      "惊悚",
      "恐怖",
      "犯罪",
      "剧情",
      "动画",
      "灾难",
      "奇幻",
      "冒险",
      "战争",
      "纪录片",
      "冷门佳片",
      "泰国",
      "印度",
      "法国",
      "家庭",
      "历史",
      "武侠",
      "古装",
      "推理",
      "传记",
      "音乐",
      "歌舞",
      "西部",
      "运动",
      "儿童",
      "青春",
      "励志",
      "黑色电影",
      "短片",
      "同性",
    ],
  },
  { title: "综艺", type: "tv", tag: "综艺" },
  { title: "豆瓣 Top250", type: "movie", tag: "top250" },
  { title: "动画", type: "tv", tag: "日本动画" },
];

// 添加缓存项接口
interface CacheItem {
  data: RowItem[];
  pageStart: number;
  timestamp: number;
  type: 'movie' | 'tv' | 'record';
  hasMore: boolean;
}

const CACHE_EXPIRE_TIME = 5 * 60 * 1000; // 5分钟过期
const MAX_CACHE_SIZE = 10; // 最大缓存容量

export const getHomeCacheKey = (category: Category, apiBaseUrl?: string | null): string => {
  const normalizedBase = typeof apiBaseUrl === "string" ? apiBaseUrl.trim().replace(/\/+$/, "") : "";
  return `${normalizedBase}|${category.type || "unknown"}-${category.title}-${category.tag || ""}`;
};

const normalizeCategory = (category: Category): Category => {
  if (category.tags && category.tags.length > 0 && !category.tag) {
    return { ...category, tag: category.tags[0] };
  }
  return category;
};

const isValidCache = (cacheItem: CacheItem) => {
  return cacheItem.data.length > 0 && Date.now() - cacheItem.timestamp < CACHE_EXPIRE_TIME;
};

interface HomeState {
  categories: Category[];
  selectedCategory: Category;
  contentData: RowItem[];
  loading: boolean;
  loadingMore: boolean;
  pageStart: number;
  hasMore: boolean;
  error: string | null;
  fetchInitialData: (options?: { silent?: boolean }) => Promise<void>;
  loadMoreData: (options?: { silent?: boolean }) => Promise<void>;
  selectCategory: (category: Category) => void;
  refreshPlayRecords: () => Promise<void>;
  clearError: () => void;
}

// 内存缓存，应用生命周期内有效
const dataCache = new Map<string, CacheItem>();
let isLoadMoreInFlight = false;
let requestGeneration = 0;
let activeLoadToken = 0;

export const clearHomeDataCache = () => {
  dataCache.clear();
  isLoadMoreInFlight = false;
  requestGeneration += 1;
  activeLoadToken += 1;
};

const useHomeStore = create<HomeState>((set, get) => {
  const startPreload = (generation: number) => {
    void (async () => {
      let attempts = 0;
      while (generation === requestGeneration && attempts < MAX_PRELOAD_ATTEMPTS) {
        const state = get();
        if (
          !state.selectedCategory ||
          state.selectedCategory.type === "record" ||
          !state.selectedCategory.tag
        ) {
          return;
        }
        if (!shouldPreloadMore(state.contentData.length, state.hasMore, HOME_PRELOAD_TARGET)) {
          return;
        }
        if (isLoadMoreInFlight) {
          return;
        }
        const prevPageStart = state.pageStart;
        const prevLen = state.contentData.length;
        attempts += 1;
        await state.loadMoreData({ silent: true });
        if (generation !== requestGeneration) {
          return;
        }
        const nextState = get();
        // Stop on error or empty/no-progress response so retry waits for scroll/user action
        if (nextState.pageStart === prevPageStart && nextState.contentData.length === prevLen) {
          return;
        }
      }
    })();
  };

  return {
  categories: initialCategories,
  selectedCategory: initialCategories[0],
  contentData: [],
  loading: true,
  loadingMore: false,
  pageStart: 0,
  hasMore: true,
  error: null,

  fetchInitialData: async (options = {}) => {
    const { silent = false } = options;
    const startGeneration = requestGeneration;
    const { apiBaseUrl } = useSettingsStore.getState();

    // Unconfigured server: stop loading cleanly so UI shows config prompt instead of spinning forever
    if (!apiBaseUrl || !apiBaseUrl.trim()) {
      set({ loading: false, loadingMore: false });
      return;
    }

    try {
      await useAuthStore.getState().checkLoginStatus(apiBaseUrl);
    } catch {
      // Allow downstream request/error handling to run without wedging loading state
    }

    // Discard if category switched or cache cleared while checking login status
    if (startGeneration !== requestGeneration) {
      return;
    }

    const { selectedCategory, contentData } = get();
    const cacheKey = getHomeCacheKey(selectedCategory, apiBaseUrl);

    // 最近播放不缓存，始终实时获取；silent 刷新时不清空列表以保留捲動與焦點
    if (selectedCategory.type === 'record') {
      if (silent && contentData.length > 0) {
        await get().loadMoreData({ silent: true });
        return;
      }
      if (!silent && get().loading && isLoadMoreInFlight && get().pageStart === 0) {
        return;
      }
      requestGeneration += 1;
      activeLoadToken += 1;
      isLoadMoreInFlight = false;
      set({ loading: true, loadingMore: false, contentData: [], pageStart: 0, hasMore: true, error: null });
      await get().loadMoreData();
      return;
    }

    // 检查缓存（空陣列視為無快取，避免 5 分鐘內持續拿空資料）
    const cachedData = dataCache.get(cacheKey);
    if (cachedData && isValidCache(cachedData)) {
      // If we already have more paginated items loaded in memory, keep them intact
      if (contentData.length >= cachedData.data.length && contentData.length > 0) {
        set({ loading: false, error: null });
        if (!isLoadMoreInFlight && shouldPreloadMore(contentData.length, get().hasMore, HOME_PRELOAD_TARGET)) {
          startPreload(requestGeneration);
        }
        return;
      }
      set({
        loading: false,
        loadingMore: false,
        contentData: cachedData.data,
        pageStart: cachedData.pageStart,
        hasMore: cachedData.hasMore,
        error: null
      });
      if (!isLoadMoreInFlight && shouldPreloadMore(cachedData.data.length, cachedData.hasMore, HOME_PRELOAD_TARGET)) {
        startPreload(requestGeneration);
      }
      return;
    }
    if (cachedData) {
      dataCache.delete(cacheKey);
    }

    // Skip duplicate initial fetch if one is already in flight for this generation
    if (!silent && get().loading && isLoadMoreInFlight && get().pageStart === 0) {
      return;
    }

    requestGeneration += 1;
    activeLoadToken += 1;
    isLoadMoreInFlight = false;
    const loadGen = requestGeneration;

    set({ loading: true, loadingMore: false, contentData: [], pageStart: 0, hasMore: true, error: null });
    await get().loadMoreData();

    // Start background sequential preload after initial load succeeds
    if (loadGen === requestGeneration) {
      const postState = get();
      if (
        !postState.error &&
        postState.contentData.length > 0 &&
        shouldPreloadMore(postState.contentData.length, postState.hasMore, HOME_PRELOAD_TARGET)
      ) {
        startPreload(loadGen);
      }
    }
  },

  loadMoreData: async (options = {}) => {
    const { silent = false } = options;
    const { selectedCategory, pageStart, loadingMore, hasMore } = get();
    // In-flight guard applies to both normal and silent requests
    if (isLoadMoreInFlight) return;
    if (selectedCategory.type !== "record" && !hasMore) return;
    if (!silent && loadingMore) return;

    const loadGen = requestGeneration;
    const loadToken = ++activeLoadToken;
    const requestApiBaseUrl = useSettingsStore.getState().apiBaseUrl;
    isLoadMoreInFlight = true;
    if (!silent && pageStart > 0) {
      set({ loadingMore: true });
    }

    try {
      if (selectedCategory.type === "record") {
        const { isLoggedIn } = useAuthStore.getState();
        if (!isLoggedIn) {
          if (loadGen !== requestGeneration || loadToken !== activeLoadToken) return;
          set({ contentData: [], hasMore: false });
          return;
        }
        const records = await PlayRecordManager.getAll();
        if (loadGen !== requestGeneration || loadToken !== activeLoadToken) return;
        const safeRecords = records && typeof records === "object" ? records : {};
        const rowItems = Object.entries(safeRecords)
          .map(([key, record]) => {
            const [source, id] = key.split("+");
            return {
              ...record,
              id,
              source,
              progress:
                record.total_time > 0
                  ? Math.min(1, Math.max(0, record.play_time / record.total_time))
                  : 0,
              poster: record.cover,
              sourceName: record.source_name,
              episodeIndex: record.index,
              totalEpisodes: record.total_episodes,
              lastPlayed: record.save_time,
              play_time: record.play_time,
            };
          })
          // .filter((record) => record.progress !== undefined && record.progress > 0 && record.progress < 1)
          .sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));

        set({ contentData: rowItems, hasMore: false });
      } else if (selectedCategory.type && selectedCategory.tag) {
        const result = await api.getDoubanData(
          selectedCategory.type,
          selectedCategory.tag,
          20,
          pageStart
        );

        // Discard stale responses after category switch / new initial load / server change
        if (
          loadGen !== requestGeneration ||
          loadToken !== activeLoadToken ||
          useSettingsStore.getState().apiBaseUrl !== requestApiBaseUrl
        ) {
          return;
        }

        const resultList = Array.isArray(result?.list) ? result.list : [];
        const rawReturnedCount = resultList.length;
        const newItems = resultList.map((item) => {
          const rawId = (item as { id?: string | number | null }).id;
          const resolvedId =
            rawId !== undefined && rawId !== null && String(rawId).trim() !== ""
              ? String(rawId)
              : item.title;
          return {
            ...item,
            id: resolvedId,
            source: "douban",
          };
        }) as RowItem[];

        const cacheKey = getHomeCacheKey(selectedCategory, requestApiBaseUrl);
        const nextHasMore =
          typeof result?.hasMore === "boolean"
            ? result.hasMore
            : computeHasMore(rawReturnedCount);
        const nextRawPageStart = pageStart + rawReturnedCount;

        if (pageStart === 0) {
          const dedupedItems = mergeUniqueItems([], newItems);

          if (dedupedItems.length > 0) {
            // 清理过期或空缓存
            for (const [key, value] of dataCache.entries()) {
              if (!isValidCache(value)) {
                dataCache.delete(key);
              }
            }

            // 如果缓存太大，删除最旧的项
            if (dataCache.size >= MAX_CACHE_SIZE) {
              const oldestKey = Array.from(dataCache.keys())[0];
              dataCache.delete(oldestKey);
            }

            const cacheItems = dedupedItems.slice(0, MAX_ITEMS_PER_CACHE);

            // 存储新缓存
            dataCache.set(cacheKey, {
              data: cacheItems,
              pageStart: nextRawPageStart,
              timestamp: Date.now(),
              type: selectedCategory.type,
              hasMore: nextHasMore,
            });
          } else {
            dataCache.delete(cacheKey);
          }

          set({
            contentData: dedupedItems,
            pageStart: nextRawPageStart,
            hasMore: nextHasMore,
          });
        } else {
          // 增量加载时同步更新缓存（上限 60）
          const existingCache = dataCache.get(cacheKey);
          if (existingCache) {
            if (existingCache.data.length < MAX_ITEMS_PER_CACHE) {
              const mergedCacheData = mergeUniqueItems(existingCache.data, newItems);
              const limitedCacheData = mergedCacheData.slice(0, MAX_ITEMS_PER_CACHE);

              dataCache.set(cacheKey, {
                ...existingCache,
                data: limitedCacheData,
                // Only advance cached pageStart when all merged items fit in cache
                // so a later cache hit won't skip items that were truncated past 60.
                pageStart:
                  mergedCacheData.length <= MAX_ITEMS_PER_CACHE
                    ? nextRawPageStart
                    : existingCache.pageStart,
                hasMore: nextHasMore,
              });
            }
          }

          // 更新状态：以 source+id+year 去重，pageStart 以 API 原始回傳筆數推進
          set((state) => ({
            contentData: mergeUniqueItems(state.contentData, newItems),
            pageStart: state.pageStart + rawReturnedCount,
            hasMore: nextHasMore,
          }));
        }
      } else if (selectedCategory.tags) {
        // It's a container category, do not load content, but clear current content
        set({ contentData: [], hasMore: false });
      } else {
        set({ hasMore: false });
      }
    } catch (err: any) {
      // Discard errors from stale requests
      if (loadGen !== requestGeneration || loadToken !== activeLoadToken) {
        return;
      }

      // Preserve existing content & focus on append/preload errors
      if (silent || get().contentData.length > 0) {
        return;
      }

      let errorMessage = "加载失败，请重试";
      const message = typeof err?.message === "string" ? err.message : "";

      if (message === "API_URL_NOT_SET") {
        errorMessage = "请点击右上角设置按钮，配置您的服务器地址";
      } else if (message === "UNAUTHORIZED") {
        // 会话超时：API 层已尝试自动重登并重试，仍失败说明重登也没成功，
        // 此时才提示用户重新登录（登录框由 restoreSession 弹出）。
        errorMessage = "认证失败，请重新登录";
      } else if (message.includes("Network")) {
        errorMessage = "网络连接失败，请检查网络连接";
      } else if (message.includes("timeout")) {
        errorMessage = "请求超时，请检查网络或服务器状态";
      } else if (message.includes("404")) {
        errorMessage = "服务器API路径不正确，请检查服务器配置";
      } else if (message.includes("500")) {
        errorMessage = "服务器内部错误，请联系管理员";
      } else if (message.includes("403")) {
        errorMessage = "访问被拒绝，请检查权限设置";
      }

      set({ error: errorMessage });
    } finally {
      // Only the owning request may clear the in-flight flag or loading indicators
      if (loadToken === activeLoadToken) {
        isLoadMoreInFlight = false;
      }
      if (loadGen === requestGeneration && loadToken === activeLoadToken) {
        set({ loading: false, loadingMore: false });
      }
    }
  },

  selectCategory: (category: Category) => {
    const resolvedCategory = normalizeCategory(category);
    const currentCategory = get().selectedCategory;
    const { apiBaseUrl } = useSettingsStore.getState();
    const cacheKey = getHomeCacheKey(resolvedCategory, apiBaseUrl);

    if (
      currentCategory.title !== resolvedCategory.title ||
      currentCategory.tag !== resolvedCategory.tag
    ) {
      // Invalidate any in-flight load/preload from the previous category
      requestGeneration += 1;
      activeLoadToken += 1;
      isLoadMoreInFlight = false;
      const gen = requestGeneration;

      const hasServer = Boolean(apiBaseUrl && apiBaseUrl.trim());
      set({
        selectedCategory: resolvedCategory,
        contentData: [],
        pageStart: 0,
        hasMore: true,
        loading: hasServer,
        loadingMore: false,
        error: null,
      });

      if (!hasServer) {
        return;
      }

      if (resolvedCategory.type === "record") {
        get().fetchInitialData();
        return;
      }

      const cachedData = dataCache.get(cacheKey);
      if (cachedData && isValidCache(cachedData)) {
        set({
          contentData: cachedData.data,
          pageStart: cachedData.pageStart,
          hasMore: cachedData.hasMore,
          loading: false,
          loadingMore: false,
          error: null,
        });
        if (shouldPreloadMore(cachedData.data.length, cachedData.hasMore, HOME_PRELOAD_TARGET)) {
          startPreload(gen);
        }
      } else {
        // 删除过期缓存
        if (cachedData) {
          dataCache.delete(cacheKey);
        }
        get().fetchInitialData();
      }
      return;
    }

    // Re-pressing the already-selected category/tag retries when in error or empty state
    const { loading, error, contentData } = get();
    if (!loading && (Boolean(error) || contentData.length === 0)) {
      if (!apiBaseUrl || !apiBaseUrl.trim()) return;
      set({ error: null });
      get().fetchInitialData();
    }
  },

  refreshPlayRecords: async () => {
    const { apiBaseUrl } = useSettingsStore.getState();
    // 设置尚未加载完成（apiBaseUrl 为空）时无法判断登录态，直接跳过，
    // 避免冷启动首帧（子组件 focus 早于 loadSettings 完成）误删"最近播放"分类。
    if (!apiBaseUrl) return;
    await useAuthStore.getState().checkLoginStatus(apiBaseUrl);
    const { isLoggedIn } = useAuthStore.getState();
    if (!isLoggedIn) {
      set((state) => {
        const recordCategoryExists = state.categories.some((c) => c.type === "record");
        if (recordCategoryExists) {
          const newCategories = state.categories.filter((c) => c.type !== "record");
          if (state.selectedCategory.type === "record") {
            get().selectCategory(newCategories[0] || null);
          }
          return { categories: newCategories };
        }
        return {};
      });
      return;
    }
    const records = await PlayRecordManager.getAll();
    const hasRecords = Boolean(records && typeof records === "object" && Object.keys(records).length > 0);
    set((state) => {
      const recordCategoryExists = state.categories.some((c) => c.type === "record");
      if (hasRecords && !recordCategoryExists) {
        return { categories: [initialCategories[0], ...state.categories] };
      }
      if (!hasRecords && recordCategoryExists) {
        const newCategories = state.categories.filter((c) => c.type !== "record");
        if (state.selectedCategory.type === "record") {
          get().selectCategory(newCategories[0] || null);
        }
        return { categories: newCategories };
      }
      return {};
    });

    if (get().selectedCategory.type === "record") {
      await get().fetchInitialData({ silent: true });
    } else if (get().contentData.length === 0) {
      await get().fetchInitialData();
    }
  },

  clearError: () => {
    set({ error: null });
  },
  };
});

export default useHomeStore;
