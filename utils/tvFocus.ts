import { findNodeHandle, Platform } from "react-native";

/**
 * Safely resolve an Android/tvOS native view node handle from a React ref/instance.
 * Returns undefined when unavailable (unmounted, web, or non-TV test environments).
 */
export function getSafeNodeHandle(node: any): number | undefined {
  if (!Platform.isTV || !node) return undefined;
  try {
    const handle = findNodeHandle(node);
    return typeof handle === "number" && handle > 0 ? handle : undefined;
  } catch {
    return undefined;
  }
}
