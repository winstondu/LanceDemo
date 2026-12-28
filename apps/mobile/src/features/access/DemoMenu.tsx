/** OWNER: app-access. STUB: replace with the real screen. */
import { routes } from "@/navigation/routes";
import { Placeholder } from "@/ui";

export default function DemoMenu() {
  return <Placeholder title="Demo menu" owner="app-access" note="Lists the demo sign-ins (GET /api/demo/info) and has the Reset demo button (POST /api/demo/reset)." links={[{ label: "Back to start", href: routes.home }]} />;
}
