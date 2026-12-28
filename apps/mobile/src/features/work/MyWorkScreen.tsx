/** OWNER: app-work. STUB: replace with the real screen. */
import { routes } from "@/navigation/routes";
import { Placeholder } from "@/ui";

export default function MyWorkScreen() {
  return <Placeholder title="My work" owner="app-work" note="Assigned jobs, filters, Done today." links={[{ label: "More", href: routes.more }]} />;
}
