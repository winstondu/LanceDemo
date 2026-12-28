import { ScrollView, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, spacing } from "@/theme";

export interface ScreenProps {
  children: React.ReactNode;
  /** Wrap the content in a ScrollView. */
  scroll?: boolean;
  /** Pinned to the bottom, above the safe area: the screen's main action. */
  footer?: React.ReactNode;
  /** Pinned to the top, below the safe area: a Header. */
  header?: React.ReactNode;
  padded?: boolean;
  background?: string;
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

/** The standard screen scaffold: safe areas, optional pinned header and footer, 20 px side padding. */
export function Screen({ children, scroll, footer, header, padded = true, background = colors.surface, contentStyle, testID }: ScreenProps) {
  const insets = useSafeAreaInsets();
  const padding = padded ? { paddingHorizontal: spacing.xl } : null;
  return (
    <View testID={testID} style={{ flex: 1, backgroundColor: background, paddingTop: insets.top }}>
      {header}
      {scroll ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={[padding, { paddingBottom: spacing.xxl }, contentStyle]} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[{ flex: 1 }, padding, contentStyle]}>{children}</View>
      )}
      {footer ? <View style={{ paddingHorizontal: spacing.xl, paddingTop: spacing.md, paddingBottom: Math.max(insets.bottom, spacing.lg), gap: spacing.md }}>{footer}</View> : null}
    </View>
  );
}
