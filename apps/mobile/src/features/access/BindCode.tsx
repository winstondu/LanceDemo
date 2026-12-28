/**
 * OWNER: app-access. "I have a code" on a phone that is not bound to any hotel yet.
 *
 * A code approves the person only, never the phone (a leaked code must not let an unknown phone
 * into the hotel). So the code is typed first and kept in memory, the phone is requested and
 * approved by an admin like any other, and then the code is checked and the person creates a PIN.
 * The code cannot be checked before that: an unbound phone has no hotel to check it against.
 */
import { useState } from "react";
import { View } from "react-native";
import { routes } from "@/navigation/routes";
import { spacing } from "@/theme";
import { AppText, Button, Header, Screen } from "@/ui";
import { isCompleteCode } from "./logic";
import { CodeField } from "./parts/CodeField";
import { useGoBack } from "./parts/go-back";
import { RequestCode } from "./RequestCode";

export default function BindCode() {
  const back = useGoBack(routes.bind);
  const [code, setCode] = useState("");
  const [submitted, setSubmitted] = useState(false);
  if (submitted) return <RequestCode wantsPhone person={null} staffCode={code} onBack={() => setSubmitted(false)} />;
  const submit = () => {
    if (isCompleteCode(code)) setSubmitted(true);
  };
  return (
    <Screen testID="bind-code-entry" scroll header={<Header title="I have a code" onBack={back} />} footer={<Button label="Continue" testID="bind-code-submit" disabled={!isCompleteCode(code)} onPress={submit} />}>
      <View style={{ gap: spacing.xl }}>
        <AppText variant="small">Enter the code your admin gave you. This phone isn't set up for a hotel yet, so next you'll show a request code to an admin to approve the phone. Then you create your PIN.</AppText>
        <CodeField label="Your code" testID="bind-code-input" value={code} onChange={setCode} onSubmit={submit} error={null} />
      </View>
    </Screen>
  );
}
