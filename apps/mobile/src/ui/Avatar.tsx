import type { AvatarColor } from "@lance/shared";
import { View } from "react-native";
import { personColors } from "@/theme";
import { AppText } from "./AppText";

/** A person's initials on their one colour. */
export function Avatar({ initials, color, size = 44 }: { initials: string; color: AvatarColor; size?: number }) {
  const { bg, fg } = personColors(color);
  return (
    <View
      accessibilityElementsHidden
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}
    >
      <AppText variant="smallStrong" color={fg} style={{ fontSize: Math.max(10, Math.round(size * 0.34)), lineHeight: Math.round(size * 0.44) }}>
        {initials}
      </AppText>
    </View>
  );
}
