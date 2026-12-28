/** Admin username and password (frames/01-set-up-phone.png), for an unbound phone and for a bound hotel. */
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import type { ComponentRef } from "react";
import { type TextInput, View } from "react-native";
import { api, describeError } from "@/api";
import { routes } from "@/navigation/routes";
import { setAdminSession } from "@/state/phone";
import { spacing } from "@/theme";
import { AppText, Button, InlineError, Screen, TextField } from "@/ui";

export function AdminLoginForm({ header, intro, note, submitLabel, propertyId }: { header: React.ReactNode; intro: string; note?: string; submitLabel: string; propertyId?: string }) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const passwordField = useRef<ComponentRef<typeof TextInput>>(null);
  const login = useMutation({
    mutationFn: () => api("adminLogin", { body: { username: username.trim(), password, propertyId } }),
    onSuccess: (response) => {
      setAdminSession(response);
      router.replace(routes.home);
    },
    onError: () => setPassword(""),
  });
  const ready = username.trim() !== "" && password !== "";
  const submit = () => {
    if (ready && !login.isPending) login.mutate();
  };
  return (
    <Screen
      testID="admin-login"
      header={header}
      scroll
      footer={<Button label={submitLabel} testID="admin-login-submit" onPress={submit} disabled={!ready} loading={login.isPending} />}
    >
      <View style={{ gap: spacing.xl }}>
        <AppText variant="small">{intro}</AppText>
        <TextField
          label="Admin username"
          testID="admin-username"
          value={username}
          onChangeText={setUsername}
          onSubmitEditing={() => passwordField.current?.focus()}
          submitBehavior="submit"
          inputMode="email"
          autoCapitalize="none"
          autoComplete="off"
          autoCorrect={false}
          spellCheck={false}
          autoFocus
        />
        <TextField ref={passwordField} label="Password" testID="admin-password" value={password} onChangeText={setPassword} onSubmitEditing={submit} secureTextEntry autoCapitalize="none" autoComplete="off" />
        <InlineError message={login.isError ? describeError(login.error) : null} />
        {note ? <AppText variant="small">{note}</AppText> : null}
      </View>
    </Screen>
  );
}
