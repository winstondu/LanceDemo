/** OWNER: app-access. "I have a code": a pre-approval code or a PIN reset code, then create a PIN. */
import { useMutation } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { describeError, queryClient } from "@/api";
import { routes } from "@/navigation/routes";
import { spacing } from "@/theme";
import { AppText, Button, Header, Screen } from "@/ui";
import { formatCodeInput, isCompleteCode } from "./logic";
import { CodeField } from "./parts/CodeField";
import { useGoBack } from "./parts/go-back";
import { codeCheckQuery } from "./use-code-check";

export default function CodeEntry() {
  const { propertyId, code: given } = useLocalSearchParams<{ propertyId: string; code?: string }>();
  const router = useRouter();
  const back = useGoBack(routes.property(propertyId));
  const [code, setCode] = useState(() => (given ? formatCodeInput(given) : ""));
  const check = useMutation({
    mutationFn: () => queryClient.fetchQuery({ ...codeCheckQuery(propertyId, code), staleTime: 0 }),
    onSuccess: () => router.push(routes.createPin(propertyId, code)),
  });
  // A code typed before this phone was bound arrives filled in: check it straight away.
  useEffect(() => {
    if (given && isCompleteCode(given)) check.mutate();
  }, []);
  const submit = () => {
    if (isCompleteCode(code) && !check.isPending) check.mutate();
  };
  return (
    <Screen testID="code-entry" scroll header={<Header title="I have a code" onBack={back} />} footer={<Button label="Continue" testID="code-submit" disabled={!isCompleteCode(code)} loading={check.isPending} onPress={submit} />}>
      <View style={{ gap: spacing.xl }}>
        <AppText variant="small">Enter the code your admin gave you. It lets you create your first PIN, or a new one if you forgot yours.</AppText>
        <CodeField
          label="Your code"
          testID="code-input"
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
