import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import { colors, radius, spacing } from "@/theme";
import { AppText } from "./AppText";

/** The bordered white card used for work cards and fact tables. Pressable when `onPress` is given. */
export function Card({ children, onPress, style, testID, dimmed, accessibilityLabel }: { children: React.ReactNode; onPress?: () => void; style?: StyleProp<ViewStyle>; testID?: string; dimmed?: boolean; accessibilityLabel?: string }) {
  const base: StyleProp<ViewStyle> = [
    { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: spacing.lg, opacity: dimmed ? 0.5 : 1 },
    style,
  ];
  if (!onPress) {
    return (
      <View testID={testID} style={base}>
        {children}
      </View>
    );
  }
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={({ pressed }) => [base, pressed ? { backgroundColor: colors.canvas } : null]}>
      {children}
    </Pressable>
  );
}

/** One row of a fact table: grey label on the left, value on the right (see the clean detail screen). */
export function FactRow({ label, value, valueColor, last }: { label: string; value: React.ReactNode; valueColor?: string; last?: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 46, paddingHorizontal: spacing.lg, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.line }}>
      <AppText variant="small" style={{ width: 108 }}>
        {label}
      </AppText>
      {typeof value === "string" ? (
        <AppText variant="bodyStrong" color={valueColor} style={{ flex: 1, fontSize: 15 }}>
          {value}
        </AppText>
      ) : (
        <View style={{ flex: 1 }}>{value}</View>
      )}
    </View>
  );
}
