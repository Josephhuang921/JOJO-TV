import React from "react";
import { View, ViewProps, Platform, TVFocusGuideView } from "react-native";

interface TvFocusGuideProps extends ViewProps {
  autoFocus?: boolean;
  destinations?: (null | number | React.Component<any, any> | React.ComponentClass<any>)[];
  trapFocusUp?: boolean;
  trapFocusDown?: boolean;
  trapFocusLeft?: boolean;
  trapFocusRight?: boolean;
  enabled?: boolean;
  focusable?: boolean;
}

/**
 * TV-safe wrapper around react-native-tvos TVFocusGuideView.
 * Renders a plain View on mobile/tablet/web so non-TV platforms are unaffected.
 */
export const TvFocusGuide: React.FC<TvFocusGuideProps> = ({
  autoFocus,
  destinations,
  trapFocusUp,
  trapFocusDown,
  trapFocusLeft,
  trapFocusRight,
  enabled = true,
  focusable,
  children,
  ...rest
}) => {
  if (!Platform.isTV) {
    return <View {...rest}>{children}</View>;
  }

  // Only pass destinations when at least one non-null ref is present so
  // TVFocusGuideView never clears native destinations with an empty array.
  const validDestinations = destinations
    ? destinations.filter((d): d is Exclude<typeof d, null> => d != null)
    : undefined;
  const resolvedDestinations =
    validDestinations && validDestinations.length > 0 ? validDestinations : undefined;

  return (
    <TVFocusGuideView
      autoFocus={autoFocus}
      destinations={resolvedDestinations}
      trapFocusUp={trapFocusUp}
      trapFocusDown={trapFocusDown}
      trapFocusLeft={trapFocusLeft}
      trapFocusRight={trapFocusRight}
      enabled={enabled}
      focusable={focusable}
      {...rest}
    >
      {children}
    </TVFocusGuideView>
  );
};

export default TvFocusGuide;
