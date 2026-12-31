/** OWNER: app-access. "Enter your PIN" (frames/03). Signs on at the fourth digit; five wrong PINs lock the account. */
import { useMutation } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";
import { api, describeError, isApiError, queryClient, queryKeys } from "@/api";
import { routes } from "@/navigation/routes";
import { setStaffSession } from "@/state/phone";
import { colors, spacing } from "@/theme";
import { AppText, Avatar, Button, ErrorState, Header, Loading, Screen } from "@/ui";
import { PIN_LENGTH } from "./logic";
import { useGoBack } from "./parts/go-back";
import { PinDots, PinPad } from "./parts/PinPad";
import { usePropertyStaff } from "./use-property-staff";

export default function PinEntry() {
  const { propertyId, staffId } = useLocalSearchParams<{ propertyId: string; staffId: string }>();
  const router = useRouter();
  const back = useGoBack(routes.property(propertyId));
  const query = usePropertyStaff(propertyId);
  const person = query.data?.staff.find((s) => s.id === staffId);
  const [pin, setPin] = useState("");
  // The list may have been a moment old when the name was tapped (a PIN can be removed from another
  // phone, by an admin revoking the code it was created with). Someone without a PIN needs a code.
  const withoutPin = person !== undefined && !person.hasPin && !person.locked;
  useEffect(() => {
    if (withoutPin) router.replace(routes.code(propertyId));
  }, [withoutPin]);

  const login = useMutation({
    mutationFn: (value: string) => api("pinLogin", { body: { propertyId, staffId, pin: value } }),
    onSuccess: (response) => {
      setStaffSession(response);
      router.replace(routes.home);
    },
    onError: (error) => {
      setPin("");
      if (isApiError(error, "PIN_LOCKED")) void queryClient.invalidateQueries({ queryKey: queryKeys.propertyStaff(propertyId) });
    },
  });
  const change = (next: string) => {
    if (login.isError && next) login.reset();
    setPin(next);
    if (next.length === PIN_LENGTH) login.mutate(next);
  };

  const header = <Header title="Enter your PIN" onBack={back} />;
  if (query.isPending) {
    return (
      <Screen header={header}>
        <Loading />
      </Screen>
    );
  }
  if (!person) {
    return (
      <Screen header={header}>
        <ErrorState error={query.error ?? new Error("This person is no longer on the list.")} onRetry={() => query.refetch()} />
      </Screen>
    );
  }
  const locked = person.locked || isApiError(login.error, "PIN_LOCKED");
  const needsCode = locked || isApiError(login.error, "PIN_NOT_SET");
  return (
    <Screen testID="pin-entry" header={header} footer={needsCode ? <Button label="I have a code" testID="pin-have-code" onPress={() => router.replace(routes.code(propertyId))} /> : null}>
      <View style={{ alignItems: "center", gap: spacing.sm, paddingTop: spacing.sm }}>
        <Avatar initials={person.initials} color={person.avatarColor} size={64} />
        <AppText variant="heading">{person.name}</AppText>
        <AppText variant="small">{query.data?.property.name}</AppText>
      </View>
      {needsCode ? (
        <View testID="pin-locked" style={{ alignItems: "center", gap: spacing.sm, paddingTop: spacing.xxxl, paddingHorizontal: spacing.md }} accessibilityLiveRegion="assertive">
          <AppText variant="subheading" center>
            {locked ? "This account is locked" : "No PIN yet"}
          </AppText>
          <AppText variant="body" center color={colors.inkSoft}>
            {locked ? "Five wrong PINs were entered. Ask an admin for a reset code, then create a new PIN." : describeError(login.error)}
          </AppText>
        </View>
      ) : (
        <>
          <View style={{ paddingTop: spacing.xl, gap: spacing.lg, flex: 1, alignItems: "center" }}>
            <PinDots count={pin.length} />
            {login.isPending ? (
              <ActivityIndicator color={colors.ink} />
            ) : login.isError ? (
              <AppText variant="small" color={colors.danger} testID="pin-error" accessibilityLiveRegion="polite" center>
                {describeError(login.error)}
              </AppText>
            ) : null}
          </View>
          <View style={{ paddingBottom: spacing.xxl }}>
            <PinPad pin={pin} onChange={change} disabled={login.isPending} />
          </View>
        </>
      )}
    </Screen>
  );
}
