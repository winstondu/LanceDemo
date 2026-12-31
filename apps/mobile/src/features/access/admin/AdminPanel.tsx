/** OWNER: app-access. The in-app admin panel. After "Bind a new property" it first asks which hotel to bind. */
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { describeError } from "@/api";
import { routes } from "@/navigation/routes";
import type { AdminSession } from "@/state/phone";
import { signOut } from "@/state/sign-out";
import { colors, radius, spacing } from "@/theme";
import { AppText, BannerSlot, Button, EmptyState, Header, InlineError, Loading, Screen } from "@/ui";
import { OptionRow } from "../parts/OptionRow";
import { HotelRows, HotelSheet } from "./HotelSheet";
import { NotificationBell } from "./Notifications";
import { selectedHotel, useAdmin, useAdminProperties, useChooseHotel, useOpenReview } from "./use-admin";

export default function AdminPanel() {
  const session = useAdmin();
  if (!session) return null;
  return session.selectedPropertyId ? <Panel session={session} /> : <ChooseHotel session={session} />;
}

function LogOut() {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      label="Log out"
      variant="ghost"
      size="medium"
      testID="admin-logout"
      loading={busy}
      onPress={() => {
        setBusy(true);
        void signOut();
      }}
    />
  );
}

function ChooseHotel({ session }: { session: AdminSession }) {
  useAdminProperties();
  const choose = useChooseHotel();
  // Nothing to choose with a single hotel: bind it right away.
  const only = session.properties.length === 1 ? session.properties[0]! : null;
  const started = useRef(false);
  useEffect(() => {
    if (!only || started.current) return;
    started.current = true;
    choose.mutate({ propertyId: only.id, bind: true });
  }, [only, choose]);

  return (
    <Screen testID="admin-choose-hotel" scroll header={<Header title="Choose the hotel to bind" />} footer={<LogOut />}>
      <View style={{ gap: spacing.md }}>
        <AppText variant="small">This phone will be set up for the hotel you choose. Staff can then sign on with their PIN.</AppText>
        {session.properties.length === 0 ? (
          <EmptyState title="No hotels" body="This account doesn't manage any hotels." />
        ) : choose.isPending ? (
          <Loading label="Setting up this phone…" />
        ) : (
          <HotelRows properties={session.properties} selectedId={null} onChoose={(propertyId) => choose.mutate({ propertyId, bind: true })} />
        )}
        <InlineError message={choose.isError ? describeError(choose.error) : null} />
      </View>
    </Screen>
  );
}

function Panel({ session }: { session: AdminSession }) {
  const router = useRouter();
  useAdminProperties();
  const [changing, setChanging] = useState(false);
  const bind = useChooseHotel();
  const review = useOpenReview();
  const hotel = selectedHotel(session);

  return (
    <Screen
      testID="admin-panel"
      scroll
      header={
        <View>
          <Header title="Admin" subtitle={session.admin.username} right={<NotificationBell propertyId={hotel?.id ?? null} onPress={() => router.push(routes.adminNotifications)} />} />
          <BannerSlot />
        </View>
      }
      footer={<LogOut />}
    >
      <View style={{ gap: spacing.md }}>
        <View style={{ backgroundColor: colors.canvas, borderRadius: radius.lg, padding: spacing.lg, flexDirection: "row", alignItems: "center", gap: spacing.md }}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="label">Hotel</AppText>
            <AppText variant="heading" testID="admin-hotel">
              {hotel?.name ?? "…"}
            </AppText>
            <AppText variant="small">{hotel ? (hotel.boundToThisPhone ? "Set up on this phone" : "Not set up on this phone") : ""}</AppText>
          </View>
          {session.properties.length > 1 ? <Button label="Change" size="small" variant="secondary" testID="admin-change-hotel" onPress={() => setChanging(true)} /> : null}
        </View>
        {review ? (
          <OptionRow icon="hourglass-outline" title="Finish your review" body={`${review.label} is waiting for your answer.`} testID="admin-open-review" onPress={() => router.push(routes.adminReview(review.code))} />
        ) : null}
        <OptionRow icon="qr-code-outline" title="Approve a request" body="Scan or type the code on someone's phone." testID="admin-approve" onPress={() => router.push(routes.adminApprove)} />
        <OptionRow icon="person-add-outline" title="New staff member" body="Create the account now and get a code to pass on." testID="admin-new-staff" onPress={() => router.push(routes.adminNewStaff)} />
        <OptionRow icon="people-outline" title="Staff and PIN codes" body="Issue a code for a forgotten or locked PIN." testID="admin-staff" onPress={() => router.push(routes.adminStaff)} />
        <OptionRow icon="list-outline" title="Review codes" body="See every code you've issued and revoke any of them." testID="admin-codes-open" onPress={() => router.push(routes.adminCodes)} />
        {hotel && !hotel.boundToThisPhone ? (
          <OptionRow icon="phone-portrait-outline" title={bind.isPending ? "Binding this phone…" : "Bind this phone"} body={`Set this phone up for ${hotel.name}.`} testID="admin-bind-phone" onPress={() => !bind.isPending && bind.mutate({ propertyId: hotel.id, bind: true })} />
        ) : null}
        <InlineError message={bind.isError ? describeError(bind.error) : null} />
      </View>
      <HotelSheet visible={changing} onClose={() => setChanging(false)} properties={session.properties} selectedId={session.selectedPropertyId} />
    </Screen>
  );
}
