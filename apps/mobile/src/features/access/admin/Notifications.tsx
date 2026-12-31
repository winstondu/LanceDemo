/**
 * OWNER: app-access. The admin's notifications, opened from the bell on the admin panel: phones
 * that a staff code set up. Nothing here asks for approval. The phone already works; the admin
 * answers with Ok (seen, and fine) or Revoke (take the phone away again).
 */
import { Ionicons } from "@expo/vector-icons";
import { isOpenNotification, type AdminNotification } from "@lance/shared";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { describeError } from "@/api";
import { routes } from "@/navigation/routes";
import { colors, spacing } from "@/theme";
import { AppText, Button, Card, EmptyState, ErrorState, Header, InlineError, Loading, Pill, Screen, Sheet } from "@/ui";
import { useGoBack } from "../parts/go-back";
import { selectedHotel, useAcknowledgeNotification, useAdmin, useAdminNotifications, useRevokeNotification } from "./use-admin";

export const when = (ms: number) => new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The bell on the admin panel, with the number of notifications that are neither Ok'd nor revoked. */
export function NotificationBell({ propertyId, onPress }: { propertyId: string | null; onPress: () => void }) {
  const open = (useAdminNotifications(propertyId).data ?? []).filter(isOpenNotification).length;
  return (
    <Pressable
      testID="admin-bell"
      accessibilityRole="button"
      accessibilityLabel={open === 0 ? "Notifications" : `Notifications, ${open} new`}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.chip, opacity: pressed ? 0.7 : 1 })}
    >
      <Ionicons name="notifications-outline" size={22} color={colors.ink} />
      {open > 0 ? (
        <View
          testID="admin-bell-count"
          style={{ position: "absolute", top: -4, right: -4, minWidth: 20, height: 20, paddingHorizontal: 5, borderRadius: 10, backgroundColor: colors.danger, borderWidth: 2, borderColor: colors.surface, alignItems: "center", justifyContent: "center" }}
        >
          <AppText variant="caption" color="#FFFFFF" style={{ fontWeight: "700", fontSize: 11, lineHeight: 14 }}>
            {open > 99 ? "99+" : open}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  );
}

export default function Notifications() {
  const session = useAdmin();
  const back = useGoBack(routes.admin);
  const hotel = selectedHotel(session);
  const propertyId = hotel?.id ?? null;
  const list = useAdminNotifications(propertyId);
  const revoke = useRevokeNotification(propertyId);
  const acknowledge = useAcknowledgeNotification(propertyId);
  const [confirming, setConfirming] = useState<AdminNotification | null>(null);
  const close = () => {
    setConfirming(null);
    revoke.reset();
  };

  return (
    <Screen testID="admin-notifications" scroll header={<Header title="Notifications" subtitle={hotel?.name} onBack={back} />}>
      {list.isPending ? (
        <Loading />
      ) : list.isError && !list.data ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data!.length === 0 ? (
        <View testID="admin-notifications-empty">
          <EmptyState title="No notifications" body="When someone sets up a new phone with a code you issued, it shows up here. You can leave it or revoke the phone." />
        </View>
      ) : (
        <View style={{ gap: spacing.md }}>
          <InlineError message={acknowledge.isError ? describeError(acknowledge.error) : null} />
          {list.data!.map((n) => (
            <Item key={`${n.id}:${n.at}`} n={n} busy={acknowledge.isPending && acknowledge.variables === n.id} onOk={() => acknowledge.mutate(n.id)} onRevoke={() => setConfirming(n)} />
          ))}
        </View>
      )}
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
          The phone {confirming?.staff.name} set up is removed from {hotel?.name} and signed off. {confirming?.staff.name}'s account and PIN stay, so they can still sign on from another phone of this hotel.
        </AppText>
      </Sheet>
    </Screen>
  );
}

function Item({ n, busy, onOk, onRevoke }: { n: AdminNotification; busy: boolean; onOk: () => void; onRevoke: () => void }) {
  const open = isOpenNotification(n);
  const revoked = n.revokedAt !== null;
  return (
    <Card testID={`admin-notification-${n.staff.id}`} style={open ? null : { backgroundColor: colors.canvas, borderColor: colors.canvas }}>
      <View style={{ gap: spacing.md }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: spacing.md }}>
          <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: open ? colors.chip : colors.surface, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="phone-portrait-outline" size={20} color={open ? colors.ink : colors.inkSoft} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant={open ? "subheading" : "body"} color={open ? colors.ink : colors.inkSoft}>
              {n.message}
            </AppText>
            <AppText variant="small">{when(n.at)} · no approval was needed</AppText>
          </View>
          {open ? <View testID={`admin-notification-new-${n.staff.id}`} accessibilityLabel="New" style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.danger, marginTop: 6 }} /> : null}
        </View>
        {revoked ? (
          <Pill label={`Revoked ${when(n.revokedAt!)}`} bg={colors.dangerBg} fg={colors.danger} />
        ) : open ? (
          <View style={{ flexDirection: "row", gap: spacing.md }}>
            <Button label="Ok" size="medium" style={{ flex: 1 }} testID={`admin-notification-ok-${n.staff.id}`} loading={busy} onPress={onOk} />
            <Button label="Revoke" size="medium" variant="secondary" style={{ flex: 1 }} testID={`admin-notification-revoke-${n.staff.id}`} onPress={onRevoke} />
          </View>
        ) : (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md }}>
            <Pill label="Ok'd" icon={<Ionicons name="checkmark" size={14} color={colors.inkSoft} />} bg={colors.surface} />
            <Button label="Revoke" size="small" variant="secondary" testID={`admin-notification-revoke-${n.staff.id}`} onPress={onRevoke} />
          </View>
        )}
      </View>
    </Card>
  );
}
