/**
 * OWNER: app-access. The admin panel's notifications: phones that a staff code set up.
 * Nothing here asks for approval. The phone already works; Revoke takes it away again.
 */
import { Ionicons } from "@expo/vector-icons";
import type { AdminNotification } from "@lance/shared";
import { useState } from "react";
import { View } from "react-native";
import { describeError } from "@/api";
import { colors, spacing } from "@/theme";
import { AppText, Button, Card, InlineError, Pill, Sheet } from "@/ui";
import { SectionLabel } from "../parts/OptionRow";
import { isNewNotification, useAdminNotifications, useMarkSeenOnLeave, useRevokeNotification } from "./use-admin";

const when = (ms: number) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function Notifications({ propertyId, hotelName }: { propertyId: string; hotelName: string }) {
  const list = useAdminNotifications(propertyId);
  const revoke = useRevokeNotification(propertyId);
  const [confirming, setConfirming] = useState<AdminNotification | null>(null);
  useMarkSeenOnLeave(list.data);
  const notifications = list.data ?? [];
  if (notifications.length === 0) return null;
  const fresh = notifications.filter(isNewNotification).length;
  const close = () => {
    setConfirming(null);
    revoke.reset();
  };

  return (
    <View testID="admin-notifications">
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
        <SectionLabel>Notifications</SectionLabel>
        {fresh > 0 ? (
          <View testID="admin-notifications-new" style={{ marginTop: spacing.sm, minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, backgroundColor: colors.danger, alignItems: "center", justifyContent: "center" }} accessibilityLabel={`${fresh} new`}>
            <AppText variant="caption" color="#FFFFFF" style={{ fontWeight: "700" }}>
              {fresh}
            </AppText>
          </View>
        ) : null}
      </View>
      <View style={{ gap: spacing.md }}>
        {notifications.map((n) => (
          <Card key={`${n.id}:${n.at}`} testID={`admin-notification-${n.staff.id}`}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.chip, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="phone-portrait-outline" size={20} color={colors.ink} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <AppText variant="subheading">{n.message}</AppText>
                <AppText variant="small">
                  {when(n.at)} · no approval was needed
                </AppText>
              </View>
              {n.revokedAt === null ? (
                <Button label="Revoke" size="small" variant="secondary" testID={`admin-notification-revoke-${n.staff.id}`} onPress={() => setConfirming(n)} />
              ) : (
                <Pill label="Revoked" style={{ alignSelf: "center" }} />
              )}
            </View>
          </Card>
        ))}
      </View>
      <Sheet
        visible={confirming !== null}
        onClose={close}
        title="Revoke this phone?"
        testID="admin-revoke-sheet"
        footer={
          <View style={{ gap: spacing.md }}>
            <InlineError message={revoke.isError ? describeError(revoke.error) : null} />
            <Button label="Revoke the phone" variant="danger" testID="admin-revoke-confirm" loading={revoke.isPending} onPress={() => confirming && revoke.mutate(confirming.id, { onSuccess: close })} />
          </View>
        }
      >
        <AppText variant="body">
          The phone {confirming?.staff.name} set up is removed from {hotelName} and signed off. {confirming?.staff.name}'s account and PIN stay, so they can still sign on from another phone of this hotel.
        </AppText>
      </Sheet>
    </View>
  );
}
