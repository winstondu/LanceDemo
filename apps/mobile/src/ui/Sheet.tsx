import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, radius, spacing } from "@/theme";
import { AppText } from "./AppText";
import { Portal, useFrame } from "./Frame";
import { IconButton } from "./Header";

export interface SheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  /** Pinned under the content: the sheet's main action. */
  footer?: React.ReactNode;
  /** Fraction of the phone height the sheet may take. Default 0.85. */
  maxHeight?: number;
  /** Do not wrap children in a ScrollView (the content scrolls itself, e.g. a FlatList). */
  noScroll?: boolean;
  testID?: string;
}

/** Bottom sheet inside the phone surface ("Who takes them", "Find a worker"). Tapping the dimmed area closes it. */
export function Sheet({ visible, onClose, title, children, footer, maxHeight = 0.85, noScroll, testID }: SheetProps) {
  const frame = useFrame();
  const insets = useSafeAreaInsets();
  if (!visible) return null;
  return (
    <Portal>
      <View style={StyleSheet.absoluteFill} testID={testID}>
        <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }]} onPress={onClose} accessibilityLabel="Close" testID="sheet-backdrop" />
        <View style={[styles.panel, { maxHeight: frame.height * maxHeight, paddingBottom: Math.max(insets.bottom, spacing.lg) }]} accessibilityViewIsModal>
          <View style={styles.handle} />
          <View style={styles.head}>
            <AppText variant="heading" style={{ flex: 1 }} accessibilityRole="header">
              {title ?? ""}
            </AppText>
            <IconButton icon="close" label="Close" onPress={onClose} testID="sheet-close" size={40} />
          </View>
          {noScroll ? <View style={{ flexShrink: 1 }}>{children}</View> : <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>}
          {footer ? <View style={{ paddingTop: spacing.md }}>{footer}</View> : null}
        </View>
      </View>
    </Portal>
  );
}

const styles = StyleSheet.create({
  panel: { position: "absolute", left: 0, right: 0, bottom: 0, backgroundColor: colors.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: spacing.xl, paddingTop: spacing.sm },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: spacing.sm },
  head: { flexDirection: "row", alignItems: "center", paddingBottom: spacing.md },
});
