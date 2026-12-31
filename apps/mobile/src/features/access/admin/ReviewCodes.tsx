/**
 * OWNER: app-access. "Review codes": every one-time code issued at the selected hotel, and Revoke.
 * The codes themselves are never shown (the server keeps only their hashes): a row says whose code
 * it is, what it is for and what became of it. Revoking an unused code stops it working; revoking
 * a used one undoes what it granted. The confirmation says exactly which of those apply.
 */
import { STAFF_ROLE_LABELS, type AdminCode } from "@lance/shared";
import { useState } from "react";
import { View } from "react-native";
import { describeError } from "@/api";
import { routes } from "@/navigation/routes";
import { colors, spacing } from "@/theme";
import { AppText, Button, Card, EmptyState, ErrorState, Header, InlineError, Loading, Pill, Screen, Sheet } from "@/ui";
import { firstName, timeLeft } from "../logic";
import { useGoBack } from "../parts/go-back";
import { when } from "./Notifications";
import { selectedHotel, useAdmin, useAdminCodes, useRevokeCode } from "./use-admin";

const PURPOSE: Record<AdminCode["purpose"], string> = { first_login: "First sign-on", pin_reset: "PIN reset" };

export default function ReviewCodes() {
  const session = useAdmin();
  const back = useGoBack(routes.admin);
  const hotel = selectedHotel(session);
  const propertyId = hotel?.id ?? null;
  const list = useAdminCodes(propertyId);
  const revoke = useRevokeCode(propertyId);
  const [confirming, setConfirming] = useState<AdminCode | null>(null);
  const close = () => {
    setConfirming(null);
    revoke.reset();
  };

  return (
    <Screen testID="admin-codes" scroll header={<Header title="Review codes" subtitle={hotel?.name} onBack={back} />}>
      {list.isPending ? (
        <Loading />
      ) : list.isError && !list.data ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data!.length === 0 ? (
        <View testID="admin-codes-empty">
          <EmptyState title="No codes yet" body="Codes you issue for new staff and for forgotten PINs are listed here, with what became of each." />
        </View>
      ) : (
        <View style={{ gap: spacing.md }}>
          <AppText variant="small">Newest first. A code itself is shown only once, when it is issued.</AppText>
          {list.data!.map((code) => (
            <Row key={code.id} code={code} onRevoke={() => setConfirming(code)} />
          ))}
        </View>
      )}
      <Sheet
        visible={confirming !== null}
        onClose={close}
        title={confirming ? `Revoke ${firstName(confirming.staff.name)}'s code?` : undefined}
        testID="admin-code-revoke-sheet"
        footer={
          <View style={{ gap: spacing.md }}>
            <InlineError message={revoke.isError ? describeError(revoke.error) : null} />
            <Button label="Revoke the code" variant="danger" testID="admin-code-revoke-confirm" loading={revoke.isPending} onPress={() => confirming && revoke.mutate(confirming.id, { onSuccess: close })} />
          </View>
        }
      >
        {confirming ? (
          <View style={{ gap: spacing.sm }} testID="admin-code-revoke-effects">
            {revokeEffects(confirming, hotel?.name ?? "this hotel").map((line) => (
              <View key={line} style={{ flexDirection: "row", gap: spacing.sm }}>
                <AppText variant="body">•</AppText>
                <AppText variant="body" style={{ flex: 1 }}>
                  {line}
                </AppText>
              </View>
            ))}
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}

/** What revoking this code will do, one sentence per effect. */
export function revokeEffects(code: AdminCode, hotelName: string): string[] {
  const name = firstName(code.staff.name);
  if (code.state === "unused") {
    return [
      "The code stops working.",
      code.purpose === "pin_reset" ? `${name}'s current PIN keeps working. To change it they need a new code.` : `${name} needs a new code to create a PIN and sign on.`,
      `${name}'s account is kept.`,
    ];
  }
  const lines: string[] = [];
  if (code.pinFromThisCode) lines.push(`The PIN ${name} created with this code is removed, and ${name} is signed off everywhere. They need a new code to sign on again.`);
  else lines.push(`${name} has created a newer PIN since, so their PIN stays and they stay signed on.`);
  if (code.phoneStillBound) lines.push(`The phone this code set up is removed from ${hotelName} and signed off.`);
  else if (code.boundPhone) lines.push("The phone this code set up has already been removed.");
  if (!code.pinFromThisCode && !code.phoneStillBound) lines.push("Nothing this code granted is still in place, so it is only marked as revoked.");
  lines.push(`${name}'s account is kept.`);
  return lines;
}

function stateLine(code: AdminCode, now: number): string {
  switch (code.state) {
    case "unused":
      return `Not used yet · expires in ${timeLeft(code.expiresAt, now)}`;
    case "used":
      return `Used ${when(code.usedAt!)}${code.boundPhone ? " · set up a new phone" : ""}`;
    case "expired":
      return `Expired ${when(code.expiresAt)} without being used`;
    case "revoked":
      return `Revoked ${when(code.revokedAt!)}${code.usedAt !== null ? ` · had been used${code.boundPhone ? " and set up a new phone" : ""}` : " · never used"}`;
  }
}

const STATE: Record<AdminCode["state"], { label: string; bg: string; fg: string }> = {
  unused: { label: "Unused", bg: colors.warningBg, fg: colors.warning },
  used: { label: "Used", bg: colors.successBg, fg: colors.success },
  expired: { label: "Expired", bg: colors.chip, fg: colors.inkSoft },
  revoked: { label: "Revoked", bg: colors.dangerBg, fg: colors.danger },
};

function Row({ code, onRevoke }: { code: AdminCode; onRevoke: () => void }) {
  const state = STATE[code.state];
  const dead = code.state === "expired" || code.state === "revoked";
  return (
    <Card testID={`admin-code-${code.id}`} style={dead ? { backgroundColor: colors.canvas, borderColor: colors.canvas } : null}>
      <View style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="subheading" color={dead ? colors.inkSoft : colors.ink} testID={`admin-code-person-${code.id}`}>
              {code.staff.name}
            </AppText>
            <AppText variant="small">
              {PURPOSE[code.purpose]} code · {STAFF_ROLE_LABELS[code.staff.role]}
            </AppText>
          </View>
          <View testID={`admin-code-state-${code.id}`}>
            <Pill label={state.label} bg={state.bg} fg={state.fg} />
          </View>
        </View>
        <View style={{ gap: 2 }}>
          <AppText variant="small">
            Issued {when(code.issuedAt)}
            {code.issuedBy ? ` by ${code.issuedBy}` : ""}
          </AppText>
          <AppText variant="small" testID={`admin-code-detail-${code.id}`}>
            {stateLine(code, Date.now())}
          </AppText>
        </View>
        {code.canRevoke ? <Button label="Revoke" size="small" variant="secondary" style={{ alignSelf: "flex-start" }} testID={`admin-code-revoke-${code.id}`} onPress={onRevoke} /> : null}
      </View>
    </Card>
  );
}
