import { NativeModules, Platform } from "react-native";

export const IMMERSIVE_MODULE_NAME = "OrionImmersive";

interface ImmersiveNativeModule {
  enterImmersive?: () => void;
  exitImmersive?: () => void;
}

const getImmersiveModule = (): ImmersiveNativeModule | null => {
  if (Platform.OS !== "android") {
    return null;
  }
  const mod = NativeModules?.[IMMERSIVE_MODULE_NAME] as ImmersiveNativeModule | undefined;
  return mod && typeof mod === "object" ? mod : null;
};

/**
 * Check whether the native Android immersive fullscreen module is registered.
 */
export function isImmersiveAvailable(): boolean {
  const mod = getImmersiveModule();
  return Boolean(
    mod &&
      typeof mod.enterImmersive === "function" &&
      typeof mod.exitImmersive === "function"
  );
}

/**
 * Hide Android status and navigation bars with transient swipe reveal.
 * Safe no-op on iOS, web, test environments, or when the native module is absent.
 */
export function enterImmersive(): void {
  const mod = getImmersiveModule();
  if (!mod || typeof mod.enterImmersive !== "function") {
    return;
  }
  try {
    mod.enterImmersive();
  } catch {
    // Never crash playback if native window call fails
  }
}

/**
 * Restore Android system bars with black background and light icons/gesture pill.
 * Safe no-op on iOS, web, test environments, or when the native module is absent.
 */
export function exitImmersive(): void {
  const mod = getImmersiveModule();
  if (!mod || typeof mod.exitImmersive !== "function") {
    return;
  }
  try {
    mod.exitImmersive();
  } catch {
    // Never crash navigation if native window call fails
  }
}
