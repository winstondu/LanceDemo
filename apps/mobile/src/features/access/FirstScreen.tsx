/** OWNER: app-access. The hotels bound to this phone, and "Bind a new property". A new tab is a new phone, so it starts empty. */
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";
import { api, queryKeys } from "@/api";
import { routes } from "@/navigation/routes";
import { usePhone } from "@/state/phone";
import { colors, radius, spacing } from "@/theme";
import { AppText, BannerSlot, Button, ErrorState, Loading, Screen, showBanner } from "@/ui";
import { markStarted } from "./parts/launch";
import { OptionRow } from "./parts/OptionRow";

/** The last wipe the person was told about (in memory, like everything else). */
let announcedEpoch = 0;

export default function FirstScreen() {
  const router = useRouter();
  const { installation, registrationError, epoch } = usePhone();
  const properties = useQuery({
    queryKey: queryKeys.myProperties(installation?.installationId ?? null),
    queryFn: () => api("myProperties"),
    enabled: installation !== null,
    // Nobody is signed on, so there is no live socket: this is also how the phone notices a demo reset.
    refetchInterval: 15_000,
    staleTime: 0,
  });

  useEffect(markStarted, []);

  // Every wiped phone ends up here, wherever it was.
  useEffect(() => {
    if (epoch <= announcedEpoch) return;
    announcedEpoch = epoch;
    showBanner({ title: "The demo was reset", body: "This phone starts fresh.", duration: 8000 });
  }, [epoch]);

  return (
    <Screen
      testID="first-screen"
      scroll
      header={
        <View style={{ paddingTop: spacing.xl }}>
          <BannerSlot />
        </View>
      }
      footer={
        <>
          <Button label="Bind a new property" testID="bind-new-property" onPress={() => router.push(routes.bind)} />
          <Button label="Demo menu" variant="ghost" size="small" testID="open-demo-menu" onPress={() => router.push(routes.demo)} />
        </>
      }
    >
      <View style={{ gap: spacing.sm, paddingBottom: spacing.xxl }}>
        <AppText variant="title" accessibilityRole="header">
          {properties.data?.properties.length ? "Choose a property" : "Welcome to Lance"}
        </AppText>
        <AppText variant="small">{properties.data?.properties.length ? "These hotels are set up on this phone." : "Bind this phone to your hotel to get started."}</AppText>
      </View>
      {installation === null && registrationError ? (
        <AppText variant="body" testID="registration-error">
          Can't register this phone yet: {registrationError}
        </AppText>
      ) : properties.isPending ? (
        <Loading />
      ) : properties.isError && !properties.data ? (
        <ErrorState error={properties.error} onRetry={() => properties.refetch()} />
      ) : properties.data!.properties.length === 0 ? (
        <View style={{ backgroundColor: colors.canvas, borderRadius: radius.lg, padding: spacing.xl }}>
          <AppText variant="body" center color={colors.inkSoft} testID="no-properties">
            No properties on this phone yet.
          </AppText>
        </View>
      ) : (
        <View style={{ gap: spacing.md }}>
          {properties.data!.properties.map((property) => (
            <OptionRow
              key={property.id}
              icon="business-outline"
              testID={`property-${property.id}`}
              title={property.name}
              body={`${property.roomCount} rooms · ${property.floorCount} ${property.floorCount === 1 ? "floor" : "floors"}`}
              onPress={() => router.push(routes.property(property.id))}
            />
          ))}
        </View>
      )}
    </Screen>
  );
}
