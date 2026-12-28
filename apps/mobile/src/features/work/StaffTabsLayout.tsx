/**
 * OWNER: app-work. The signed-on staff tabs: Messages · My work · More (see frames/04 and 15).
 * Working baseline from the foundation; restyle freely.
 */
import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { colors } from "@/theme";

export default function StaffTabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.ink,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { height: 72, paddingTop: 8, paddingBottom: 10, borderTopColor: colors.line, backgroundColor: colors.surface },
        tabBarLabelStyle: { fontSize: 13, fontWeight: "600" },
        sceneStyle: { backgroundColor: colors.surface },
      }}
    >
      <Tabs.Screen name="messages" options={{ title: "Messages", tabBarButtonTestID: "tab-messages", tabBarIcon: ({ color }) => <Ionicons name="chatbubble-outline" size={24} color={color as string} /> }} />
      <Tabs.Screen name="work" options={{ title: "My work", tabBarButtonTestID: "tab-work", tabBarIcon: ({ color }) => <Ionicons name="checkbox-outline" size={24} color={color as string} /> }} />
      <Tabs.Screen name="more" options={{ title: "More", tabBarButtonTestID: "tab-more", tabBarIcon: ({ color }) => <Ionicons name="ellipsis-horizontal" size={24} color={color as string} /> }} />
    </Tabs>
  );
}
