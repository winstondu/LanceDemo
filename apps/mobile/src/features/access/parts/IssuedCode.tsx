import type { EndpointResponse } from "@lance/shared";
import { View } from "react-native";
import { colors, radius, spacing } from "@/theme";
import { AppText } from "@/ui";
import { firstName, timeLeft } from "../logic";

/** A one-time code for the admin to pass on: big, selectable, with what it does. */
export function IssuedCode({ issued }: { issued: EndpointResponse<"issueStaffCode"> }) {
  const { staff, code } = issued;
  const name = firstName(staff.name);
  return (
    <View style={{ gap: spacing.lg }}>
      <View style={{ backgroundColor: colors.canvas, borderRadius: radius.lg, padding: spacing.xl, alignItems: "center", gap: spacing.sm }}>
        <AppText variant="label">{code.purpose === "pin_reset" ? "PIN reset code" : "Pre-approval code"}</AppText>
        <AppText testID="issued-code" selectable style={{ fontSize: 34, lineHeight: 42, fontWeight: "700", letterSpacing: 3 }}>
          {code.code}
        </AppText>
        <AppText variant="small">Works once · expires in {timeLeft(code.expiresAt, Date.now())}</AppText>
      </View>
      <AppText variant="body">
        Give this code to {name}. On a phone set up for this hotel, they tap <AppText variant="bodyStrong">I have a code</AppText>, enter it, and create {code.purpose === "pin_reset" ? "a new" : "their"} PIN.
      </AppText>
      <AppText variant="small">It's shown only once. You can always issue another, which replaces this one.</AppText>
    </View>
  );
}
