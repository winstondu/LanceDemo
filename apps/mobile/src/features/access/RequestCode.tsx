/** "Show this code to your admin": the requester's screen for all three kinds of request. */
import { Ionicons } from "@expo/vector-icons";
import type { AccessRequestState } from "@lance/shared";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { describeError } from "@/api";
import { routes } from "@/navigation/routes";
import { colors, radius, spacing } from "@/theme";
import { AppText, Button, Header, Loading, Pill, Screen } from "@/ui";
import { countdown, requestOutcome } from "./logic";
import type { PersonDetails } from "./parts/PersonForm";
import { useAccessRequest } from "./use-access-request";

/**
 * `staffCode`: a one-time code the person typed before the phone was bound ("I have a code" on an
 * unbound phone). A code never binds a phone, so the phone is requested first; once it is approved
 * the code is checked against the hotel it now belongs to, and the person creates a PIN.
 */
export function RequestCode({ wantsPhone, person, staffCode, onBack }: { wantsPhone: boolean; person: PersonDetails | null; staffCode?: string; onBack: () => void }) {
  const router = useRouter();
  const { view, restart } = useAccessRequest({ wantsPhone, wantsUser: person !== null, name: person?.name, role: person?.role });
  const outcome = view.phase === "live" ? requestOutcome(view.state) : null;

  // Person approved: straight on to creating a PIN.
  const setup = outcome?.kind === "create-pin" ? outcome : null;
  useEffect(() => {
    if (setup) router.replace(routes.createPin(setup.propertyId, setup.setupCode));
  }, [setup?.setupCode]);

  // Phone approved and a code is waiting: on to the code, which can be checked now that the hotel is known.
  const codeHotel = staffCode && outcome?.kind === "phone-approved" ? outcome.propertyId : null;
  useEffect(() => {
    if (!codeHotel || !staffCode) return;
    router.dismissTo(routes.home);
    router.push(routes.property(codeHotel));
    router.push(routes.code(codeHotel, staffCode));
  }, [codeHotel]);

  if (view.phase === "creating" || setup || codeHotel) {
    return (
      <Screen testID="request-creating" header={<Header title="" onBack={onBack} />}>
        <Loading />
      </Screen>
    );
  }
  if (view.phase === "failed") {
    return <Message testID="request-failed" icon="alert-circle" tone="danger" title="Couldn't get a code" body={describeError(view.error)} actions={[{ label: "Try again", onPress: restart }]} onBack={onBack} />;
  }
  if (view.phase === "ended") {
    return (
      <Message testID="request-ended" icon="time" title="This code has stopped working" body="The request was cancelled because the app was closed or offline for too long." actions={[{ label: "Get a new code", onPress: restart }]} onBack={onBack} />
    );
  }
  if (outcome?.kind === "phone-approved" || outcome?.kind === "person-rejected") {
    const continueLabel = `Continue to ${outcome.hotel}`;
    const go = () => {
      router.dismissTo(routes.home);
      router.push(routes.property(outcome.propertyId));
    };
    return outcome.kind === "phone-approved" ? (
      <Message testID="request-phone-approved" icon="checkmark-circle" tone="success" title="Phone approved" body={`${outcome.hotel} has been added to this phone.`} actions={[{ label: continueLabel, onPress: go }]} />
    ) : (
      <Message
        testID="request-person-rejected"
        icon="close-circle"
        tone="danger"
        title="Not approved"
        body={`Your account wasn't approved. This phone can now be used with ${outcome.hotel}.`}
        actions={[
          {
            label: "Start again",
            onPress: () => {
              // The phone is bound now, so signing up again is a request for a person only.
              go();
              router.push(routes.signup(outcome.propertyId));
            },
          },
          { label: continueLabel, onPress: go },
        ]}
      />
    );
  }
  if (outcome?.kind === "rejected") {
    return <Message testID="request-rejected" icon="close-circle" tone="danger" title="Not approved" body="Your admin didn't approve this request. You can start again with a new code." actions={[{ label: "Start again", onPress: person ? onBack : restart }]} onBack={onBack} />;
  }
  if (view.state.status === "reviewing") {
    return (
      <Message
        testID="request-reviewing"
        icon="eye"
        title="Your admin is reviewing this."
        body="Keep the app open. The answer will appear here."
        extra={view.reconnecting ? <Reconnecting /> : null}
        onBack={onBack}
      />
    );
  }
  return <CodeCard state={view.state} person={person} hasStaffCode={Boolean(staffCode)} reconnecting={view.reconnecting} onBack={onBack} />;
}

function CodeCard({ state, person, hasStaffCode, reconnecting, onBack }: { state: AccessRequestState; person: PersonDetails | null; hasStaffCode: boolean; reconnecting: boolean; onBack: () => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const asking = person ? (state.wantsPhone ? `${person.name} and this phone` : person.name) : "This phone";
  return (
    <Screen testID="request-code-screen" scroll header={<Header title="" onBack={onBack} />} contentStyle={{ gap: spacing.xl }}>
      <View style={{ gap: spacing.sm }}>
        <AppText variant="title" accessibilityRole="header">
          Show this code to your admin
        </AppText>
        <AppText variant="body" color={colors.inkSoft}>
          Keep the app open and your phone on until you're approved. If you close the app, you'll need a new code.
        </AppText>
      </View>
      <View style={{ alignItems: "center", gap: spacing.lg, borderWidth: 1, borderColor: colors.line, borderRadius: radius.xl, padding: spacing.xl }}>
        {state.code ? (
          <>
            <View testID="request-qr" accessibilityRole="image" accessibilityLabel="QR code for your admin to scan">
              <QRCode value={state.code} size={216} quietZone={8} />
            </View>
            <AppText testID="request-code" selectable style={{ fontSize: 32, lineHeight: 40, fontWeight: "700", letterSpacing: 3 }}>
              {state.code}
            </AppText>
          </>
        ) : (
          <Loading />
        )}
        {reconnecting ? <Reconnecting /> : state.codeExpiresAt ? <AppText variant="small">New code in {countdown(state.codeExpiresAt, now)}</AppText> : null}
      </View>
      <AppText variant="small" center>
        Asking for: {asking}
      </AppText>
      {hasStaffCode ? (
        <AppText variant="small" center testID="request-then-pin">
          Once this phone is approved, you'll create your PIN with the code you entered.
        </AppText>
      ) : null}
    </Screen>
  );
}

function Reconnecting() {
  return <Pill label="Reconnecting…" bg={colors.warningBg} fg={colors.warning} style={{ alignSelf: "center" }} />;
}

interface MessageProps {
  testID: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone?: "success" | "danger";
  title: string;
  body: string;
  extra?: React.ReactNode;
  actions?: Array<{ label: string; onPress: () => void }>;
  onBack?: () => void;
}
function Message({ testID, icon, tone, title, body, extra, actions = [], onBack }: MessageProps) {
  const color = tone === "success" ? colors.success : tone === "danger" ? colors.danger : colors.ink;
  return (
    <Screen
      testID={testID}
      header={<Header title="" onBack={onBack} />}
      footer={actions.length > 0 ? actions.map((action, i) => <Button key={action.label} label={action.label} testID={`request-action-${i}`} variant={i === 0 ? "primary" : "secondary"} onPress={action.onPress} />) : null}
    >
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: spacing.md, paddingBottom: 60 }} accessibilityLiveRegion="polite">
        <Ionicons name={icon} size={64} color={color} />
        <AppText variant="title" center accessibilityRole="header">
          {title}
        </AppText>
        <AppText variant="body" center color={colors.inkSoft}>
          {body}
        </AppText>
        {extra}
      </View>
    </Screen>
  );
}
