/**
 * OWNER: app-access. STUB with the real data wiring: lists the hotels bound to this phone and
 * offers "Bind a new property". Replace the look; keep the testIDs the E2E checks use.
 */
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { View } from "react-native";
import { api, queryKeys } from "@/api";
import { routes } from "@/navigation/routes";
import { usePhone } from "@/state/phone";
import { spacing } from "@/theme";
import { AppText, Button, Card, ErrorState, Loading, Screen } from "@/ui";

export default function FirstScreen() {
  const router = useRouter();
  const { installation, registrationError } = usePhone();
  const properties = useQuery({
    queryKey: queryKeys.myProperties(installation?.installationId ?? null),
    queryFn: () => api("myProperties"),
    enabled: installation !== null,
  });

  return (
    <Screen
      testID="first-screen"
      scroll
      footer={
        <>
          <Button label="Bind a new property" testID="bind-new-property" onPress={() => router.push(routes.bind)} />
          <Button label="Demo menu" variant="ghost" size="medium" testID="open-demo-menu" onPress={() => router.push(routes.demo)} />
        </>
      }
    >
      <View style={{ gap: spacing.sm, paddingTop: spacing.xxl, paddingBottom: spacing.xl }}>
        <AppText variant="title">Lance</AppText>
        <AppText variant="small">Choose a property on this phone, or bind a new one.</AppText>
      </View>
      {installation === null && registrationError ? (
        <AppText variant="body" testID="registration-error">
          Can't register this phone yet: {registrationError}
        </AppText>
      ) : properties.isPending ? (
        <Loading />
      ) : properties.isError ? (
        <ErrorState error={properties.error} onRetry={() => properties.refetch()} />
      ) : properties.data.properties.length === 0 ? (
        <AppText variant="body" testID="no-properties">
          No properties on this phone yet.
        </AppText>
      ) : (
        <View style={{ gap: spacing.md }}>
          {properties.data.properties.map((property) => (
            <Card key={property.id} testID={`property-${property.id}`} onPress={() => router.push(routes.property(property.id))}>
              <AppText variant="subheading">{property.name}</AppText>
              <AppText variant="small">
                {property.roomCount} rooms · {property.floorCount} floors
              </AppText>
            </Card>
          ))}
        </View>
      )}
    </Screen>
  );
}
