/** OWNER: app-access. Demo helpers: the sign-ins and PINs, and Reset demo (which affects everyone using the demo). */
import { STAFF_ROLE_LABELS } from "@lance/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { api, describeError, queryClient, queryKeys } from "@/api";
import { routes } from "@/navigation/routes";
import { getPhone, resetPhone } from "@/state/phone";
import { colors, spacing } from "@/theme";
import { AppText, Button, Card, ErrorState, FactRow, Header, InlineError, Loading, Screen, Sheet } from "@/ui";
import { useGoBack } from "./parts/go-back";
import { SectionLabel } from "./parts/OptionRow";
import { useHomeAfterWipe } from "./parts/use-home-after-wipe";

export default function DemoMenu() {
  useHomeAfterWipe();
  const back = useGoBack(routes.home);
  const [confirming, setConfirming] = useState(false);
  const info = useQuery({ queryKey: queryKeys.demoInfo, queryFn: () => api("demoInfo"), staleTime: 0 });
  const reset = useMutation({
    mutationFn: async () => {
      const before = getPhone().installation?.installationId;
      await api("demoReset", { body: { scope: "all" } });
      return before;
    },
    onSuccess: (before) => {
      setConfirming(false);
      // A signed-on phone may already have been wiped by the live reset message; don't wipe the new one.
      if (getPhone().installation?.installationId === before) {
        queryClient.clear();
        resetPhone();
      }
    },
  });

  return (
    <Screen testID="demo-menu" scroll header={<Header title="Demo menu" onBack={back} />} footer={<Button label="Reset demo" variant="danger" testID="demo-reset" onPress={() => setConfirming(true)} />}>
      <AppText variant="small">Each browser tab is its own phone, and nothing is stored in the browser. Reloading a tab gives you a new phone.</AppText>
      {info.isPending ? (
        <Loading />
      ) : info.isError ? (
        <ErrorState error={info.error} onRetry={() => info.refetch()} />
      ) : (
        <>
          <SectionLabel>Admin</SectionLabel>
          <Card style={{ padding: 0 }} testID="demo-admin">
            <FactRow label="Username" value={<AppText selectable variant="bodyStrong" style={{ fontSize: 15 }}>{info.data.admin.username}</AppText>} />
            <FactRow label="Password" value={<AppText selectable variant="bodyStrong" style={{ fontSize: 15 }}>{info.data.admin.password}</AppText>} last />
          </Card>
          {info.data.properties.map(({ property, staff }) => (
            <View key={property.id} testID={`demo-hotel-${property.id}`}>
              <SectionLabel>{property.name}</SectionLabel>
              <Card style={{ padding: 0 }}>
                {staff.map((person, i) => (
                  <View key={person.id} style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: 10, borderBottomWidth: i === staff.length - 1 ? 0 : 1, borderBottomColor: colors.line }}>
                    <View style={{ flex: 1 }}>
                      <AppText variant="bodyStrong" style={{ fontSize: 15 }}>
                        {person.name}
                      </AppText>
                      <AppText variant="caption">
                        {STAFF_ROLE_LABELS[person.role]}
                        {person.note ? ` · ${person.note}` : ""}
                      </AppText>
                    </View>
                    <AppText selectable variant="heading" color={person.pin ? colors.ink : colors.muted} style={{ letterSpacing: person.pin ? 2 : 0 }}>
                      {person.pin ?? "No PIN"}
                    </AppText>
                  </View>
                ))}
              </Card>
            </View>
          ))}
        </>
      )}
      <Sheet
        visible={confirming}
        onClose={() => setConfirming(false)}
        title="Reset the demo?"
        testID="demo-reset-sheet"
        footer={
          <View style={{ gap: spacing.md }}>
            <InlineError message={reset.isError ? describeError(reset.error) : null} />
            <Button label="Reset for everyone" variant="danger" testID="demo-reset-confirm" loading={reset.isPending} onPress={() => reset.mutate()} />
          </View>
        }
      >
        <AppText variant="body">Hotels, people, PINs and work go back to the start, and every phone is unbound and signed off. This affects everyone using the demo right now.</AppText>
      </Sheet>
    </Screen>
  );
}
