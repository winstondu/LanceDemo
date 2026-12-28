/** OWNER: foundation. Unknown paths (and inner screens after a reload, when the phone is new) go to the first screen. */
import { Redirect } from "expo-router";
import { routes } from "@/navigation/routes";

export default function NotFound() {
  return <Redirect href={routes.home} />;
}
