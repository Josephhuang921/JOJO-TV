/**
 * Below are the colors that are used in the app. The colors are defined in the light and dark mode.
 * There are many other ways to style your app. For example, [Nativewind](https://www.nativewind.dev/), [Tamagui](https://tamagui.dev/), [unistyles](https://reactnativeunistyles.vercel.app), etc.
 */

const tintColorLight = "#0a7ea4";
const tintColorDark = "#aaa";

export const Colors = {
  light: {
    text: "#11181C",
    background: "#fff",
    tint: tintColorLight,
    icon: "#687076",
    tabIconDefault: "#687076",
    tabIconSelected: tintColorLight,
    link: "#0a7ea4",
    border: "#E5E5E5",
  },
  dark: {
    text: "#ECEDEE",
    textMuted: "#A6ADB4",
    background: "#121417",
    surface: "#1C1F24",
    surfaceElevated: "#252930",
    tint: tintColorDark,
    icon: "#9BA1A6",
    tabIconDefault: "#9BA1A6",
    tabIconSelected: tintColorDark,
    link: "#0a7ea4",
    border: "#2E333B",
    primary: "#00bb5e",
    focusBorder: "#34D399",
    focusGlow: "rgba(0, 187, 94, 0.35)",
    overlayScrim: "rgba(10, 12, 14, 0.68)",
  },
};
