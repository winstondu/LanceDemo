import { Ionicons } from "@expo/vector-icons";
import { View } from "react-native";
import { colors, spacing } from "@/theme";
import { AppText, Card } from "@/ui";

/** A tappable card with an icon, a title, one line of explanation and a chevron. */
export function OptionRow({ icon, title, body, onPress, testID, right }: { icon: keyof typeof Ionicons.glyphMap; title: string; body?: string; onPress: () => void; testID?: string; right?: React.ReactNode }) {
  return (
    <Card onPress={onPress} testID={testID} accessibilityLabel={title}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.chip, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={icon} size={20} color={colors.ink} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="subheading">{title}</AppText>
          {body ? <AppText variant="small">{body}</AppText> : null}
        </View>
        {right ?? <Ionicons name="chevron-forward" size={18} color={colors.faint} />}
      </View>
    </Card>
  );
}

export function SectionLabel({ children }: { children: string }) {
  return (
    <AppText variant="label" style={{ paddingTop: spacing.lg, paddingBottom: spacing.sm }}>
      {children}
    </AppText>
  );
}
