/** OWNER: app-access. "Bind a new property": staff ask an admin; an admin logs in. */
import { useRouter } from "expo-router";
import { View } from "react-native";
import { routes } from "@/navigation/routes";
import { spacing } from "@/theme";
import { AppText, Header, Screen } from "@/ui";
import { useGoBack } from "./parts/go-back";
import { OptionRow, SectionLabel } from "./parts/OptionRow";

export default function BindChoice() {
  const router = useRouter();
  const back = useGoBack(routes.home);
  return (
    <Screen testID="bind-choice" scroll header={<Header title="Bind a new property" onBack={back} />}>
      <AppText variant="small">This phone can be used with a hotel once an admin approves it, or with a code from your admin.</AppText>
      <SectionLabel>Staff</SectionLabel>
      <View style={{ gap: spacing.md }}>
        <OptionRow icon="phone-portrait-outline" title="Bind this phone" body="You already have an account here." testID="bind-phone" onPress={() => router.push(routes.bindRequest(false))} />
        <OptionRow icon="ticket-outline" title="I have a code" body="Your admin gave you a code. Enter it and create your PIN." testID="bind-code" onPress={() => router.push(routes.bindCode)} />
        <OptionRow icon="person-add-outline" title="Sign up and bind this phone" body="You're new here." testID="bind-signup" onPress={() => router.push(routes.bindRequest(true))} />
      </View>
      <SectionLabel>Admin</SectionLabel>
      <OptionRow icon="key-outline" title="Log in as admin" body="Also binds this phone to your hotel." testID="bind-admin" onPress={() => router.push(routes.bindAdmin)} />
    </Screen>
  );
}
