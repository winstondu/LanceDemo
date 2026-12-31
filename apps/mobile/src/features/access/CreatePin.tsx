/** OWNER: app-access. Choose a PIN, enter it again, and sign on. Reached with a one-time code or an approved sign-up. */
import { useMutation, useQuery } from "@tanstack/react-query";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { api, describeError, queryClient } from "@/api";
import { routes } from "@/navigation/routes";
import { setStaffSession } from "@/state/phone";
import { colors, spacing } from "@/theme";
import { AppText, ErrorState, Header, Screen } from "@/ui";
import { firstName, PIN_LENGTH } from "./logic";
import { hasStarted } from "./parts/launch";
import { PinDots, PinPad } from "./parts/PinPad";
import { useHomeAfterWipe } from "./parts/use-home-after-wipe";
import { codeCheckQuery } from "./use-code-check";

export default function CreatePin() {
  return hasStarted() ? <CreatePinScreen /> : <Redirect href={routes.home} />;
}

function CreatePinScreen() {
  useHomeAfterWipe();
  const { propertyId, code } = useLocalSearchParams<{ propertyId: string; code: string }>();
  const router = useRouter();
  const [first, setFirst] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const who = useQuery({ ...codeCheckQuery(propertyId, code), staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false });

  const create = useMutation({
    mutationFn: (value: string) => api("pinCreate", { body: { propertyId, code, pin: value } }),
    onSuccess: (response) => {
      // With a code this may just have bound the phone to the hotel: the first screen must list it.
      void queryClient.invalidateQueries({ queryKey: ["installation"], refetchType: "all" });
      setStaffSession(response);
      router.replace(routes.home);
    },
    onError: () => {
      setPin("");
      setFirst(null);
    },
  });

  const change = (next: string) => {
    if (next) {
      setMismatch(false);
      if (create.isError) create.reset();
    }
    setPin(next);
    if (next.length < PIN_LENGTH) return;
    if (first === null) {
      setFirst(next);
      setPin("");
    } else if (next === first) {
      create.mutate(next);
    } else {
      setMismatch(true);
      setFirst(null);
      setPin("");
    }
  };
  const back = () => {
    if (first !== null && !create.isPending) {
      setFirst(null);
      setPin("");
    } else if (router.canGoBack()) router.back();
    else router.replace(routes.home);
  };

  const confirming = first !== null;
  const message = mismatch ? "Those PINs didn't match. Choose a PIN again." : create.isError ? describeError(create.error) : null;
  return (
    <Screen testID="create-pin" header={<Header title={confirming ? "Confirm your PIN" : "Create your PIN"} onBack={back} />}>
      {who.isError ? (
        <ErrorState error={who.error} />
      ) : (
        <>
          <View style={{ flex: 1, alignItems: "center", gap: spacing.xl }}>
            <View style={{ alignItems: "center", gap: spacing.xs, minHeight: 72 }}>
              {who.data ? <AppText variant="heading">{who.data.purpose === "pin_reset" ? `Hi ${firstName(who.data.staff.name)}` : `Welcome, ${firstName(who.data.staff.name)}`}</AppText> : null}
              <AppText variant="body" center color={colors.inkSoft} testID="create-pin-step">
                {confirming ? "Enter the same 4 digits again." : "Choose 4 digits. You'll use them every time you sign on."}
              </AppText>
              {who.data && !who.data.phoneBound && !confirming ? (
                <AppText variant="small" center testID="create-pin-binds">
                  This phone will be set up for {who.data.property.name}.
                </AppText>
              ) : null}
            </View>
            <PinDots count={pin.length} />
            {create.isPending ? <ActivityIndicator color={colors.ink} /> : null}
            {message ? (
              <AppText variant="small" color={colors.danger} center testID="create-pin-error" accessibilityLiveRegion="polite">
                {message}
              </AppText>
            ) : null}
          </View>
          <View style={{ paddingBottom: spacing.xxl }}>
            <PinPad pin={pin} onChange={change} disabled={create.isPending} />
          </View>
        </>
      )}
    </Screen>
  );
}
