/** OWNER: app-access. STUB: replace with the real screen. */
import { routes } from "@/navigation/routes";
import { Placeholder } from "@/ui";

export default function AdminPanel() {
  return <Placeholder title="Admin" owner="app-access" note="Approve a request, staff and codes, switch hotel, log out." links={[{ label: "Approve a request", href: routes.adminApprove }, { label: "Staff", href: routes.adminStaff }, { label: "New staff member", href: routes.adminNewStaff }]} />;
}
