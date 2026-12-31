/**
 * OWNER: app-access. "I have a code" on a phone that is not bound to any hotel yet.
 *
 * A code from an admin needs no further approval. The server finds the hotel from the code, the
 * person creates a PIN, and creating it binds this phone to that hotel and signs them on. The
 * hotel's admins get a notification, with a way to revoke the phone.
 */
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { describeError, ensureInstallation, queryClient } from "@/api";
import { routes } from "@/navigation/routes";
import { spacing } from "@/theme";
import { AppText, Button, Header, Screen } from "@/ui";
import { isCompleteCode } from "./logic";
import { CodeField } from "./parts/CodeField";
import { useGoBack } from "./parts/go-back";
import { codeCheckQuery } from "./use-code-check";

export default function BindCode() {
  const router = useRouter();
  const back = useGoBack(routes.bind);
  const [code, setCode] = useState("");
  const check = useMutation({
    mutationFn: async () => {
      await ensureInstallation();
      return queryClient.fetchQuery({ ...codeCheckQuery(null, code), staleTime: 0 });
    },
    onSuccess: (found) => {
      // Create your PIN asks again with the hotel; hand it this answer.
      queryClient.setQueryData(codeCheckQuery(found.property.id, code).queryKey, found);
      router.push(routes.createPin(found.property.id, code));
    },
  });
  const submit = () => {
    if (isCompleteCode(code) && !check.isPending) check.mutate();
  };
  return (
    <Screen testID="bind-code-entry" scroll header={<Header title="I have a code" onBack={back} />} footer={<Button label="Continue" testID="bind-code-submit" disabled={!isCompleteCode(code)} loading={check.isPending} onPress={submit} />}>
      <View style={{ gap: spacing.xl }}>
        <AppText variant="small">Enter the code your admin gave you. You'll create your PIN next, and this phone will be set up for your hotel.</AppText>
        <CodeField
          label="Your code"
          testID="bind-code-input"
          value={code}
          onChange={(next) => {
            setCode(next);
            if (check.isError) check.reset();
          }}
          onSubmit={submit}
          error={check.isError ? describeError(check.error) : null}
        />
      </View>
    </Screen>
  );
}
