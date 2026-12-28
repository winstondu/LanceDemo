import { ActivityIndicator, View } from "react-native";
import { describeError } from "@/api/client";
import { colors, spacing } from "@/theme";
import { AppText } from "./AppText";
import { Button } from "./Button";

export function Loading({ label }: { label?: string }) {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, padding: spacing.xxl }} accessibilityRole="progressbar">
      <ActivityIndicator color={colors.ink} />
      {label ? <AppText variant="small">{label}</AppText> : null}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.lg, padding: spacing.xxl }}>
      <AppText variant="body" center testID="error-message">
        {describeError(error)}
      </AppText>
      {onRetry ? <Button label="Try again" variant="secondary" size="medium" onPress={onRetry} /> : null}
    </View>
  );
}

export function EmptyState({ title, body }: { title: string; body?: string }) {
  return (
    <View style={{ alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.xxl }}>
      <AppText variant="subheading" center>
        {title}
      </AppText>
      {body ? (
        <AppText variant="small" center>
          {body}
        </AppText>
      ) : null}
    </View>
  );
}

/** Inline red message under a form. */
export function InlineError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <AppText variant="small" color={colors.danger} testID="inline-error" accessibilityLiveRegion="polite">
      {message}
    </AppText>
  );
}
