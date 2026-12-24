import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  View,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  Modal,
  useTVEventHandler,
  HWEvent,
  Text,
  Pressable,
  TouchableOpacity,
  Platform,
  StatusBar,
} from "react-native";
import { useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Radio, X, Check, Maximize, Minimize, ChevronLeft, List } from "lucide-react-native";
import LivePlayer, { LiveChannelOverlayInfo } from "@/components/LivePlayer";
import {
  fetchAndParseM3u,
  getPlayableUrl,
  Channel,
  buildGroupedChannels,
  ensureUniqueChannelIds,
} from "@/services/m3u";
import { fetchIptvOrgChannels, IPTV_ORG_SOURCE_NOTICE } from "@/services/iptvOrg";
import {
  EPG_CACHE_TTL_MS,
  EPG_MAX_CONSECUTIVE_RETRIES,
  EpgProgramme,
  computeEpgRetryDelayMs,
  fetchEpgForChannels,
  getNowNext,
  isEpgExpired,
} from "@/services/epg";
import { ThemedView } from "@/components/ThemedView";
import { StyledButton } from "@/components/StyledButton";
import { useSettingsStore } from "@/stores/settingsStore";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";
import { getCommonResponsiveStyles } from "@/utils/ResponsiveStyles";
import ResponsiveNavigation from "@/components/navigation/ResponsiveNavigation";
import ResponsiveHeader from "@/components/navigation/ResponsiveHeader";
import { DeviceUtils } from "@/utils/DeviceUtils";
import { Colors } from "@/constants/Colors";
import { IOSTheme } from "@/constants/IOSTheme";
import { TvSafeArea, useTvLayout } from "@/components/TvSafeArea";
import { TvTopNav, TvTopNavHandles } from "@/components/TvTopNav";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { useNodeHandles, useSingleNodeHandle } from "@/hooks/useNodeHandles";

const OVERLAY_DURATION_MS = 4000;
const TV_CHANNEL_ROW_HEIGHT = 68;
const TV_CHANNEL_ROW_SEPARATOR_HEIGHT = 6;
const TV_CHANNEL_LIST_PAD_V = 4;
const MOBILE_CONTROLS_HIDE_MS = 3000;
const MOBILE_CHANNEL_ROW_HEIGHT = 64;
const MOBILE_DRAWER_ROW_HEIGHT = 60;

const TvChannelRowSeparator = () => <View style={tvPanelStyles.channelRowSeparator} />;
const MobileRowSeparator = () => <View style={mobileLiveStyles.rowSeparator} />;

const getTvChannelItemLayout = (_data: ArrayLike<Channel> | null | undefined, index: number) => ({
  length: TV_CHANNEL_ROW_HEIGHT,
  offset:
    TV_CHANNEL_LIST_PAD_V + (TV_CHANNEL_ROW_HEIGHT + TV_CHANNEL_ROW_SEPARATOR_HEIGHT) * index,
  index,
});

const getMobileChannelItemLayout = (
  _data: ArrayLike<Channel> | null | undefined,
  index: number
) => ({
  length: MOBILE_CHANNEL_ROW_HEIGHT,
  offset: (MOBILE_CHANNEL_ROW_HEIGHT + IOSTheme.hairlineWidth) * index,
  index,
});

const getMobileDrawerItemLayout = (
  _data: ArrayLike<Channel> | null | undefined,
  index: number
) => ({
  length: MOBILE_DRAWER_ROW_HEIGHT,
  offset: (MOBILE_DRAWER_ROW_HEIGHT + IOSTheme.hairlineWidth) * index,
  index,
});

interface LiveGroupRowProps {
  name: string;
  count: number;
  isSelected: boolean;
  fontSize: number;
  lineHeight: number;
  metaFontSize: number;
  metaLineHeight: number;
  nextFocusUp?: number;
  nextFocusDown?: number;
  nextFocusLeft?: number;
  nextFocusRight?: number;
  registerNode?: (node: any) => void;
  onFocusGroup?: () => void;
  onSelect: (group: string) => void;
}

const LiveGroupRow = React.memo<LiveGroupRowProps>(({
  name,
  count,
  isSelected,
  fontSize,
  lineHeight,
  metaFontSize,
  metaLineHeight,
  nextFocusUp,
  nextFocusDown,
  nextFocusLeft,
  nextFocusRight,
  registerNode,
  onFocusGroup,
  onSelect,
}) => {
  const [isFocused, setIsFocused] = useState(false);

  const handleFocus = useCallback(() => {
    setIsFocused(true);
    onFocusGroup?.();
  }, [onFocusGroup]);
  const handleBlur = useCallback(() => setIsFocused(false), []);
  const handlePress = useCallback(() => onSelect(name), [onSelect, name]);

  return (
    <Pressable
      ref={registerNode}
      focusable={true}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      android_ripple={Platform.isTV ? { color: "transparent" } : undefined}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onPress={handlePress}
      style={({ focused }) => [
        tvPanelStyles.groupRow,
        isSelected && tvPanelStyles.groupRowSelected,
        (focused || isFocused) && tvPanelStyles.groupRowFocused,
      ]}
    >
      {({ focused }) => {
        const activeFocused = focused || isFocused;
        return (
          <>
            {isSelected && (
              <View
                style={[
                  tvPanelStyles.groupIndicator,
                  activeFocused && tvPanelStyles.groupIndicatorFocused,
                ]}
              />
            )}
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[
                tvPanelStyles.groupName,
                { fontSize, lineHeight },
                isSelected && tvPanelStyles.groupNameSelected,
                activeFocused && tvPanelStyles.groupNameFocused,
              ]}
            >
              {name}
            </Text>
            <View
              style={[
                tvPanelStyles.groupCountBadge,
                isSelected && tvPanelStyles.groupCountBadgeSelected,
              ]}
            >
              <Text
                style={[
                  tvPanelStyles.groupCountText,
                  { fontSize: metaFontSize, lineHeight: metaLineHeight },
                ]}
              >
                {count}
              </Text>
            </View>
          </>
        );
      }}
    </Pressable>
  );
});
LiveGroupRow.displayName = "LiveGroupRow";

interface LiveChannelRowProps {
  channel: Channel;
  rowIndex: number;
  globalNumber: number; // 1-based
  isPlaying: boolean;
  epgNowTitle?: string;
  hasTVPreferredFocus?: boolean;
  titleFontSize: number;
  titleLineHeight: number;
  metaFontSize: number;
  metaLineHeight: number;
  nextFocusUp?: number;
  nextFocusDown?: number;
  nextFocusLeft?: number;
  nextFocusRight?: number;
  registerNode?: (node: any) => void;
  onFocusIndex?: (index: number) => void;
  onSelect: (channel: Channel, globalIdx: number) => void;
}

const LiveChannelRow = React.memo<LiveChannelRowProps>(({
  channel,
  rowIndex,
  globalNumber,
  isPlaying,
  epgNowTitle,
  hasTVPreferredFocus,
  titleFontSize,
  titleLineHeight,
  metaFontSize,
  metaLineHeight,
  nextFocusUp,
  nextFocusDown,
  nextFocusLeft,
  nextFocusRight,
  registerNode,
  onFocusIndex,
  onSelect,
}) => {
  const [isFocused, setIsFocused] = useState(false);

  const handleFocus = useCallback(() => {
    setIsFocused(true);
    onFocusIndex?.(rowIndex);
  }, [onFocusIndex, rowIndex]);
  const handleBlur = useCallback(() => setIsFocused(false), []);
  const handlePress = useCallback(
    () => onSelect(channel, globalNumber - 1),
    [onSelect, channel, globalNumber]
  );

  return (
    <Pressable
      ref={registerNode}
      focusable={true}
      hasTVPreferredFocus={hasTVPreferredFocus}
      nextFocusUp={nextFocusUp}
      nextFocusDown={nextFocusDown}
      nextFocusLeft={nextFocusLeft}
      nextFocusRight={nextFocusRight}
      android_ripple={Platform.isTV ? { color: "transparent" } : undefined}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onPress={handlePress}
      style={({ focused }) => [
        tvPanelStyles.channelRow,
        isPlaying && tvPanelStyles.channelRowPlaying,
        (focused || isFocused) && tvPanelStyles.channelRowFocused,
      ]}
      accessibilityRole="button"
      accessibilityState={{ selected: isPlaying }}
      accessibilityLabel={`${globalNumber} ${channel.name || "未命名頻道"}${isPlaying ? " 播放中" : ""}`}
    >
      {({ focused }) => {
        const activeFocused = focused || isFocused;
        return (
          <>
            {isPlaying && (
              <View
                style={[
                  tvPanelStyles.channelPlayingRail,
                  activeFocused && tvPanelStyles.channelPlayingRailFocused,
                ]}
              />
            )}
            <Text
              style={[
                tvPanelStyles.channelNumber,
                { fontSize: metaFontSize + 1, lineHeight: metaLineHeight + 2 },
                isPlaying && tvPanelStyles.channelNumberPlaying,
                activeFocused && tvPanelStyles.channelNumberFocused,
              ]}
            >
              {String(globalNumber).padStart(2, "0")}
            </Text>
            <View style={tvPanelStyles.channelTextWrap}>
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[
                  tvPanelStyles.channelName,
                  { fontSize: titleFontSize + 1, lineHeight: titleLineHeight + 2 },
                  isPlaying && tvPanelStyles.channelNamePlaying,
                  activeFocused && tvPanelStyles.channelNameFocused,
                ]}
              >
                {channel.name || "未命名頻道"}
              </Text>
              {epgNowTitle ? (
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={[
                    tvPanelStyles.channelEpg,
                    { fontSize: Math.max(10, metaFontSize), lineHeight: Math.max(14, metaLineHeight) },
                    activeFocused && tvPanelStyles.channelEpgFocused,
                  ]}
                >
                  {epgNowTitle}
                </Text>
              ) : null}
            </View>
            {isPlaying && (
              <View
                style={[
                  tvPanelStyles.playingBadge,
                  activeFocused && tvPanelStyles.playingBadgeFocused,
                ]}
              >
                <Radio size={Math.max(11, Math.round(metaFontSize * 0.9))} color="#FFFFFF" />
                <Text
                  style={[
                    tvPanelStyles.playingBadgeText,
                    { fontSize: Math.max(10, metaFontSize) },
                  ]}
                >
                  播放中
                </Text>
              </View>
            )}
          </>
        );
      }}
    </Pressable>
  );
});
LiveChannelRow.displayName = "LiveChannelRow";

function LiveScreenInner() {
  const router = useRouter();
  const m3uUrl = useSettingsStore((s) => s.m3uUrl);

  const responsiveConfig = useResponsiveLayout();
  const commonStyles = getCommonResponsiveStyles(responsiveConfig);
  const { deviceType, spacing, isPortrait, screenWidth } = responsiveConfig;
  const tvLayout = useTvLayout();
  const isTV = deviceType === "tv";
  const isMobile = deviceType === "mobile";
  const insets = useSafeAreaInsets();

  const [channels, setChannels] = useState<Channel[]>([]);
  const [groupedChannels, setGroupedChannels] = useState<Map<string, Channel[]>>(() => new Map());
  const [channelGroups, setChannelGroups] = useState<string[]>([]);
  const [selectedGroup, setSelectedGroup] = useState<string>("");
  const [groupSwitchSignal, setGroupSwitchSignal] = useState(0);
  const channelPreferredFocusArmedRef = useRef<boolean>(true);
  const [channelPreferredFocusArmed, setChannelPreferredFocusArmed] = useState<boolean>(true);

  const [currentChannelIndex, setCurrentChannelIndex] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingIptv, setIsLoadingIptv] = useState(false);
  const [iptvLoaded, setIptvLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [epgMap, setEpgMap] = useState<Map<string, EpgProgramme[]>>(() => new Map());
  const [epgRefreshTick, setEpgRefreshTick] = useState(0);
  const [isChannelListVisible, setIsChannelListVisible] = useState(false);
  const [overlayInfo, setOverlayInfo] = useState<LiveChannelOverlayInfo | null>(null);

  // Mobile fullscreen & left drawer state (never used by TV/tablet branches)
  const [isManualFullscreen, setIsManualFullscreen] = useState(false);
  const [areMobileControlsVisible, setAreMobileControlsVisible] = useState(true);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState(false);

  const [navHandles, setNavHandles] = useState<TvTopNavHandles>({});
  const [closeBtnHandle, closeBtnRef] = useSingleNodeHandle({ enabled: isTV });
  const { handles: groupHandles, refFor: groupRefFor } = useNodeHandles<string>();
  const {
    handles: channelHandles,
    refFor: channelRefFor,
    reset: resetChannelHandles,
  } = useNodeHandles<string>();

  const titleTimer = useRef<NodeJS.Timeout | null>(null);
  const channelListRef = useRef<FlatList<Channel>>(null);
  const mobileControlsTimer = useRef<NodeJS.Timeout | null>(null);
  const mobileDrawerListRef = useRef<FlatList<Channel>>(null);
  const epgMapRef = useRef<Map<string, EpgProgramme[]>>(new Map());
  const epgFetchedAtRef = useRef(0);
  const epgInFlightRef = useRef(false);
  const epgFailureCountRef = useRef(0);
  const epgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const epgSessionGenRef = useRef(0);

  const clearEpgTimer = useCallback(() => {
    if (epgTimerRef.current !== null) {
      clearTimeout(epgTimerRef.current);
      epgTimerRef.current = null;
    }
  }, []);

  const armChannelPreferredFocus = useCallback(() => {
    channelPreferredFocusArmedRef.current = true;
    setChannelPreferredFocusArmed(true);
  }, []);

  const disarmChannelPreferredFocus = useCallback(() => {
    if (channelPreferredFocusArmedRef.current) {
      channelPreferredFocusArmedRef.current = false;
      setChannelPreferredFocusArmed(false);
    }
  }, []);

  const isAutoFullscreen = isMobile && !isPortrait;
  const isMobileFullscreen = isMobile && (isAutoFullscreen || isManualFullscreen);

  const channelIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    channels.forEach((ch, idx) => {
      map.set(`${ch.id}#${idx}`, idx);
      if (!map.has(ch.id)) map.set(ch.id, idx);
    });
    return map;
  }, [channels]);

  const selectedChannelUrl =
    channels.length > 0 ? getPlayableUrl(channels[currentChannelIndex]?.url || null) : null;

  const showOverlayForIndex = useCallback(
    (index: number, list: Channel[] = channels) => {
      if (list.length === 0) return;
      const safeIndex = ((index % list.length) + list.length) % list.length;
      const current = list[safeIndex];
      const prev = list.length > 1 ? list[(safeIndex - 1 + list.length) % list.length] : undefined;
      const next = list.length > 1 ? list[(safeIndex + 1) % list.length] : undefined;
      const nowNext = getNowNext(epgMapRef.current.get(current.id), Date.now());

      setOverlayInfo({
        index: safeIndex + 1,
        total: list.length,
        name: current.name || "未命名頻道",
        group: current.group || "未分類",
        prevName: prev?.name,
        nextName: next?.name,
        ...(nowNext.now?.title ? { epgNow: nowNext.now.title } : {}),
        ...(nowNext.next?.title ? { epgNext: nowNext.next.title } : {}),
      });

      if (titleTimer.current) clearTimeout(titleTimer.current);
      titleTimer.current = setTimeout(() => setOverlayInfo(null), OVERLAY_DURATION_MS);
    },
    [channels]
  );

  useEffect(() => {
    return () => {
      epgSessionGenRef.current += 1;
      clearEpgTimer();
      if (titleTimer.current) clearTimeout(titleTimer.current);
    };
  }, [clearEpgTimer]);

  useEffect(() => {
    let cancelled = false;
    epgSessionGenRef.current += 1;
    clearEpgTimer();
    epgFetchedAtRef.current = 0;
    epgInFlightRef.current = false;
    epgFailureCountRef.current = 0;
    setIptvLoaded(false);

    const loadChannels = async () => {
      let userChannels: Channel[] = [];
      let userFailed = false;

      if (m3uUrl) {
        setIsLoading(true);
        setLoadFailed(false);
        const parsedChannels = await fetchAndParseM3u(m3uUrl);
        if (cancelled) return;
        userChannels = Array.isArray(parsedChannels) ? ensureUniqueChannelIds(parsedChannels) : [];
        if (userChannels.length > 0) {
          const { groups, groupNames } = buildGroupedChannels(userChannels);
          setChannels(userChannels);
          setGroupedChannels(groups);
          setChannelGroups(groupNames);
          setSelectedGroup(groupNames[0] || "");
          setCurrentChannelIndex(0);
          showOverlayForIndex(0, userChannels);
          setIsLoading(false);
        } else {
          userFailed = true;
          setLoadFailed(true);
          setIsLoading(false);
        }
      } else {
        setChannels([]);
        setGroupedChannels(new Map());
        setChannelGroups([]);
        setSelectedGroup("");
        setLoadFailed(false);
      }

      // Async append public iptv-org groups after user groups without changing existing order or default playback
      setIsLoadingIptv(true);
      try {
        const iptvChannels = await fetchIptvOrgChannels();
        if (cancelled) return;
        if (iptvChannels.length > 0) {
          if (userChannels.length > 0) {
            const merged = ensureUniqueChannelIds([...userChannels, ...iptvChannels]);
            const { groups, groupNames } = buildGroupedChannels(merged);
            setChannels(merged);
            setGroupedChannels(groups);
            setChannelGroups(groupNames);
          } else {
            const uniqueIptv = ensureUniqueChannelIds(iptvChannels);
            const { groups, groupNames } = buildGroupedChannels(uniqueIptv);
            setChannels(uniqueIptv);
            setGroupedChannels(groups);
            setChannelGroups(groupNames);
            setSelectedGroup(groupNames[0] || "");
            setCurrentChannelIndex(0);
            setLoadFailed(false);
            showOverlayForIndex(0, uniqueIptv);
          }
        } else if (userFailed) {
          setChannels([]);
          setGroupedChannels(new Map());
          setChannelGroups([]);
          setSelectedGroup("");
        }
      } catch {
        // Silent failure: public streams never impact user playlist
      } finally {
        if (!cancelled) {
          setIsLoadingIptv(false);
          setIptvLoaded(true);
        }
      }
    };
    loadChannels();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m3uUrl]);

  const currentChannel = channels[currentChannelIndex];
  const hasPublicChannels = useMemo(
    () => channels.some((c) => c.origin === "iptv-org"),
    [channels]
  );
  const isInitialListLoading = isLoading || (channels.length === 0 && isLoadingIptv);
  const groupChannels = useMemo(
    () => (selectedGroup ? groupedChannels.get(selectedGroup) || [] : []),
    [groupedChannels, selectedGroup]
  );

  // Lazy-load EPG when channel list is visible (TV modal, mobile drawer, mobile portrait) or iptv-org channel plays;
  // refreshes automatically after TTL expiry and retries failed fetches with exponential backoff timer.
  const shouldTriggerEpg =
    channels.length > 0 &&
    (isChannelListVisible ||
      isMobileDrawerOpen ||
      (isMobile && !isMobileFullscreen) ||
      currentChannel?.origin === "iptv-org");

  useEffect(() => {
    if (!shouldTriggerEpg || epgInFlightRef.current) return;
    if (!iptvLoaded && currentChannel?.origin !== "iptv-org") return;

    const now = Date.now();
    if (epgFetchedAtRef.current > 0 && !isEpgExpired(epgFetchedAtRef.current, now, EPG_CACHE_TTL_MS)) {
      // Still fresh: ensure TTL expiry refresh timer is armed
      if (epgTimerRef.current === null) {
        const remainingMs = Math.max(1000, EPG_CACHE_TTL_MS - (now - epgFetchedAtRef.current));
        const sessionGen = epgSessionGenRef.current;
        epgTimerRef.current = setTimeout(() => {
          epgTimerRef.current = null;
          if (epgSessionGenRef.current === sessionGen) {
            setEpgRefreshTick((t) => t + 1);
          }
        }, remainingMs);
      }
      return;
    }

    if (epgFailureCountRef.current >= EPG_MAX_CONSECUTIVE_RETRIES) {
      return;
    }

    const sessionGen = epgSessionGenRef.current;
    const isTtlRefresh = epgFetchedAtRef.current > 0;
    clearEpgTimer();
    epgInFlightRef.current = true;

    const scheduleFailureBackoff = () => {
      epgFailureCountRef.current += 1;
      if (epgFailureCountRef.current < EPG_MAX_CONSECUTIVE_RETRIES) {
        const delayMs = computeEpgRetryDelayMs(epgFailureCountRef.current);
        clearEpgTimer();
        epgTimerRef.current = setTimeout(() => {
          epgTimerRef.current = null;
          if (epgSessionGenRef.current === sessionGen) {
            setEpgRefreshTick((t) => t + 1);
          }
        }, delayMs);
      }
    };

    fetchEpgForChannels(channels, { forceRefresh: isTtlRefresh })
      .then((map) => {
        if (epgSessionGenRef.current !== sessionGen) return;
        if (map.size > 0) {
          epgFetchedAtRef.current = Date.now();
          epgFailureCountRef.current = 0;
          epgMapRef.current = map;
          setEpgMap(map);
          clearEpgTimer();
          epgTimerRef.current = setTimeout(() => {
            epgTimerRef.current = null;
            if (epgSessionGenRef.current === sessionGen) {
              setEpgRefreshTick((t) => t + 1);
            }
          }, EPG_CACHE_TTL_MS);
        } else {
          scheduleFailureBackoff();
        }
      })
      .catch(() => {
        if (epgSessionGenRef.current === sessionGen) {
          scheduleFailureBackoff();
        }
      })
      .finally(() => {
        if (epgSessionGenRef.current === sessionGen) {
          epgInFlightRef.current = false;
        }
      });
  }, [
    shouldTriggerEpg,
    iptvLoaded,
    channels,
    currentChannel?.origin,
    epgRefreshTick,
    clearEpgTimer,
  ]);

  const openChannelList = useCallback(() => {
    const activeGroup = currentChannel?.group || "未分類";
    if (channelGroups.includes(activeGroup)) {
      setSelectedGroup(activeGroup);
    }
    if (epgFailureCountRef.current >= EPG_MAX_CONSECUTIVE_RETRIES) {
      epgFailureCountRef.current = 0;
      setEpgRefreshTick((t) => t + 1);
    }
    resetChannelHandles();
    armChannelPreferredFocus();
    setIsChannelListVisible(true);
    setGroupSwitchSignal((s) => s + 1);
  }, [currentChannel, channelGroups, resetChannelHandles, armChannelPreferredFocus]);

  const handleMobileBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace("/");
    }
  }, [router]);

  const openMobileDrawer = useCallback(() => {
    const activeGroup = currentChannel?.group || "未分類";
    if (channelGroups.includes(activeGroup)) {
      setSelectedGroup(activeGroup);
    }
    setAreMobileControlsVisible(true);
    setIsMobileDrawerOpen(true);
  }, [currentChannel, channelGroups]);

  // Clear manual fullscreen when entering landscape so rotating back to portrait always exits fullscreen cleanly
  useEffect(() => {
    if (!isMobile) return;
    if (!isPortrait && isManualFullscreen) {
      setIsManualFullscreen(false);
    }
  }, [isMobile, isPortrait, isManualFullscreen]);

  // Show controls whenever entering mobile fullscreen; close drawer when leaving fullscreen
  useEffect(() => {
    if (!isMobile) return;
    if (isMobileFullscreen) {
      setAreMobileControlsVisible(true);
    } else {
      setIsMobileDrawerOpen(false);
    }
  }, [isMobile, isMobileFullscreen]);

  // Auto-hide mobile fullscreen controls after 3s unless the channel drawer is open
  useEffect(() => {
    if (mobileControlsTimer.current) {
      clearTimeout(mobileControlsTimer.current);
      mobileControlsTimer.current = null;
    }
    if (!isMobile || !isMobileFullscreen || !areMobileControlsVisible || isMobileDrawerOpen) {
      return;
    }
    mobileControlsTimer.current = setTimeout(() => {
      setAreMobileControlsVisible(false);
      mobileControlsTimer.current = null;
    }, MOBILE_CONTROLS_HIDE_MS);

    return () => {
      if (mobileControlsTimer.current) {
        clearTimeout(mobileControlsTimer.current);
        mobileControlsTimer.current = null;
      }
    };
  }, [isMobile, isMobileFullscreen, areMobileControlsVisible, isMobileDrawerOpen]);

  // Scroll mobile drawer list near the currently playing channel when opened
  useEffect(() => {
    if (!isMobile || !isMobileDrawerOpen || groupChannels.length === 0) return;
    const exactIdx = groupChannels.findIndex(
      (c) => c.id === currentChannel?.id && c.url === currentChannel?.url
    );
    const targetIdx =
      exactIdx >= 0 ? exactIdx : groupChannels.findIndex((c) => c.id === currentChannel?.id);
    if (targetIdx <= 0) return;

    const timer = setTimeout(() => {
      mobileDrawerListRef.current?.scrollToIndex({
        index: targetIdx,
        animated: false,
        viewPosition: 0.35,
      });
    }, 100);
    return () => clearTimeout(timer);
  }, [isMobile, isMobileDrawerOpen, selectedGroup, groupChannels, currentChannel?.id, currentChannel?.url]);

  // Scroll the playing channel into view when the vertical drawer opens or switches group
  useEffect(() => {
    if (!isChannelListVisible || !isTV || groupChannels.length === 0) return;
    const playingIdx = groupChannels.findIndex((c) => c.id === currentChannel?.id);
    const targetIdx = playingIdx >= 0 ? playingIdx : 0;

    const timer = setTimeout(() => {
      if (targetIdx > 0) {
        channelListRef.current?.scrollToIndex({
          index: targetIdx,
          animated: false,
          viewPosition: 0.4,
        });
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [isChannelListVisible, selectedGroup, groupSwitchSignal, isTV, groupChannels, currentChannel?.id]);

  // OK confirms channel switch and closes menu back to full-screen video
  const handleSelectChannel = useCallback(
    (channel: Channel, preferredGlobalIndex?: number) => {
      const globalIndex =
        preferredGlobalIndex !== undefined &&
        preferredGlobalIndex >= 0 &&
        preferredGlobalIndex < channels.length &&
        channels[preferredGlobalIndex]?.id === channel.id
          ? preferredGlobalIndex
          : channels.findIndex((c) => c.id === channel.id);
      if (globalIndex !== -1) {
        setCurrentChannelIndex(globalIndex);
        showOverlayForIndex(globalIndex);
        setIsChannelListVisible(false);
      }
    },
    [channels, showOverlayForIndex]
  );

  const handleSelectGroup = useCallback(
    (group: string) => {
      if (group === selectedGroup) return;
      resetChannelHandles();
      armChannelPreferredFocus();
      setSelectedGroup(group);
      setGroupSwitchSignal((s) => s + 1);
    },
    [selectedGroup, resetChannelHandles, armChannelPreferredFocus]
  );

  const handleTvChannelFocusIndex = useCallback(
    (index: number) => {
      disarmChannelPreferredFocus();
      channelListRef.current?.scrollToIndex({
        index,
        animated: true,
        viewPosition: 0.4,
      });
    },
    [disarmChannelPreferredFocus]
  );

  const changeChannel = useCallback(
    (direction: "next" | "prev") => {
      if (channels.length === 0) return;
      const newIndex =
        direction === "next"
          ? (currentChannelIndex + 1) % channels.length
          : (currentChannelIndex - 1 + channels.length) % channels.length;
      setCurrentChannelIndex(newIndex);
      showOverlayForIndex(newIndex);
    },
    [channels, currentChannelIndex, showOverlayForIndex]
  );

  const handleTVEvent = useCallback(
    (event: HWEvent) => {
      if (!isTV || isChannelListVisible) return;
      if (event.eventType === "up" || event.eventType === "left") {
        changeChannel("prev");
      } else if (event.eventType === "down" || event.eventType === "right") {
        changeChannel("next");
      } else if (event.eventType === "select") {
        if (channels.length > 0) {
          openChannelList();
        }
      }
    },
    [changeChannel, isChannelListVisible, isTV, channels.length, openChannelList]
  );

  useTVEventHandler(isTV ? handleTVEvent : () => {});

  const renderEmptyState = () => {
    if (!m3uUrl && channels.length === 0) {
      return {
        message: "尚未設定直播來源",
        hint: "目前也無法取得公開頻道清單，請前往「設定」頁填入 m3uUrl 或稍後重試。",
        action: isTV ? (
          <>
            <StyledButton
              text="前往設定"
              variant="primary"
              hasTVPreferredFocus
              onPress={() => router.push("/settings")}
            />
            <StyledButton text="返回首頁" onPress={() => router.replace("/")} />
          </>
        ) : undefined,
      };
    }
    if (loadFailed || channels.length === 0) {
      return {
        message: "找不到可用頻道",
        hint: "無法自目前的 m3uUrl 解析頻道，請檢查網路連線或直播來源設定。",
        action: isTV ? (
          <>
            <StyledButton
              text="前往設定"
              variant="primary"
              hasTVPreferredFocus
              onPress={() => router.push("/settings")}
            />
            <StyledButton text="返回首頁" onPress={() => router.replace("/")} />
          </>
        ) : undefined,
      };
    }
    return {
      message: "按 OK 鍵開啟頻道列表",
      hint: "↑↓ 切台 · OK 頻道列表 · 返回 離開",
      action: undefined,
    };
  };

  const emptyState = renderEmptyState();

  // ==================== TV Layout ====================
  if (isTV) {
    const playingRowIndex = groupChannels.findIndex((c) => c.id === currentChannel?.id);
    const preferredRowIndex = playingRowIndex >= 0 ? playingRowIndex : 0;
    const navLiveHandle = navHandles.live ?? navHandles.active;
    const selectedGroupHandle = groupHandles[selectedGroup];
    const preferredChannelKey = groupChannels[preferredRowIndex]
      ? `${groupChannels[preferredRowIndex].id}-${preferredRowIndex}`
      : undefined;
    const preferredChannelHandle = preferredChannelKey ? channelHandles[preferredChannelKey] : undefined;
    const firstChannelKey = groupChannels[0] ? `${groupChannels[0].id}-0` : undefined;
    const navDownTarget =
      preferredChannelHandle ?? (firstChannelKey ? channelHandles[firstChannelKey] : undefined) ?? selectedGroupHandle;

    const drawerWidth = Math.min(
      tvLayout.margins.contentWidth,
      Math.max(500, Math.round(tvLayout.margins.contentWidth * 0.56))
    );
    const groupColWidth = Math.round(drawerWidth * 0.28);

    return (
      <ThemedView style={tvPanelStyles.root}>
        <LivePlayer
          streamUrl={selectedChannelUrl}
          overlayInfo={isChannelListVisible ? null : overlayInfo}
          isLoadingList={isInitialListLoading}
          emptyMessage={emptyState.message}
          emptyHint={emptyState.hint}
          emptyAction={emptyState.action}
          onPlaybackStatusUpdate={() => {}}
        />

        {isChannelListVisible && (
          <Modal
            animationType="fade"
            transparent={true}
            visible={true}
            onRequestClose={() => setIsChannelListVisible(false)}
          >
            {/* Semi-transparent scrim so live video stays visible on the right */}
            <View style={tvPanelStyles.backdrop}>
              <TvSafeArea transparent style={tvPanelStyles.safeArea}>
                {/* Full-width top nav bar with close button */}
                <View style={tvPanelStyles.topNavBar}>
                  <TvTopNav
                    activeRoute="live"
                    preferActiveFocus={!isInitialListLoading && channels.length === 0}
                    downTargetHandle={navDownTarget}
                    rightSlotHandle={closeBtnHandle}
                    onHandlesChange={setNavHandles}
                    rightLabel={
                      channels.length > 0
                        ? `共 ${channels.length} 台 · ${selectedGroup || "全部"}`
                        : "直播頻道"
                    }
                    onBeforeNavigate={() => setIsChannelListVisible(false)}
                    rightSlot={
                      <StyledButton
                        ref={closeBtnRef}
                        onPress={() => setIsChannelListVisible(false)}
                        variant="ghost"
                        nextFocusLeft={navHandles.settings}
                        nextFocusRight={closeBtnHandle}
                        nextFocusUp={closeBtnHandle}
                        nextFocusDown={navDownTarget}
                        style={tvPanelStyles.closeButton}
                      >
                        <X size={18} color={Colors.dark.text} />
                        <Text
                          style={[
                            tvPanelStyles.closeButtonText,
                            {
                              fontSize: tvLayout.typography.tag,
                              lineHeight: tvLayout.typography.tagLineHeight,
                            },
                          ]}
                        >
                          關閉
                        </Text>
                      </StyledButton>
                    }
                  />
                </View>

                {/* Left semi-transparent vertical drawer (right side leaves video visible) */}
                <View style={[tvPanelStyles.drawer, { width: drawerWidth }]}>
                  {isInitialListLoading ? (
                    <View style={tvPanelStyles.center}>
                      <ActivityIndicator size="large" color={Colors.dark.primary} />
                      <Text style={[tvPanelStyles.stateText, { fontSize: tvLayout.typography.body }]}>
                        正在載入頻道清單...
                      </Text>
                    </View>
                  ) : channels.length === 0 ? (
                    <View style={tvPanelStyles.center}>
                      <Text
                        style={[
                          tvPanelStyles.stateText,
                          { fontSize: tvLayout.typography.sectionTitle },
                        ]}
                      >
                        {emptyState.message}
                      </Text>
                      <Text
                        style={[tvPanelStyles.stateHint, { fontSize: tvLayout.typography.body }]}
                      >
                        {emptyState.hint}
                      </Text>
                    </View>
                  ) : (
                    <View style={tvPanelStyles.splitBody}>
                      {/* 左欄：分組垂直列表 */}
                      <View style={[tvPanelStyles.groupColumn, { width: groupColWidth }]}>
                        <Text
                          style={[
                            tvPanelStyles.columnHeading,
                            {
                              fontSize: tvLayout.typography.tag,
                              lineHeight: tvLayout.typography.tagLineHeight,
                            },
                          ]}
                        >
                          分組（{channelGroups.length}）
                        </Text>
                        <FlatList
                          data={channelGroups}
                          keyExtractor={(item, index) => `group-${item}-${index}`}
                          showsVerticalScrollIndicator={false}
                          contentContainerStyle={tvPanelStyles.groupListContent}
                          renderItem={({ item, index }) => {
                            const selfHandle = groupHandles[item];
                            const prevHandle =
                              index > 0 ? groupHandles[channelGroups[index - 1]] : navLiveHandle;
                            const nextHandle =
                              index < channelGroups.length - 1
                                ? groupHandles[channelGroups[index + 1]]
                                : selfHandle;
                            const rightTarget =
                              preferredChannelHandle ??
                              (firstChannelKey ? channelHandles[firstChannelKey] : undefined);

                            return (
                              <LiveGroupRow
                                name={item}
                                count={groupedChannels.get(item)?.length || 0}
                                isSelected={selectedGroup === item}
                                fontSize={tvLayout.typography.category}
                                lineHeight={tvLayout.typography.categoryLineHeight}
                                metaFontSize={tvLayout.typography.cardMeta}
                                metaLineHeight={tvLayout.typography.cardMetaLineHeight}
                                nextFocusUp={prevHandle}
                                nextFocusDown={nextHandle}
                                nextFocusLeft={selfHandle}
                                nextFocusRight={rightTarget}
                                registerNode={groupRefFor(item)}
                                onFocusGroup={disarmChannelPreferredFocus}
                                onSelect={handleSelectGroup}
                              />
                            );
                          }}
                        />
                        {hasPublicChannels ? (
                          <Text
                            style={[
                              tvPanelStyles.sourceNotice,
                              { fontSize: Math.max(9, tvLayout.typography.hint - 2) },
                            ]}
                            numberOfLines={2}
                          >
                            {IPTV_ORG_SOURCE_NOTICE}
                          </Text>
                        ) : null}
                      </View>

                      {/* 右欄：單欄垂直條列式頻道選單 */}
                      <View style={tvPanelStyles.channelColumn}>
                        <Text
                          style={[
                            tvPanelStyles.columnHeading,
                            {
                              fontSize: tvLayout.typography.tag,
                              lineHeight: tvLayout.typography.tagLineHeight,
                            },
                          ]}
                        >
                          {selectedGroup}（{groupChannels.length} 台）
                        </Text>
                        <FlatList
                          ref={channelListRef}
                          key={`live-list-${selectedGroup}-${groupSwitchSignal}`}
                          data={groupChannels}
                          keyExtractor={(item, index) => `${item.id}-${item.group}-${index}`}
                          showsVerticalScrollIndicator={true}
                          contentContainerStyle={tvPanelStyles.channelListContent}
                          ItemSeparatorComponent={TvChannelRowSeparator}
                          getItemLayout={getTvChannelItemLayout}
                          initialScrollIndex={
                            groupChannels.length > 0 && preferredRowIndex < groupChannels.length
                              ? preferredRowIndex
                              : undefined
                          }
                          onScrollToIndexFailed={({ index }) => {
                            channelListRef.current?.scrollToOffset({
                              offset: Math.max(
                                0,
                                TV_CHANNEL_LIST_PAD_V +
                                  index *
                                    (TV_CHANNEL_ROW_HEIGHT + TV_CHANNEL_ROW_SEPARATOR_HEIGHT)
                              ),
                              animated: false,
                            });
                          }}
                          renderItem={({ item, index }) => {
                            const rowKey = `${item.id}-${index}`;
                            const isPlaying = currentChannel?.id === item.id;
                            const globalIdx = channelIndexMap.get(item.id) ?? index;
                            const shouldFocus =
                              channelPreferredFocusArmed && index === preferredRowIndex;
                            const epgNowTitle = getNowNext(epgMap.get(item.id)).now?.title;
                            const prevRowKey =
                              index > 0 ? `${groupChannels[index - 1].id}-${index - 1}` : undefined;
                            const nextRowKey =
                              index < groupChannels.length - 1
                                ? `${groupChannels[index + 1].id}-${index + 1}`
                                : undefined;

                            return (
                              <LiveChannelRow
                                channel={item}
                                rowIndex={index}
                                globalNumber={globalIdx + 1}
                                isPlaying={isPlaying}
                                epgNowTitle={epgNowTitle}
                                hasTVPreferredFocus={shouldFocus}
                                titleFontSize={tvLayout.typography.cardTitle}
                                titleLineHeight={tvLayout.typography.cardTitleLineHeight}
                                metaFontSize={tvLayout.typography.cardMeta}
                                metaLineHeight={tvLayout.typography.cardMetaLineHeight}
                                nextFocusUp={prevRowKey ? channelHandles[prevRowKey] : navLiveHandle}
                                nextFocusDown={
                                  nextRowKey ? channelHandles[nextRowKey] : channelHandles[rowKey]
                                }
                                nextFocusLeft={selectedGroupHandle}
                                nextFocusRight={channelHandles[rowKey]}
                                registerNode={channelRefFor(rowKey)}
                                onFocusIndex={handleTvChannelFocusIndex}
                                onSelect={handleSelectChannel}
                              />
                            );
                          }}
                        />
                      </View>
                    </View>
                  )}

                  <View style={tvPanelStyles.panelFooter}>
                    <Text
                      style={[
                        tvPanelStyles.footerHint,
                        {
                          fontSize: tvLayout.typography.hint,
                          lineHeight: tvLayout.typography.hintLineHeight,
                        },
                      ]}
                    >
                      ↑↓ 移動選台 · ←→ 切換分組 · OK 確認換台 · 返回 關閉選單
                    </Text>
                  </View>
                </View>
              </TvSafeArea>
            </View>
          </Modal>
        )}
      </ThemedView>
    );
  }

  // ==================== iOS Mobile Layout ====================
  if (deviceType === "mobile") {
    const mobileDrawerWidth = Math.min(340, Math.round(screenWidth * 0.8));

    return (
      <ResponsiveNavigation hideTabBar={isMobileFullscreen}>
        <StatusBar
          hidden={isMobileFullscreen}
          barStyle="light-content"
          backgroundColor={IOSTheme.colors.systemBackground}
        />
        <ResponsiveHeader
          hidden={isMobileFullscreen}
          title="直播"
          subtitle={
            channels.length > 0
              ? `${currentChannel?.name || "未選擇"} · 共 ${channels.length} 台`
              : undefined
          }
        />
        <View
          style={[
            mobileLiveStyles.container,
            isMobileFullscreen && mobileLiveStyles.containerFullscreen,
          ]}
        >
          {/* 播放區：LivePlayer 永遠固定於此樹位置，避免切換全螢幕時 remount 造成串流重載 */}
          <View
            style={[
              mobileLiveStyles.playerCard,
              isMobileFullscreen && mobileLiveStyles.playerCardFullscreen,
            ]}
          >
            <LivePlayer
              streamUrl={selectedChannelUrl}
              channelTitle={isMobileFullscreen ? null : overlayInfo?.name || null}
              isLoadingList={isInitialListLoading}
              emptyMessage={emptyState.message}
              emptyHint={emptyState.hint}
              onPlaybackStatusUpdate={() => {}}
            />

            {!isMobileFullscreen && (
              <TouchableOpacity
                style={mobileLiveStyles.fullscreenEnterBtn}
                onPress={() => {
                  setIsManualFullscreen(true);
                  setAreMobileControlsVisible(true);
                }}
                activeOpacity={0.75}
                accessibilityRole="button"
                accessibilityLabel="全螢幕播放"
              >
                <Maximize size={20} color={IOSTheme.colors.label} strokeWidth={2.2} />
              </TouchableOpacity>
            )}

            {isMobileFullscreen && (
              <Pressable
                style={() => mobileLiveStyles.playerTapOverlay}
                onPress={() => setAreMobileControlsVisible((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel={areMobileControlsVisible ? "隱藏控制列" : "顯示控制列"}
              />
            )}

            {isMobileFullscreen && areMobileControlsVisible && (
              <View
                style={[
                  mobileLiveStyles.fullscreenControlBar,
                  {
                    paddingTop: Math.max(insets.top, 8),
                    paddingLeft: Math.max(insets.left, 12),
                    paddingRight: Math.max(insets.right, 12),
                  },
                ]}
              >
                <TouchableOpacity
                  style={mobileLiveStyles.controlIconBtn}
                  onPress={handleMobileBack}
                  activeOpacity={0.75}
                  accessibilityRole="button"
                  accessibilityLabel="返回"
                >
                  <ChevronLeft size={26} color={IOSTheme.colors.label} strokeWidth={2.2} />
                </TouchableOpacity>

                <Text style={mobileLiveStyles.controlTitle} numberOfLines={1}>
                  {currentChannel?.name || "直播"}
                </Text>

                <View style={mobileLiveStyles.controlRightGroup}>
                  {channels.length > 0 && (
                    <TouchableOpacity
                      style={mobileLiveStyles.controlChannelBtn}
                      onPress={openMobileDrawer}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityLabel="開啟頻道列表"
                    >
                      <List size={18} color={IOSTheme.colors.label} strokeWidth={2.2} />
                      <Text style={mobileLiveStyles.controlChannelBtnText}>頻道</Text>
                    </TouchableOpacity>
                  )}

                  {isPortrait && isManualFullscreen && (
                    <TouchableOpacity
                      style={mobileLiveStyles.controlIconBtn}
                      onPress={() => setIsManualFullscreen(false)}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityLabel="退出全螢幕"
                    >
                      <Minimize size={22} color={IOSTheme.colors.label} strokeWidth={2.2} />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}
          </View>

          {/* 下方區域：全螢幕時以 display:"none" 隱藏，保持兄弟節點穩定不觸發 LivePlayer remount */}
          <View
            style={[
              mobileLiveStyles.lowerSection,
              isMobileFullscreen && mobileLiveStyles.hidden,
            ]}
          >
            {isInitialListLoading ? (
              <View style={mobileLiveStyles.centerState}>
                <ActivityIndicator size="large" color={IOSTheme.colors.accent} />
                <Text style={mobileLiveStyles.stateSubtitle}>正在載入頻道清單...</Text>
              </View>
            ) : channels.length === 0 ? (
              <View style={mobileLiveStyles.emptyCard}>
                <Radio size={36} color={IOSTheme.colors.tertiaryLabel} strokeWidth={1.6} />
                <Text style={mobileLiveStyles.stateTitle}>{emptyState.message}</Text>
                <Text style={mobileLiveStyles.stateSubtitle}>{emptyState.hint}</Text>
                <TouchableOpacity
                  style={mobileLiveStyles.emptyCtaPill}
                  onPress={() => router.push("/settings")}
                  activeOpacity={0.8}
                >
                  <Text style={mobileLiveStyles.emptyCtaText}>前往設定</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <View style={mobileLiveStyles.browserArea}>
                {/* 分類 Pill Chips */}
                {channelGroups.length > 1 && (
                  <View style={mobileLiveStyles.groupsWrapper}>
                    <FlatList
                      data={channelGroups}
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      keyExtractor={(item, index) => `mobile-group-${item}-${index}`}
                      contentContainerStyle={mobileLiveStyles.groupsContent}
                      renderItem={({ item }) => {
                        const isSelected = selectedGroup === item;
                        return (
                          <TouchableOpacity
                            style={[
                              mobileLiveStyles.groupPill,
                              isSelected && mobileLiveStyles.groupPillSelected,
                            ]}
                            onPress={() => handleSelectGroup(item)}
                            activeOpacity={0.75}
                            hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                          >
                            <Text
                              style={[
                                mobileLiveStyles.groupPillText,
                                isSelected && mobileLiveStyles.groupPillTextSelected,
                              ]}
                              numberOfLines={1}
                            >
                              {item} ({groupedChannels.get(item)?.length || 0})
                            </Text>
                          </TouchableOpacity>
                        );
                      }}
                    />
                  </View>
                )}

                <Text style={mobileLiveStyles.sectionHeader}>
                  {selectedGroup || "全部頻道"}（{groupChannels.length} 台）
                </Text>
                {hasPublicChannels ? (
                  <Text style={mobileLiveStyles.sourceNotice}>{IPTV_ORG_SOURCE_NOTICE}</Text>
                ) : null}

                {/* Grouped 頻道列表 */}
                <View style={mobileLiveStyles.channelCard}>
                  <FlatList
                    data={groupChannels}
                    keyExtractor={(item, index) => `mobile-ch-${item.id}-${item.group}-${index}`}
                    showsVerticalScrollIndicator={true}
                    ItemSeparatorComponent={MobileRowSeparator}
                    getItemLayout={getMobileChannelItemLayout}
                    renderItem={({ item, index }) => {
                      const isPlaying = currentChannel?.id === item.id;
                      const globalIdx = channelIndexMap.get(item.id) ?? index;
                      const epgNowTitle = getNowNext(epgMap.get(item.id)).now?.title;
                      return (
                        <TouchableOpacity
                          style={[
                            mobileLiveStyles.channelRow,
                            isPlaying && mobileLiveStyles.channelRowSelected,
                          ]}
                          onPress={() => handleSelectChannel(item, globalIdx)}
                          activeOpacity={0.7}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isPlaying }}
                        >
                          <Text
                            style={[
                              mobileLiveStyles.channelIndex,
                              isPlaying && mobileLiveStyles.channelIndexSelected,
                            ]}
                          >
                            {String(globalIdx + 1).padStart(2, "0")}
                          </Text>
                          <View style={mobileLiveStyles.channelTextWrap}>
                            <Text
                              style={[
                                mobileLiveStyles.channelName,
                                isPlaying && mobileLiveStyles.channelNameSelected,
                              ]}
                              numberOfLines={1}
                            >
                              {item.name || "未命名頻道"}
                            </Text>
                            {epgNowTitle ? (
                              <Text style={mobileLiveStyles.channelEpg} numberOfLines={1}>
                                {epgNowTitle}
                              </Text>
                            ) : null}
                          </View>
                          {isPlaying && (
                            <Check size={20} color={IOSTheme.colors.accent} strokeWidth={2.4} />
                          )}
                        </TouchableOpacity>
                      );
                    }}
                  />
                </View>
              </View>
            )}
          </View>
        </View>

        {/* 左側頻道抽屜（全螢幕 / 橫向選台） */}
        {isMobileDrawerOpen && (
          <Modal
            animationType="fade"
            transparent={true}
            statusBarTranslucent={true}
            supportedOrientations={["portrait", "landscape"]}
            visible={true}
            onRequestClose={() => setIsMobileDrawerOpen(false)}
          >
            <View style={mobileLiveStyles.drawerOverlay}>
              <View
                style={[
                  mobileLiveStyles.drawerPanel,
                  {
                    width: mobileDrawerWidth,
                    paddingTop: Math.max(insets.top, 12),
                    paddingBottom: Math.max(insets.bottom, 12),
                    paddingLeft: Math.max(insets.left, 0),
                  },
                ]}
              >
                <View style={mobileLiveStyles.drawerHeader}>
                  <View style={mobileLiveStyles.drawerHeaderTitleWrap}>
                    <Text style={mobileLiveStyles.drawerTitle} numberOfLines={1}>
                      頻道列表
                    </Text>
                    <Text style={mobileLiveStyles.drawerCount}>共 {channels.length} 台</Text>
                  </View>
                  <TouchableOpacity
                    style={mobileLiveStyles.controlIconBtn}
                    onPress={() => setIsMobileDrawerOpen(false)}
                    activeOpacity={0.75}
                    accessibilityRole="button"
                    accessibilityLabel="關閉頻道列表"
                  >
                    <X size={20} color={IOSTheme.colors.label} strokeWidth={2.2} />
                  </TouchableOpacity>
                </View>

                {channelGroups.length > 1 && (
                  <View style={mobileLiveStyles.drawerGroupsWrapper}>
                    <FlatList
                      data={channelGroups}
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      keyExtractor={(item, index) => `mobile-drawer-group-${item}-${index}`}
                      contentContainerStyle={mobileLiveStyles.drawerGroupsContent}
                      renderItem={({ item }) => {
                        const isSelected = selectedGroup === item;
                        return (
                          <TouchableOpacity
                            style={[
                              mobileLiveStyles.groupPill,
                              isSelected && mobileLiveStyles.groupPillSelected,
                            ]}
                            onPress={() => handleSelectGroup(item)}
                            activeOpacity={0.75}
                            hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
                          >
                            <Text
                              style={[
                                mobileLiveStyles.groupPillText,
                                isSelected && mobileLiveStyles.groupPillTextSelected,
                              ]}
                              numberOfLines={1}
                            >
                              {item} ({groupedChannels.get(item)?.length || 0})
                            </Text>
                          </TouchableOpacity>
                        );
                      }}
                    />
                  </View>
                )}

                <Text style={mobileLiveStyles.drawerSectionHeader} numberOfLines={1}>
                  {selectedGroup || "全部頻道"}（{groupChannels.length} 台）
                </Text>

                <FlatList
                  ref={mobileDrawerListRef}
                  key={`mobile-drawer-${selectedGroup}`}
                  data={groupChannels}
                  style={mobileLiveStyles.drawerList}
                  keyExtractor={(item, index) => `mobile-drawer-ch-${item.id}-${item.group}-${index}`}
                  showsVerticalScrollIndicator={true}
                  ItemSeparatorComponent={MobileRowSeparator}
                  getItemLayout={getMobileDrawerItemLayout}
                  initialScrollIndex={(() => {
                    const idx = groupChannels.findIndex((c) => c.id === currentChannel?.id);
                    return idx > 0 && idx < groupChannels.length ? idx : undefined;
                  })()}
                  onScrollToIndexFailed={({ index }) => {
                    mobileDrawerListRef.current?.scrollToOffset({
                      offset: Math.max(0, index * MOBILE_DRAWER_ROW_HEIGHT),
                      animated: false,
                    });
                  }}
                  renderItem={({ item, index }) => {
                    const isPlaying = currentChannel?.id === item.id;
                    const globalIdx = channelIndexMap.get(item.id) ?? index;
                    const epgNowTitle = getNowNext(epgMap.get(item.id)).now?.title;
                    return (
                      <TouchableOpacity
                        style={[
                          mobileLiveStyles.drawerChannelRow,
                          isPlaying && mobileLiveStyles.channelRowSelected,
                        ]}
                        onPress={() => {
                          handleSelectChannel(item, globalIdx);
                          setIsMobileDrawerOpen(false);
                        }}
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isPlaying }}
                      >
                        <Text
                          style={[
                            mobileLiveStyles.channelIndex,
                            isPlaying && mobileLiveStyles.channelIndexSelected,
                          ]}
                        >
                          {String(globalIdx + 1).padStart(2, "0")}
                        </Text>
                        <View style={mobileLiveStyles.channelTextWrap}>
                          <Text
                            style={[
                              mobileLiveStyles.drawerChannelName,
                              isPlaying && mobileLiveStyles.channelNameSelected,
                            ]}
                            numberOfLines={1}
                          >
                            {item.name || "未命名頻道"}
                          </Text>
                          {epgNowTitle ? (
                            <Text style={mobileLiveStyles.channelEpg} numberOfLines={1}>
                              {epgNowTitle}
                            </Text>
                          ) : null}
                        </View>
                        {isPlaying && (
                          <Check size={18} color={IOSTheme.colors.accent} strokeWidth={2.4} />
                        )}
                      </TouchableOpacity>
                    );
                  }}
                />
              </View>

              <Pressable
                style={() => mobileLiveStyles.drawerBackdrop}
                onPress={() => setIsMobileDrawerOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="關閉頻道抽屜"
              />
            </View>
          </Modal>
        )}
      </ResponsiveNavigation>
    );
  }

  // ==================== Tablet Layout (preserved) ====================
  const dynamicStyles = createMobileStyles(deviceType, spacing);

  const content = (
    <ThemedView style={[commonStyles.container, dynamicStyles.container]}>
      <LivePlayer
        streamUrl={selectedChannelUrl}
        channelTitle={overlayInfo?.name || null}
        isLoadingList={isLoading}
        emptyMessage={emptyState.message}
        emptyHint={emptyState.hint}
        onPlaybackStatusUpdate={() => {}}
      />
      {isChannelListVisible && (
        <Modal
          animationType="slide"
          transparent={true}
          visible={true}
          onRequestClose={() => setIsChannelListVisible(false)}
        >
          <View style={dynamicStyles.modalContainer}>
            <View style={dynamicStyles.modalContent}>
              <Text style={dynamicStyles.modalTitle}>選擇頻道</Text>
              <View style={dynamicStyles.listContainer}>
                <View style={dynamicStyles.groupColumn}>
                  <FlatList
                    data={channelGroups}
                    keyExtractor={(item, index) => `group-${item}-${index}`}
                    renderItem={({ item }) => (
                      <StyledButton
                        text={`${item} (${groupedChannels.get(item)?.length || 0})`}
                        onPress={() => setSelectedGroup(item)}
                        isSelected={selectedGroup === item}
                        style={dynamicStyles.groupButton}
                        textStyle={dynamicStyles.groupButtonText}
                      />
                    )}
                  />
                </View>
                <View style={dynamicStyles.channelColumn}>
                  {isLoading ? (
                    <ActivityIndicator size="large" />
                  ) : (
                    <FlatList
                      data={groupedChannels.get(selectedGroup) || []}
                      keyExtractor={(item, index) => `${item.id}-${item.group}-${index}`}
                      renderItem={({ item }) => (
                        <StyledButton
                          text={item.name || "未命名頻道"}
                          onPress={() => handleSelectChannel(item)}
                          isSelected={channels[currentChannelIndex]?.id === item.id}
                          style={dynamicStyles.channelItem}
                          textStyle={dynamicStyles.channelItemText}
                        />
                      )}
                    />
                  )}
                </View>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </ThemedView>
  );

  return (
    <ResponsiveNavigation>
      <ResponsiveHeader title="直播" showBackButton />
      {content}
    </ResponsiveNavigation>
  );
}

export default function LiveScreen() {
  const router = useRouter();
  return (
    <AppErrorBoundary scope="live" onGoHome={() => router.replace("/")}>
      <LiveScreenInner />
    </AppErrorBoundary>
  );
}

const tvPanelStyles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#000",
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.36)",
  },
  safeArea: {
    flex: 1,
    justifyContent: "flex-start",
    alignItems: "flex-start",
  },
  topNavBar: {
    width: "100%",
    backgroundColor: "rgba(18, 20, 23, 0.88)",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingTop: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: Colors.dark.border,
  },
  drawer: {
    flex: 1,
    backgroundColor: "rgba(18, 20, 23, 0.88)",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.dark.border,
    padding: 14,
  },
  splitBody: {
    flex: 1,
    flexDirection: "row",
    gap: 14,
  },
  columnHeading: {
    color: Colors.dark.textMuted,
    fontWeight: "600",
    marginBottom: 8,
    paddingHorizontal: 6,
  },
  groupColumn: {
    borderRightWidth: 1,
    borderRightColor: Colors.dark.border,
    paddingRight: 10,
  },
  groupListContent: {
    paddingVertical: 4,
    paddingHorizontal: 2,
    gap: 6,
  },
  groupRow: {
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 2.5,
    borderColor: "transparent",
    gap: 6,
  },
  groupRowSelected: {
    backgroundColor: "rgba(0, 187, 94, 0.16)",
    borderColor: "rgba(52, 211, 153, 0.28)",
  },
  groupRowFocused: {
    backgroundColor: "rgba(0, 187, 94, 0.36)",
    borderColor: Colors.dark.focusBorder,
  },
  groupIndicator: {
    position: "absolute",
    left: 4,
    top: 9,
    bottom: 9,
    width: 4,
    borderRadius: 2,
    backgroundColor: Colors.dark.primary,
  },
  groupIndicatorFocused: {
    backgroundColor: "#FFFFFF",
  },
  groupName: {
    color: Colors.dark.textMuted,
    fontWeight: "500",
    flex: 1,
    paddingLeft: 4,
  },
  groupNameSelected: {
    color: Colors.dark.focusBorder,
    fontWeight: "700",
  },
  groupNameFocused: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  groupCountBadge: {
    backgroundColor: Colors.dark.surface,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  groupCountBadgeSelected: {
    backgroundColor: "rgba(0, 187, 94, 0.28)",
  },
  groupCountText: {
    color: Colors.dark.text,
    fontWeight: "600",
  },
  channelColumn: {
    flex: 1,
    minWidth: 0,
  },
  channelListContent: {
    paddingVertical: TV_CHANNEL_LIST_PAD_V,
    paddingHorizontal: 4,
  },
  channelRowSeparator: {
    height: TV_CHANNEL_ROW_SEPARATOR_HEIGHT,
  },
  channelRow: {
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    height: TV_CHANNEL_ROW_HEIGHT,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 2.5,
    borderColor: Colors.dark.border,
    backgroundColor: "rgba(28, 31, 36, 0.72)",
    gap: 12,
  },
  channelRowPlaying: {
    backgroundColor: "rgba(0, 187, 94, 0.16)",
    borderColor: Colors.dark.primary,
  },
  channelRowFocused: {
    backgroundColor: "rgba(0, 187, 94, 0.42)",
    borderColor: Colors.dark.focusBorder,
    elevation: 8,
    shadowColor: Colors.dark.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 12,
  },
  channelPlayingRail: {
    position: "absolute",
    left: 4,
    top: 9,
    bottom: 9,
    width: 4,
    borderRadius: 2,
    backgroundColor: Colors.dark.primary,
  },
  channelPlayingRailFocused: {
    backgroundColor: "#FFFFFF",
  },
  channelNumber: {
    color: Colors.dark.textMuted,
    fontWeight: "700",
    minWidth: 32,
    textAlign: "right",
    fontVariant: ["tabular-nums"],
  },
  channelNumberPlaying: {
    color: Colors.dark.focusBorder,
  },
  channelNumberFocused: {
    color: "#FFFFFF",
  },
  channelName: {
    color: Colors.dark.text,
    fontWeight: "600",
  },
  channelTextWrap: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
  },
  channelEpg: {
    color: Colors.dark.textMuted,
    fontWeight: "400",
    marginTop: 1,
  },
  channelEpgFocused: {
    color: "rgba(255, 255, 255, 0.88)",
  },
  sourceNotice: {
    color: Colors.dark.textMuted,
    paddingHorizontal: 6,
    paddingTop: 6,
  },
  channelNamePlaying: {
    color: Colors.dark.focusBorder,
    fontWeight: "700",
  },
  channelNameFocused: {
    color: "#FFFFFF",
    fontWeight: "800",
  },
  playingBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: Colors.dark.primary,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
    flexShrink: 0,
  },
  playingBadgeFocused: {
    backgroundColor: "#059669",
    borderWidth: 1,
    borderColor: "#FFFFFF",
  },
  playingBadgeText: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
  closeButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  closeButtonText: {
    color: Colors.dark.text,
    fontWeight: "600",
    marginLeft: 6,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: 10,
  },
  stateText: {
    color: Colors.dark.text,
    fontWeight: "700",
    textAlign: "center",
  },
  stateHint: {
    color: Colors.dark.textMuted,
    textAlign: "center",
    maxWidth: 520,
  },
  panelFooter: {
    paddingTop: 10,
    marginTop: 6,
    borderTopWidth: 1,
    borderTopColor: Colors.dark.border,
    alignItems: "center",
  },
  footerHint: {
    color: Colors.dark.textMuted,
    fontWeight: "500",
  },
});

const createMobileStyles = (deviceType: string, spacing: number) => {
  const isMobile = deviceType === "mobile";
  const minTouchTarget = DeviceUtils.getMinTouchTargetSize();

  return StyleSheet.create({
    container: {
      flex: 1,
    },
    modalContainer: {
      flex: 1,
      flexDirection: "row",
      justifyContent: isMobile ? "center" : "flex-end",
      backgroundColor: "transparent",
    },
    modalContent: {
      width: isMobile ? "90%" : 400,
      height: "100%",
      backgroundColor: "rgba(0, 0, 0, 0.88)",
      padding: spacing,
    },
    modalTitle: {
      color: "white",
      marginBottom: spacing / 2,
      textAlign: "center",
      fontSize: isMobile ? 18 : 16,
      fontWeight: "bold",
    },
    listContainer: {
      flex: 1,
      flexDirection: isMobile ? "column" : "row",
    },
    groupColumn: {
      flex: isMobile ? 0 : 1,
      marginRight: isMobile ? 0 : spacing / 2,
      marginBottom: isMobile ? spacing : 0,
      maxHeight: isMobile ? 120 : undefined,
    },
    channelColumn: {
      flex: isMobile ? 1 : 2,
    },
    groupButton: {
      paddingVertical: isMobile ? minTouchTarget / 4 : 8,
      paddingHorizontal: spacing / 2,
      marginVertical: isMobile ? 2 : 4,
      minHeight: isMobile ? minTouchTarget * 0.7 : undefined,
    },
    groupButtonText: {
      fontSize: isMobile ? 14 : 13,
    },
    channelItem: {
      paddingVertical: isMobile ? minTouchTarget / 5 : 6,
      paddingHorizontal: spacing,
      marginVertical: isMobile ? 2 : 3,
      minHeight: isMobile ? minTouchTarget * 0.8 : undefined,
    },
    channelItemText: {
      fontSize: isMobile ? 14 : 12,
    },
  });
};

const mobileLiveStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: IOSTheme.colors.systemBackground,
  },
  containerFullscreen: {
    backgroundColor: "#000000",
  },
  hidden: {
    display: "none",
  },
  lowerSection: {
    flex: 1,
  },
  playerCard: {
    marginHorizontal: IOSTheme.spacing.horizontalPadding,
    marginTop: 12,
    marginBottom: 14,
    aspectRatio: 16 / 9,
    borderRadius: IOSTheme.radii.card,
    overflow: "hidden",
    backgroundColor: IOSTheme.colors.groupedBackground,
  },
  playerCardFullscreen: {
    flex: 1,
    marginHorizontal: 0,
    marginTop: 0,
    marginBottom: 0,
    aspectRatio: undefined,
    borderRadius: 0,
    backgroundColor: "#000000",
  },
  fullscreenEnterBtn: {
    position: "absolute",
    right: 10,
    bottom: 10,
    minWidth: IOSTheme.spacing.minTouchTarget,
    minHeight: IOSTheme.spacing.minTouchTarget,
    borderRadius: 22,
    backgroundColor: IOSTheme.colors.overlayPill,
    borderWidth: IOSTheme.hairlineWidth,
    borderColor: "rgba(255, 255, 255, 0.22)",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 5,
  },
  playerTapOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 4,
  },
  fullscreenControlBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 10,
    backgroundColor: "rgba(0, 0, 0, 0.64)",
    gap: 8,
    zIndex: 6,
  },
  controlIconBtn: {
    minWidth: IOSTheme.spacing.minTouchTarget,
    minHeight: IOSTheme.spacing.minTouchTarget,
    borderRadius: 22,
    justifyContent: "center",
    alignItems: "center",
  },
  controlTitle: {
    flex: 1,
    color: IOSTheme.colors.label,
    fontSize: IOSTheme.typography.headline.fontSize,
    fontWeight: "600",
  },
  controlRightGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  controlChannelBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: IOSTheme.spacing.minTouchTarget,
    paddingHorizontal: 14,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: "rgba(255, 255, 255, 0.16)",
    borderWidth: IOSTheme.hairlineWidth,
    borderColor: "rgba(255, 255, 255, 0.22)",
  },
  controlChannelBtnText: {
    color: IOSTheme.colors.label,
    fontSize: 14,
    fontWeight: "600",
  },
  drawerOverlay: {
    flex: 1,
    flexDirection: "row",
  },
  drawerPanel: {
    height: "100%",
    backgroundColor: "rgba(28, 28, 30, 0.94)",
    borderRightWidth: IOSTheme.hairlineWidth,
    borderRightColor: IOSTheme.colors.separator,
  },
  drawerBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.48)",
  },
  drawerHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 16,
    paddingRight: 8,
    paddingBottom: 8,
  },
  drawerHeaderTitleWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
    minWidth: 0,
  },
  drawerTitle: {
    color: IOSTheme.colors.label,
    fontSize: IOSTheme.typography.headline.fontSize,
    fontWeight: "700",
  },
  drawerCount: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.caption1.fontSize,
    fontWeight: "500",
  },
  drawerGroupsWrapper: {
    marginBottom: 10,
  },
  drawerGroupsContent: {
    paddingHorizontal: 14,
    gap: 8,
    alignItems: "center",
  },
  drawerSectionHeader: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.caption1.fontSize,
    fontWeight: "600",
    letterSpacing: 0.3,
    paddingHorizontal: 16,
    marginBottom: 6,
  },
  drawerList: {
    flex: 1,
  },
  drawerChannelRow: {
    flexDirection: "row",
    alignItems: "center",
    height: MOBILE_DRAWER_ROW_HEIGHT,
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 10,
  },
  drawerChannelName: {
    color: IOSTheme.colors.label,
    fontSize: 15,
    fontWeight: "500",
  },
  channelTextWrap: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
  },
  channelEpg: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: 12,
    marginTop: 1,
  },
  sourceNotice: {
    color: IOSTheme.colors.tertiaryLabel,
    fontSize: 11,
    paddingHorizontal: IOSTheme.spacing.horizontalPadding + 4,
    marginTop: -4,
    marginBottom: 6,
  },
  browserArea: {
    flex: 1,
    paddingBottom: 12,
  },
  groupsWrapper: {
    marginBottom: 12,
  },
  groupsContent: {
    paddingHorizontal: IOSTheme.spacing.horizontalPadding,
    gap: 8,
    alignItems: "center",
  },
  groupPill: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.secondaryBackground,
    justifyContent: "center",
    alignItems: "center",
  },
  groupPillSelected: {
    backgroundColor: IOSTheme.colors.accent,
  },
  groupPillText: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: 13,
    fontWeight: "600",
  },
  groupPillTextSelected: {
    color: IOSTheme.colors.label,
  },
  sectionHeader: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.footnote.fontSize,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.4,
    paddingHorizontal: IOSTheme.spacing.horizontalPadding + 4,
    marginBottom: 8,
  },
  channelCard: {
    flex: 1,
    marginHorizontal: IOSTheme.spacing.horizontalPadding,
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderRadius: IOSTheme.radii.group,
    overflow: "hidden",
  },
  channelRow: {
    flexDirection: "row",
    alignItems: "center",
    height: MOBILE_CHANNEL_ROW_HEIGHT,
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 12,
  },
  channelRowSelected: {
    backgroundColor: IOSTheme.colors.accentMuted,
  },
  channelIndex: {
    minWidth: 28,
    color: IOSTheme.colors.secondaryLabel,
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  channelIndexSelected: {
    color: IOSTheme.colors.accent,
  },
  channelName: {
    color: IOSTheme.colors.label,
    fontSize: 16,
    fontWeight: "500",
  },
  channelNameSelected: {
    color: IOSTheme.colors.accent,
    fontWeight: "600",
  },
  rowSeparator: {
    height: IOSTheme.hairlineWidth,
    backgroundColor: IOSTheme.colors.separator,
    marginLeft: 56,
  },
  centerState: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 24,
  },
  emptyCard: {
    marginHorizontal: IOSTheme.spacing.horizontalPadding,
    backgroundColor: IOSTheme.colors.groupedBackground,
    borderRadius: IOSTheme.radii.group,
    paddingHorizontal: 24,
    paddingVertical: 28,
    alignItems: "center",
    gap: 8,
  },
  stateTitle: {
    color: IOSTheme.colors.label,
    fontSize: IOSTheme.typography.headline.fontSize,
    fontWeight: "600",
    textAlign: "center",
    marginTop: 4,
  },
  stateSubtitle: {
    color: IOSTheme.colors.secondaryLabel,
    fontSize: IOSTheme.typography.footnote.fontSize,
    lineHeight: 18,
    textAlign: "center",
  },
  emptyCtaPill: {
    marginTop: 10,
    height: 44,
    paddingHorizontal: 24,
    borderRadius: IOSTheme.radii.pill,
    backgroundColor: IOSTheme.colors.accent,
    justifyContent: "center",
    alignItems: "center",
  },
  emptyCtaText: {
    color: IOSTheme.colors.label,
    fontSize: 15,
    fontWeight: "600",
  },
});
