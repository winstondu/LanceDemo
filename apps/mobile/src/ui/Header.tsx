import { Ionicons } from "@expo/vector-icons";
import { Pressable, View } from "react-native";
import { colors, spacing } from "@/theme";
import { AppText } from "./AppText";

/** Round 44 px icon button (back arrow, bell, close, plus). `filled` gives the black "+" style. */
export function IconButton({ icon, onPress, label, filled, testID, size = 44 }: { icon: keyof typeof Ionicons.glyphMap; onPress?: () => void; label: string; filled?: boolean; testID?: string; size?: number }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: filled ? colors.ink : colors.chip, opacity: pressed ? 0.7 : 1 })}
    >
      <Ionicons name={icon} size={Math.round(size * 0.48)} color={filled ? "#FFFFFF" : colors.ink} />
    </Pressable>
  );
}

export interface HeaderProps {
  title: string;
  subtitle?: string;
  /** Shows a back arrow on the left. */
  onBack?: () => void;
  /** Left of the title when there is no back arrow: usually the user's Avatar. */
  left?: React.ReactNode;
  /** Right side: IconButtons. */
  right?: React.ReactNode;
}

/** Screen header: [avatar or back] Title … [actions]. */
export function Header({ title, subtitle, onBack, left, right }: HeaderProps) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.xl, paddingVertical: spacing.md, minHeight: 64 }}>
      {onBack ? <IconButton icon="chevron-back" label="Back" onPress={onBack} testID="header-back" /> : left}
      <View style={{ flex: 1 }}>
        <AppText variant="title" numberOfLines={1} accessibilityRole="header">
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="small" numberOfLines={1}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ? <View style={{ flexDirection: "row", gap: spacing.sm }}>{right}</View> : null}
    </View>
  );
}
