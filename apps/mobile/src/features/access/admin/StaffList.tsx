/** OWNER: app-access. Everyone at the selected hotel; issue a first sign-on code or a PIN reset code. */
import { Ionicons } from "@expo/vector-icons";
import { STAFF_ROLE_LABELS, type AdminStaff } from "@lance/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { api, describeError, queryClient, queryKeys } from "@/api";
import { routes } from "@/navigation/routes";
import { colors, radius, spacing } from "@/theme";
import { AppText, Avatar, Button, EmptyState, ErrorState, Header, InlineError, Loading, Pill, Screen, Sheet } from "@/ui";
import { firstName, timeLeft } from "../logic";
import { useGoBack } from "../parts/go-back";
import { IssuedCode } from "../parts/IssuedCode";
import { selectedHotel, useAdmin } from "./use-admin";

export default function StaffList() {
  const session = useAdmin();
  const back = useGoBack(routes.admin);
  const propertyId = session?.selectedPropertyId ?? null;
  const query = useQuery({ queryKey: queryKeys.adminStaff(propertyId), queryFn: ({ signal }) => api("adminStaff", { signal }), enabled: propertyId !== null, staleTime: 0, refetchInterval: 15_000 });
  const [openId, setOpenId] = useState<string | null>(null);
  const person = query.data?.staff.find((s) => s.id === openId) ?? null;
  const issue = useMutation({
    mutationFn: (staffId: string) => api("issueStaffCode", { params: { id: staffId } }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.adminStaff(propertyId) }),
  });
  const close = () => {
    setOpenId(null);
    issue.reset();
  };

  return (
    <Screen testID="admin-staff-list" scroll header={<Header title="Staff" subtitle={selectedHotel(session)?.name} onBack={back} />}>
      {query.isPending ? (
        <Loading />
      ) : query.isError && !query.data ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : query.data!.staff.length === 0 ? (
        <EmptyState title="Nobody here yet" />
      ) : (
        query.data!.staff.map((s) => <Row key={s.id} person={s} onPress={() => setOpenId(s.id)} />)
      )}
      <Sheet
        visible={person !== null}
        onClose={close}
        title={person?.name}
        testID="staff-sheet"
        footer={
          person === null ? null : issue.data ? (
            <Button label="Done" testID="staff-code-done" onPress={close} />
          ) : (
            <Button label={person.hasPin ? "Issue a PIN reset code" : "Issue a sign-on code"} testID="issue-code" loading={issue.isPending} onPress={() => issue.mutate(person.id)} />
          )
        }
      >
        {person === null ? null : issue.data ? (
          <IssuedCode issued={issue.data} />
        ) : (
          <View style={{ gap: spacing.md }}>
            <AppText variant="body">{explain(person)}</AppText>
            {person.activeCode ? <AppText variant="small">An earlier code is still unused (expires in {timeLeft(person.activeCode.expiresAt, Date.now())}). A new code replaces it.</AppText> : null}
            <InlineError message={issue.isError ? describeError(issue.error) : null} />
          </View>
        )}
      </Sheet>
    </Screen>
  );
}

function explain(person: AdminStaff): string {
  const name = firstName(person.name);
  if (person.locked) return `${name}'s account is locked after five wrong PINs. A reset code lets them create a new PIN and unlocks it.`;
  if (!person.hasPin) return `${name} hasn't created a PIN yet. A one-time code lets them do that and sign on.`;
  return `If ${name} forgot their PIN, a reset code lets them create a new one. The current PIN keeps working until then.`;
}

function Row({ person, onPress }: { person: AdminStaff; onPress: () => void }) {
  return (
    <Pressable
      testID={`admin-staff-${person.id}`}
      accessibilityRole="button"
      accessibilityLabel={person.name}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: 10, borderRadius: radius.lg, backgroundColor: pressed ? colors.canvas : "transparent" })}
    >
      <Avatar initials={person.initials} color={person.avatarColor} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="subheading">{person.name}</AppText>
        <AppText variant="small">{STAFF_ROLE_LABELS[person.role]}</AppText>
      </View>
      {person.locked ? (
        <Pill label="Locked" bg={colors.dangerBg} fg={colors.danger} />
      ) : !person.hasPin ? (
        <Pill label={person.activeCode ? "Code issued" : "No PIN"} bg={colors.warningBg} fg={colors.warning} />
      ) : person.activeCode ? (
        <Pill label="Code issued" />
      ) : null}
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Pressable>
  );
}
