/** OWNER: app-work. STUB: replace with the real screen. */
import { routes } from "@/navigation/routes";
import { Placeholder } from "@/ui";

export default function MoreScreen() {
  return <Placeholder title="More" owner="app-work" note="Map (supervisors), sign off, demo menu." links={[{ label: "Map", href: routes.map }, { label: "Demo menu", href: routes.demo }]} />;
}
