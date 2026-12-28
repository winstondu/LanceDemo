import type { ComponentRef, Ref } from "react";
import { TextInput, View, type TextInputProps } from "react-native";
import { colors, radius, spacing, type } from "@/theme";
import { AppText } from "./AppText";

export interface TextFieldProps extends TextInputProps {
  ref?: Ref<ComponentRef<typeof TextInput>>;
  label?: string;
  error?: string | null;
  hint?: string;
}

/** Labelled input on a soft grey field (see "Set up this phone"). */
export function TextField({ label, error, hint, style, ref, ...rest }: TextFieldProps) {
  return (
    <View style={{ gap: spacing.sm }}>
      {label ? <AppText variant="label">{label}</AppText> : null}
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        placeholderTextColor={colors.faint}
        {...rest}
        style={[
          type.body,
          { backgroundColor: colors.chip, borderRadius: radius.lg, paddingHorizontal: spacing.lg, minHeight: 52, borderWidth: 1, borderColor: error ? colors.danger : "transparent" },
          // remove the browser's focus ring; the border shows focus instead
          { outlineStyle: "none" } as object,
          style,
        ]}
      />
      {error ? (
        <AppText variant="small" color={colors.danger}>
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="small">{hint}</AppText>
      ) : null}
    </View>
  );
}
