/** OWNER: app-access. "Who are you?" for a bound hotel (frames/02), plus Sign up, I have a code, and Admin. */
import { Ionicons } from "@expo/vector-icons";
import { STAFF_ROLE_LABELS, type StaffPublic } from "@lance/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { routes } from "@/navigation/routes";
import { colors, radius, spacing } from "@/theme";
import { AppText, Avatar, BannerSlot, Button, EmptyState, ErrorState, Header, Loading, Screen } from "@/ui";
import { firstName } from "./logic";
import { StaffOrAdmin } from "./parts/StaffOrAdmin";
import { usePropertyStaff } from "./use-property-staff";

export default function PropertyEntry() {
  const { propertyId } = useLocalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const query = usePropertyStaff(propertyId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = query.data?.staff.find((person) => person.id === selectedId) ?? null;

  return (
    <Screen
      testID="property-entry"
      scroll
      header={
        <View>
          <Header title="Who are you?" subtitle={query.data ? `Signing on at ${query.data.property.name}.` : undefined} onBack={() => router.dismissTo(routes.home)} />
          <StaffOrAdmin value="staff" onChange={() => router.replace(routes.propertyAdmin(propertyId))} />
          <BannerSlot />
        </View>
      }
      footer={
        <>
          <Button
            label={selected ? `Continue as ${firstName(selected.name)}` : "Choose your name"}
            testID="continue-as"
            disabled={!selected}
            onPress={() => selected && router.push(selected.hasPin ? routes.pin(propertyId, selected.id) : routes.code(propertyId))}
          />
          <View style={{ flexDirection: "row", gap: spacing.md }}>
            <Button label="Sign up" variant="secondary" size="medium" style={{ flex: 1 }} testID="open-signup" onPress={() => router.push(routes.signup(propertyId))} />
            <Button label="I have a code" variant="secondary" size="medium" style={{ flex: 1 }} testID="open-code" onPress={() => router.push(routes.code(propertyId))} />
          </View>
        </>
      }
    >
      {query.isPending ? (
        <Loading />
      ) : query.isError && !query.data ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : query.data!.staff.length === 0 ? (
        <EmptyState title="Nobody here yet" body="Sign up, or use a code from your admin." />
      ) : (
        <View accessibilityRole="radiogroup">
          {query.data!.staff.map((person) => (
            <PersonRow key={person.id} person={person} selected={person.id === selectedId} onPress={() => setSelectedId(person.id)} />
          ))}
        </View>
      )}
    </Screen>
  );
}

function PersonRow({ person, selected, onPress }: { person: StaffPublic; selected: boolean; onPress: () => void }) {
  const state = person.locked ? "Locked" : !person.hasPin ? "Needs a code" : null;
  return (
    <Pressable
      testID={`staff-${person.id}`}
      accessibilityRole="radio"
      accessibilityLabel={`${person.name}, ${STAFF_ROLE_LABELS[person.role]}${state ? `, ${state}` : ""}`}
      accessibilityState={{ checked: selected }}
      aria-checked={selected}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: spacing.md, padding: 10, borderRadius: radius.lg, backgroundColor: selected || pressed ? colors.canvas : "transparent" })}
    >
      <Avatar initials={person.initials} color={person.avatarColor} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="subheading">{person.name}</AppText>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <View accessibilityLabel={person.onShift ? "On shift" : "Off shift"} style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: person.onShift ? "#4FA56F" : colors.faint }} />
          <AppText variant="small">
            {STAFF_ROLE_LABELS[person.role]}
            {person.onShift ? "" : " · off shift"}
          </AppText>
        </View>
      </View>
      {state ? (
        <AppText variant="caption" color={person.locked ? colors.danger : colors.muted}>
          {state}
        </AppText>
      ) : null}
      {selected ? <Ionicons name="checkmark-circle" size={28} color={colors.ink} /> : null}
    </Pressable>
  );
}
