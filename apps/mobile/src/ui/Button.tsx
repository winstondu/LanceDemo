import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { colors, radius, spacing } from "@/theme";
import { AppText } from "./AppText";

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  /** primary: black pill (the one main action). secondary: outlined pill. ghost: text only. danger: red pill. */
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "large" | "medium" | "small";
  disabled?: boolean;
  loading?: boolean;
  icon?: React.ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}

export function Button({ label, onPress, variant = "primary", size = "large", disabled, loading, icon, testID, style, accessibilityLabel }: ButtonProps) {
  const inactive = disabled || loading;
  const fg = variant === "primary" || variant === "danger" ? "#FFFFFF" : colors.ink;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        styles[size],
        styles[variant],
        pressed && !inactive ? styles.pressed : null,
        inactive ? styles.disabled : null,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.content}>
          {icon}
          <AppText variant={size === "small" ? "smallStrong" : "button"} color={fg} numberOfLines={1}>
            {label}
          </AppText>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: "center", justifyContent: "center", borderRadius: radius.pill, paddingHorizontal: spacing.xl },
  content: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  large: { minHeight: 56 },
  medium: { minHeight: 46 },
  small: { minHeight: 36, paddingHorizontal: spacing.lg },
  primary: { backgroundColor: colors.ink },
  danger: { backgroundColor: colors.danger },
  secondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  ghost: { backgroundColor: "transparent" },
  pressed: { opacity: 0.8 },
  disabled: { opacity: 0.4 },
});
