/** OWNER: app-access. STUB: replace with the real screen. */
import { routes } from "@/navigation/routes";
import { Placeholder } from "@/ui";

export default function BindChoice() {
  return <Placeholder title="Bind a new property" owner="app-access" note="Staff: bind this phone, or sign up and bind. Admin: log in (also binds the phone)." links={[{ label: "Bind this phone", href: routes.bindRequest(false) }, { label: "Sign up and bind this phone", href: routes.bindRequest(true) }, { label: "Admin", href: routes.bindAdmin }]} />;
}
