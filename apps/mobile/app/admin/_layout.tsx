/** OWNER: app-access. The in-app admin panel (admin session). Add screens by adding files here. */
import { Stack } from "expo-router";
import { colors } from "@/theme";

export default function Layout() {
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.surface }, animation: "slide_from_right" }} />;
}
