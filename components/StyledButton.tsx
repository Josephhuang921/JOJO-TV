import React, { forwardRef, useCallback } from "react";
import { Animated, Pressable, StyleSheet, StyleProp, ViewStyle, PressableProps, TextStyle, View, Platform } from "react-native";
import { ThemedText } from "./ThemedText";
import { Colors } from "@/constants/Colors";
import { useButtonAnimation } from "@/hooks/useAnimation";
import { useResponsiveLayout } from "@/hooks/useResponsiveLayout";

interface StyledButtonProps extends PressableProps {
  children?: React.ReactNode;
  text?: string;
  variant?: "default" | "primary" | "ghost";
  isSelected?: boolean;
  style?: StyleProp<ViewStyle>;
  pressableStyle?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

const colors = Colors.dark;

const variantStyles = {
  default: StyleSheet.create({
    button: {
      backgroundColor: colors.surface,
    },
    text: {
      color: colors.text,
    },
    selectedButton: {
      backgroundColor: colors.primary,
    },
    focusedButton: {
      borderColor: colors.focusBorder,
      backgroundColor: colors.surfaceElevated,
      elevation: 6,
      shadowColor: colors.primary,
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0.65,
      shadowRadius: 12,
    },
    selectedText: {
      color: colors.text,
    },
  }),
  primary: StyleSheet.create({
    button: {
      backgroundColor: colors.surfaceElevated,
    },
    text: {
      color: colors.text,
    },
    focusedButton: {
      backgroundColor: colors.primary,
      borderColor: colors.focusBorder,
      elevation: 6,
      shadowColor: colors.primary,
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0.75,
      shadowRadius: 14,
    },
    selectedButton: {
      backgroundColor: colors.primary,
    },
    selectedText: {
      color: colors.text,
    },
  }),
  ghost: StyleSheet.create({
    button: {
      backgroundColor: "transparent",
    },
    text: {
      color: colors.text,
    },
    focusedButton: {
      backgroundColor: "rgba(52, 211, 153, 0.16)",
      borderColor: colors.focusBorder,
      elevation: 4,
      shadowColor: colors.primary,
      shadowOffset: { width: 0, height: 0 },
      shadowOpacity: 0.5,
      shadowRadius: 10,
    },
    selectedButton: {},
    selectedText: {},
  }),
};

const baseStyles = StyleSheet.create({
  button: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 2.5,
    borderColor: "transparent",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  focusedButton: {
    backgroundColor: colors.link,
    borderColor: colors.background,
    elevation: 5,
    shadowColor: colors.link,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 1,
    shadowRadius: 15,
  },
  selectedButton: {
    backgroundColor: colors.tint,
  },
  text: {
    fontSize: 16,
    fontWeight: "500",
    color: colors.text,
  },
  selectedText: {
    color: colors.text,
  },
});

const TRANSPARENT_RIPPLE = { color: "transparent" } as const;
const TV_LINK_RIPPLE = { color: Colors.dark.link } as const;

export const StyledButton = forwardRef<View, StyledButtonProps>(
  (
    {
      children,
      text,
      variant = "default",
      isSelected = false,
      style,
      pressableStyle,
      textStyle,
      onFocus,
      onBlur,
      disabled,
      focusable,
      ...rest
    },
    ref
  ) => {
    const [isFocused, setIsFocused] = React.useState(false);
    const animationStyle = useButtonAnimation(isFocused && !disabled);
    const deviceType = useResponsiveLayout().deviceType;
    const vStyles = variantStyles[variant];

    React.useEffect(() => {
      if (disabled) {
        setIsFocused(false);
      }
    }, [disabled]);

    const handleFocus = useCallback<NonNullable<PressableProps["onFocus"]>>(
      (event) => {
        setIsFocused(true);
        onFocus?.(event);
      },
      [onFocus]
    );

    const handleBlur = useCallback<NonNullable<PressableProps["onBlur"]>>(
      (event) => {
        setIsFocused(false);
        onBlur?.(event);
      },
      [onBlur]
    );

    return (
      <Animated.View style={[animationStyle, style]}>
        <Pressable
          {...rest}
          disabled={disabled}
          focusable={focusable !== false && (Platform.isTV || !disabled)}
          android_ripple={Platform.isTV || deviceType !== "tv" ? TRANSPARENT_RIPPLE : TV_LINK_RIPPLE}
          ref={ref}
          onFocus={handleFocus}
          onBlur={handleBlur}
          style={({ focused }) => [
            baseStyles.button,
            vStyles.button,
            pressableStyle,
            isSelected && (vStyles.selectedButton ?? baseStyles.selectedButton),
            focused && (vStyles.focusedButton ?? baseStyles.focusedButton),
          ]}
        >
          {text ? (
            <ThemedText
              style={[
                baseStyles.text,
                vStyles.text,
                isSelected && (vStyles.selectedText ?? baseStyles.selectedText),
                textStyle,
              ]}
            >
              {text}
            </ThemedText>
          ) : (
            children
          )}
        </Pressable>
      </Animated.View>
    );
  }
);

StyledButton.displayName = "StyledButton";
