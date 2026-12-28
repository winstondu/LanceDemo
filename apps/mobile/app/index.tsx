/** OWNER: foundation. "/" dispatches by session: staff → My work, admin → admin panel, nobody → the first screen. */
import { Redirect } from "expo-router";
import FirstScreen from "@/features/access/FirstScreen";
import { routes } from "@/navigation/routes";
import { useSession } from "@/state/phone";

export default function Index() {
  const session = useSession();
  if (session?.kind === "staff") return <Redirect href={routes.work} />;
  if (session?.kind === "admin") return <Redirect href={routes.admin} />;
  return <FirstScreen />;
}
