/**
 * OWNER: app-work. The signed-on staff tabs: Messages · My work · More (see frames/04 and 15).
 * What is inside My work and More depends on the role. The Activity screen lives here too, as a
 * screen without a tab button, so the tab bar stays visible.
 */
import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useLiveMessage } from "@/api/live-hooks";
import { useSession } from "@/state/phone";
import { colors } from "@/theme";
import { showBanner } from "@/ui";
import { assignmentNotice } from "./logic";

const icon = (outline: keyof typeof Ionicons.glyphMap, solid: keyof typeof Ionicons.glyphMap) =>
  function TabIcon({ focused, color }: { focused: boolean; color: unknown }) {
    return <Ionicons name={focused ? solid : outline} size={24} color={color as string} />;
  };

/** Tells the person when a supervisor changes their list, wherever they are in the app. */
function useAssignmentNotices(): void {
  const session = useSession();
  const staffId = session?.kind === "staff" ? session.staff.id : null;
  useLiveMessage("board.delta", ({ activity }) => {
    const notice = activity && staffId ? assignmentNotice(activity, staffId) : null;
    if (notice) showBanner(notice);
  });
}

export default function StaffTabsLayout() {
  useAssignmentNotices();
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.ink,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { height: 76, paddingTop: 8, paddingBottom: 10, borderTopColor: colors.line, backgroundColor: colors.surface },
        tabBarLabelStyle: { fontSize: 13, lineHeight: 18, fontWeight: "600" },
        sceneStyle: { backgroundColor: colors.surface },
      }}
    >
      <Tabs.Screen name="messages" options={{ title: "Messages", tabBarButtonTestID: "tab-messages", tabBarIcon: icon("chatbubble-outline", "chatbubble") }} />
      <Tabs.Screen name="work" options={{ title: "My work", tabBarButtonTestID: "tab-work", tabBarIcon: icon("checkbox-outline", "checkbox") }} />
      <Tabs.Screen name="more" options={{ title: "More", tabBarButtonTestID: "tab-more", tabBarIcon: icon("ellipsis-horizontal", "ellipsis-horizontal") }} />
      <Tabs.Screen name="activity" options={{ title: "Activity", href: null }} />
    </Tabs>
  );
}
