import { STATUS_CODE_LABELS, type StatusCode } from "@lance/shared";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";
import { colors, radius, spacing, statusColors } from "@/theme";
import { AppText } from "./AppText";

/** A filter chip ("All 4", "Checkout 0"). Selected chips are black. */
export function Chip({ label, count, selected, onPress, testID }: { label: string; count?: number; selected?: boolean; onPress?: () => void; testID?: string }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!selected }}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: spacing.md,
        height: 38,
        borderRadius: radius.pill,
        backgroundColor: selected ? colors.ink : colors.chip,
      }}
    >
      <AppText variant="smallStrong" color={selected ? "#FFFFFF" : colors.ink}>
        {label}
      </AppText>
      {count !== undefined ? (
        <AppText variant="small" color={selected ? "#FFFFFF" : colors.muted}>
          {count}
        </AppText>
      ) : null}
    </Pressable>
  );
}

/** A small pill with any colours ("Completed", "In progress · 0 min", "FULL"). */
export function Pill({ label, bg = colors.chip, fg = colors.inkSoft, icon, style }: { label: string; bg?: string; fg?: string; icon?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 10, height: 28, borderRadius: radius.pill, backgroundColor: bg, alignSelf: "flex-start" }, style]}>
      {icon}
      <AppText variant="smallStrong" color={fg}>
        {label}
      </AppText>
    </View>
  );
}

/** Room status as code + colour ("VD" on pink). The code makes it readable without colour. */
export function StatusBadge({ code, withLabel }: { code: StatusCode; withLabel?: boolean }) {
  const c = statusColors(code);
  return (
    <View
      accessibilityLabel={STATUS_CODE_LABELS[code]}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, height: 24, borderRadius: radius.sm, backgroundColor: c.bg, alignSelf: "flex-start" }}
    >
      <AppText variant="caption" color={c.fg} style={{ fontWeight: "700" }}>
        {code}
      </AppText>
      {withLabel ? (
        <AppText variant="caption" color={c.fg}>
          {STATUS_CODE_LABELS[code]}
        </AppText>
      ) : null}
    </View>
  );
}
