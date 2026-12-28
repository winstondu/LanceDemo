import { Text, type TextProps } from "react-native";
import { type as typeScale, type TextVariant } from "@/theme";

export interface AppTextProps extends TextProps {
  variant?: TextVariant;
  color?: string;
  center?: boolean;
}

/** All text goes through this so type sizes and the font stay consistent. */
export function AppText({ variant = "body", color, center, style, ...rest }: AppTextProps) {
  return <Text {...rest} style={[typeScale[variant], color ? { color } : null, center ? { textAlign: "center" } : null, style]} />;
}
