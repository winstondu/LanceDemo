/** OWNER: app-work. Messaging is out of scope; the tab stays where the original has it. */
import { View } from "react-native";
import { EmptyState, Header, Screen } from "@/ui";
import { FocusedBannerSlot } from "./parts";

export default function MessagesScreen() {
  return (
    <Screen
      testID="messages-screen"
      header={
        <>
          <Header title="Messages" />
          <FocusedBannerSlot />
        </>
      }
    >
      <View style={{ flex: 1, justifyContent: "center" }}>
        <EmptyState title="No messages here" body="Messaging isn't part of this prototype. Notes on a room or work order are shared with everyone at the hotel." />
      </View>
    </Screen>
  );
}
