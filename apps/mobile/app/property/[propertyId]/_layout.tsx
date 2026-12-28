/** OWNER: app-access. Screens under /property/:propertyId. Add screens by adding files here. */
import { Redirect, Stack } from "expo-router";
import { hasStarted } from "@/features/access/parts/launch";
import { useHomeAfterWipe } from "@/features/access/parts/use-home-after-wipe";
import { routes } from "@/navigation/routes";
import { colors } from "@/theme";

export default function Layout() {
  useHomeAfterWipe();
  if (!hasStarted()) return <Redirect href={routes.home} />;
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.surface }, animation: "slide_from_right" }} />;
}
