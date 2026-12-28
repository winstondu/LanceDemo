import { Pressable, View } from "react-native";
import { colors, radius, shadow, spacing } from "@/theme";
import { AppText } from "@/ui";

/** The Staff / Admin choice at the top of a bound hotel's screens. */
export function StaffOrAdmin({ value, onChange }: { value: "staff" | "admin"; onChange: (value: "staff" | "admin") => void }) {
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: colors.chip, borderRadius: radius.pill, padding: 4, marginHorizontal: spacing.xl, marginBottom: spacing.lg }}>
      {(["staff", "admin"] as const).map((option) => {
        const selected = option === value;
        return (
          <Pressable
            key={option}
            testID={`entry-${option}`}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            aria-selected={selected}
            onPress={() => !selected && onChange(option)}
            style={[{ flex: 1, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" }, selected ? [{ backgroundColor: colors.surface }, { ...shadow, boxShadow: "0 1px 4px rgba(0,0,0,0.12)" }] : null]}
          >
            <AppText variant="smallStrong" color={selected ? colors.ink : colors.muted}>
              {option === "staff" ? "Staff" : "Admin"}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}
