/** OWNER: app-access. Create the account first, then show the pre-approval code to pass on. */
import { STAFF_ROLE_LABELS } from "@lance/shared";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { api, describeError, queryClient } from "@/api";
import { routes } from "@/navigation/routes";
import { spacing } from "@/theme";
import { AppText, Avatar, Button, Header, InlineError, Screen } from "@/ui";
import { useGoBack } from "../parts/go-back";
import { IssuedCode } from "../parts/IssuedCode";
import { completePerson, PersonForm, type PersonDraft } from "../parts/PersonForm";
import { selectedHotel, useAdmin } from "./use-admin";

const EMPTY: PersonDraft = { name: "", role: null };

export default function NewStaff() {
  const router = useRouter();
  const back = useGoBack(routes.admin);
  const hotel = selectedHotel(useAdmin())?.name;
  const [draft, setDraft] = useState<PersonDraft>(EMPTY);
  const person = completePerson(draft);
  const create = useMutation({
    mutationFn: () => api("createStaff", { body: person! }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });
  const submit = () => {
    if (person && !create.isPending) create.mutate();
  };

  if (create.data) {
    const { staff } = create.data;
    return (
      <Screen
        testID="new-staff-code"
        scroll
        header={<Header title="Account created" subtitle={hotel} onBack={back} />}
        footer={
          <>
            <Button label="Done" testID="new-staff-done" onPress={() => router.dismissTo(routes.admin)} />
            <Button
              label="Add another person"
              variant="ghost"
              size="small"
              testID="new-staff-another"
              onPress={() => {
                setDraft(EMPTY);
                create.reset();
              }}
            />
          </>
        }
      >
        <View style={{ gap: spacing.xl }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md }}>
            <Avatar initials={staff.initials} color={staff.avatarColor} />
            <View>
              <AppText variant="subheading">{staff.name}</AppText>
              <AppText variant="small">{STAFF_ROLE_LABELS[staff.role]}</AppText>
            </View>
          </View>
          <IssuedCode issued={create.data} />
        </View>
      </Screen>
    );
  }
  return (
    <Screen testID="new-staff" scroll header={<Header title="New staff member" subtitle={hotel} onBack={back} />} footer={<Button label="Create account" testID="new-staff-submit" disabled={!person} loading={create.isPending} onPress={submit} />}>
      <View style={{ gap: spacing.xl }}>
        <AppText variant="small">You'll get a one-time code to give them, so they can start without waiting for you.</AppText>
        <PersonForm draft={draft} onChange={setDraft} onSubmit={submit} nameLabel="Name" />
        <InlineError message={create.isError ? describeError(create.error) : null} />
      </View>
    </Screen>
  );
}
