import { Link, type Href } from "expo-router";
import { View } from "react-native";
import { colors, spacing } from "@/theme";
import { AppText } from "./AppText";
import { Screen } from "./Screen";

/**
 * A stub screen. The foundation ships every route with one of these; the owning stream
 * replaces the feature component.
 */
export function Placeholder({ title, owner, note, links = [] }: { title: string; owner: string; note?: string; links?: Array<{ label: string; href: Href }> }) {
  return (
    <Screen scroll testID="placeholder">
      <View style={{ gap: spacing.md, paddingTop: spacing.xxl }}>
        <AppText variant="title">{title}</AppText>
        <AppText variant="small">Not built yet · {owner}</AppText>
        {note ? <AppText variant="body">{note}</AppText> : null}
        {links.map((link) => (
          <Link key={link.label} href={link.href} style={{ color: colors.info, fontSize: 16, paddingVertical: spacing.sm }}>
            {link.label}
          </Link>
        ))}
      </View>
    </Screen>
  );
}
