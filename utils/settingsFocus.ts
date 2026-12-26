export type SettingsFocusStopKey =
  | "adfilter"
  | "sourceHealth"
  | "sourceHealthReset"
  | "audioVolume"
  | "playbackEngine"
  | "remote"
  | "api"
  | "livestream"
  | "update"
  | "diagClear"
  | "save";

export interface SettingsFocusOrderOptions {
  isMobile: boolean;
  isAndroid: boolean;
  hasDiagnostics: boolean;
}

export interface SettingsFocusLink {
  nextFocusUp?: number;
  nextFocusDown?: number;
}

export type SettingsFocusLinks = Partial<Record<SettingsFocusStopKey, SettingsFocusLink>>;

export interface SettingsScrollTargetInput {
  contentOffsetY: number;
  sectionY?: number;
  subOffsetY?: number;
  paddingTop?: number;
}

/**
 * Returns the ordered vertical TV focus stops on the Settings screen.
 * Non-focusable blocks (version banner, SourceHealth rows, TrustDiagnosticsSection,
 * diagnostic text entries) are intentionally excluded so D-pad navigation jumps
 * cleanly across them via explicit nextFocusUp / nextFocusDown links.
 */
export function buildSettingsFocusOrder(
  options: SettingsFocusOrderOptions
): SettingsFocusStopKey[] {
  const order: SettingsFocusStopKey[] = [
    "adfilter",
    "sourceHealth",
    "sourceHealthReset",
    "audioVolume",
    "playbackEngine",
  ];

  if (!options.isMobile) {
    order.push("remote");
  }

  order.push("api");

  if (!options.isMobile) {
    order.push("livestream");
  }

  if (options.isAndroid) {
    order.push("update");
  }

  if (options.hasDiagnostics) {
    order.push("diagClear");
  }

  order.push("save");
  return order;
}

function findNearestMountedHandle(
  order: SettingsFocusStopKey[],
  handles: Partial<Record<SettingsFocusStopKey, number>>,
  startIndex: number,
  step: -1 | 1
): number | undefined {
  for (let i = startIndex; i >= 0 && i < order.length; i += step) {
    const h = handles[order[i]];
    if (typeof h === "number" && h > 0) {
      return h;
    }
  }
  return undefined;
}

/**
 * Builds an explicit non-wrapping vertical focus chain covering every rendered
 * stop in `order`:
 * - First stop's `nextFocusUp` returns to `topNavTargetHandle`.
 * - Each interior stop links to the nearest mounted previous/next handle.
 * - Last stop's `nextFocusDown` self-locks to prevent accidental wrap/jump.
 */
export function buildSettingsFocusLinks(
  order: SettingsFocusStopKey[],
  handles: Partial<Record<SettingsFocusStopKey, number>>,
  topNavTargetHandle?: number
): SettingsFocusLinks {
  const links: SettingsFocusLinks = {};

  for (let i = 0; i < order.length; i++) {
    const key = order[i];
    const selfHandle = handles[key];
    const prevHandle =
      i === 0
        ? topNavTargetHandle
        : findNearestMountedHandle(order, handles, i - 1, -1) ?? topNavTargetHandle;
    const nextHandle =
      i === order.length - 1
        ? selfHandle
        : findNearestMountedHandle(order, handles, i + 1, 1) ?? selfHandle;

    links[key] = {
      nextFocusUp: prevHandle,
      nextFocusDown: nextHandle,
    };
  }

  return links;
}

/**
 * Computes a clamped ScrollView target Y for a settings section or sub-control.
 * Returns null when the section offset has not been measured yet.
 */
export function computeSettingsScrollTarget({
  contentOffsetY,
  sectionY,
  subOffsetY = 0,
  paddingTop = 24,
}: SettingsScrollTargetInput): number | null {
  if (typeof sectionY !== "number" || !Number.isFinite(sectionY)) {
    return null;
  }
  const safeContentOffset = Number.isFinite(contentOffsetY) ? contentOffsetY : 0;
  const safeSubOffset = Number.isFinite(subOffsetY) ? subOffsetY : 0;
  const safePadding = Number.isFinite(paddingTop) ? paddingTop : 0;
  return Math.max(0, safeContentOffset + sectionY + safeSubOffset - safePadding);
}
