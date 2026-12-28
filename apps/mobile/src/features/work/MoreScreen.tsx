/**
 * OWNER: app-work. More: who is signed on, the supervisor's map (it replaces Housekeeping crew,
 * Move rooms and Property), activity, the demo menu, switch user and sign off.
 */
import { Ionicons } from "@expo/vector-icons";
import { formatShift } from "@lance/shared";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { routes } from "@/navigation/routes";
import { useStaffSession } from "@/state/phone";
import { signOut } from "@/state/sign-out";
import { colors, spacing } from "@/theme";
import { AppText, Avatar, Button, Card, Header, Screen } from "@/ui";
import { roleLabel } from "./logic";
import { FocusedBannerSlot } from "./parts";

function MenuRow({ icon, title, body, onPress, testID, last }: { icon: keyof typeof Ionicons.glyphMap; title: string; body: string; onPress: () => void; testID: string; last?: boolean }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.lg, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.line, backgroundColor: pressed ? colors.canvas : "transparent" })}
    >
      <Ionicons name={icon} size={22} color={colors.ink} />
      <View style={{ flex: 1 }}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="small">{body}</AppText>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Pressable>
  );
}

export default function MoreScreen() {
  const router = useRouter();
  const { staff, property } = useStaffSession();
  const [leaving, setLeaving] = useState<"switch" | "sign-off" | null>(null);

  const leave = async (kind: "switch" | "sign-off") => {
    setLeaving(kind);
    await signOut();
    // The guards have to drop the staff screens before "Who are you?" can be opened.
    if (kind === "switch") setTimeout(() => router.push(routes.property(property.id)), 0);
  };

  return (
    <Screen
      testID="more-screen"
      scroll
      header={
        <>
          <Header title="More" />
          <FocusedBannerSlot />
        </>
      }
      contentStyle={{ gap: spacing.lg }}
    >
      <Card style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }} testID="more-profile">
        <Avatar initials={staff.initials} color={staff.avatarColor} size={52} />
        <View style={{ flex: 1 }}>
          <AppText variant="subheading">{staff.name}</AppText>
          <AppText variant="small">
            {roleLabel(staff.role)} · {property.name}
          </AppText>
          <AppText variant="small">{staff.shift ? `Shift ${formatShift(staff.shift.startsAt, staff.shift.endsAt)}` : "No shift today"}</AppText>
        </View>
      </Card>
      <Card style={{ padding: 0, overflow: "hidden" }}>
        {staff.role === "supervisor" ? <MenuRow testID="more-map" icon="map-outline" title="Map" body="See every room and assign work" onPress={() => router.push(routes.map)} /> : null}
        <MenuRow testID="more-activity" icon="time-outline" title="Activity" body="What happened at the hotel today" onPress={() => router.push(routes.activity)} />
        <MenuRow testID="more-demo" icon="flask-outline" title="Demo menu" body="Sign-ins and reset" onPress={() => router.push(routes.demo)} last />
      </Card>
      <View style={{ gap: spacing.sm }}>
        <Button testID="more-switch-user" label="Switch user" variant="secondary" loading={leaving === "switch"} disabled={leaving !== null} onPress={() => void leave("switch")} />
        <Button testID="more-sign-off" label="Sign off" variant="secondary" loading={leaving === "sign-off"} disabled={leaving !== null} onPress={() => void leave("sign-off")} />
        <AppText variant="small" center>
          Signing off keeps this phone set up for {property.name}.
        </AppText>
      </View>
    </Screen>
  );
}
