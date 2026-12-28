/** OWNER: app-access. "Approve a request": scan the QR code, or type the code. */
import { useMutation } from "@tanstack/react-query";
import { useIsFocused } from "expo-router";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { describeError, isApiError, queryClient } from "@/api";
import { routes } from "@/navigation/routes";
import { colors, radius, spacing } from "@/theme";
import { AppText, Button, Header, Screen } from "@/ui";
import { isCompleteCode } from "../logic";
import { CodeField } from "../parts/CodeField";
import { useGoBack } from "../parts/go-back";
import { reviewQuery } from "./review-query";
import { Scanner } from "./Scanner";
import { selectedHotel, useAdmin } from "./use-admin";

export default function ApproveRequest() {
  const router = useRouter();
  const session = useAdmin();
  const back = useGoBack(routes.admin);
  const focused = useIsFocused();
  const [typing, setTyping] = useState(false);
  const [noCamera, setNoCamera] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const propertyId = session?.selectedPropertyId ?? null;

  const open = useMutation({
    mutationFn: (value: string) => queryClient.fetchQuery({ ...reviewQuery(value, propertyId), staleTime: 0 }),
    onSuccess: (_review, value) => router.replace(routes.adminReview(value)),
  });
  const error = open.isError ? explain(open.error) : null;
  const submit = () => {
    if (isCompleteCode(code) && !open.isPending) open.mutate(code);
  };

  if (!typing) {
    return (
      <Screen
        testID="approve-scan"
        header={<Header title="Approve a request" subtitle={selectedHotel(session)?.name} onBack={back} />}
        contentStyle={{ gap: spacing.lg }}
        footer={
          open.isError ? (
            <Button label="Scan again" testID="scan-again" onPress={() => open.reset()} />
          ) : (
            <Button label="Enter request code instead" variant="ghost" size="small" testID="enter-code-instead" onPress={() => setTyping(true)} />
          )
        }
      >
        {focused ? (
          <Scanner
            paused={open.isPending || open.isError}
            onCode={(value) => {
              if (!open.isPending) open.mutate(value);
            }}
            onUnavailable={(reason) => {
              setNoCamera(reason);
              setTyping(true);
            }}
          />
        ) : null}
        {error ? <ErrorNote message={error} /> : null}
      </Screen>
    );
  }
  return (
    <Screen
      testID="approve-type"
      scroll
      header={<Header title="Approve a request" subtitle={selectedHotel(session)?.name} onBack={back} />}
      footer={
        <>
          <Button label="Open request" testID="request-code-submit" disabled={!isCompleteCode(code)} loading={open.isPending} onPress={submit} />
          <Button
            label={noCamera ? "Try the camera again" : "Scan with the camera"}
            variant="ghost"
            size="small"
            testID="scan-instead"
            onPress={() => {
              open.reset();
              setNoCamera(null);
              setTyping(false);
            }}
          />
        </>
      }
    >
      <View style={{ gap: spacing.xl }}>
        {noCamera ? <AppText variant="small">{noCamera} Type the code instead.</AppText> : <AppText variant="small">Type the code shown under the QR code on the other phone.</AppText>}
        <CodeField
          label="Request code"
          testID="request-code-input"
          value={code}
          onChange={(next) => {
            setCode(next);
            if (open.isError) open.reset();
          }}
          onSubmit={submit}
          error={error}
        />
      </View>
    </Screen>
  );
}

function ErrorNote({ message }: { message: string }) {
  return (
    <View testID="scan-error" accessibilityRole="alert" style={{ backgroundColor: colors.dangerBg, borderRadius: radius.lg, padding: spacing.lg }}>
      <AppText variant="bodyStrong" color={colors.danger}>
        {message}
      </AppText>
    </View>
  );
}

/** Why the request could not be opened, and what to do about it. */
function explain(error: unknown): string {
  if (isApiError(error, "CODE_INVALID")) return "No open request has that code. Check it with the person asking and try again.";
  if (isApiError(error, "CODE_EXPIRED")) return "That code has expired. Use the new one now showing on their phone.";
  if (isApiError(error, "REQUEST_CLOSED")) return "That request is no longer open. Ask them to start again and use the new code.";
  if (isApiError(error, "PHONE_NOT_BOUND_TO_HOTEL")) return "That person is signing up on a phone that isn't set up for this hotel. Change hotel, or ask them to bind the phone.";
  return describeError(error);
}
