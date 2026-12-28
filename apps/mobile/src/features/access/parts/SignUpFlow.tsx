/** Details first, then the request code. Going back from the code keeps what was typed. */
import { useState } from "react";
import { View } from "react-native";
import { spacing } from "@/theme";
import { AppText, Button, Header, Screen } from "@/ui";
import { RequestCode } from "../RequestCode";
import { completePerson, PersonForm, type PersonDetails, type PersonDraft } from "./PersonForm";

export function SignUpFlow({ wantsPhone, title, intro, onBack }: { wantsPhone: boolean; title: string; intro: string; onBack: () => void }) {
  const [draft, setDraft] = useState<PersonDraft>({ name: "", role: null });
  const [submitted, setSubmitted] = useState<PersonDetails | null>(null);
  const person = completePerson(draft);
  if (submitted) return <RequestCode wantsPhone={wantsPhone} person={submitted} onBack={() => setSubmitted(null)} />;
  const submit = () => {
    if (person) setSubmitted(person);
  };
  return (
    <Screen testID="signup-form" scroll header={<Header title={title} onBack={onBack} />} footer={<Button label="Get a request code" testID="signup-submit" disabled={!person} onPress={submit} />}>
      <View style={{ gap: spacing.xl }}>
        <AppText variant="small">{intro}</AppText>
        <PersonForm draft={draft} onChange={setDraft} onSubmit={submit} nameLabel="Your name" />
      </View>
    </Screen>
  );
}
