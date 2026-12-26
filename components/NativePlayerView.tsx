import React from "react";
import {
  Platform,
  StyleProp,
  UIManager,
  View,
  ViewStyle,
  requireNativeComponent,
} from "react-native";

export type NativePlayerResizeMode = "contain" | "cover" | "stretch";

export interface NativePlayerViewProps {
  style?: StyleProp<ViewStyle>;
  resizeMode?: NativePlayerResizeMode;
}

export const NATIVE_PLAYER_VIEW_NAME = "OrionNativePlayerView";

let cachedNativeView: React.ComponentType<NativePlayerViewProps> | null | undefined;

function getNativeViewComponent(): React.ComponentType<NativePlayerViewProps> | null {
  if (cachedNativeView !== undefined) {
    return cachedNativeView;
  }
  if (Platform.OS !== "android") {
    cachedNativeView = null;
    return null;
  }
  try {
    const hasConfig =
      typeof UIManager.getViewManagerConfig === "function"
        ? Boolean(UIManager.getViewManagerConfig(NATIVE_PLAYER_VIEW_NAME))
        : true;
    cachedNativeView = hasConfig
      ? requireNativeComponent<NativePlayerViewProps>(NATIVE_PLAYER_VIEW_NAME)
      : null;
  } catch {
    cachedNativeView = null;
  }
  return cachedNativeView;
}

export const NativePlayerView: React.FC<NativePlayerViewProps> = ({
  style,
  resizeMode = "contain",
}) => {
  const NativeComponent = getNativeViewComponent();
  if (!NativeComponent) {
    return (
      <View
        style={style}
        pointerEvents="none"
        focusable={false}
        accessible={false}
        importantForAccessibility="no-hide-descendants"
      />
    );
  }
  return (
    <View
      style={style}
      pointerEvents="none"
      focusable={false}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      collapsable={false}
    >
      <NativeComponent style={{ width: "100%", height: "100%" }} resizeMode={resizeMode} />
    </View>
  );
};
