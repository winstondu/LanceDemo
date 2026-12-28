/** OWNER: app-access. "Set up this phone" (frames/01): the admin logs in, then the admin panel asks which hotel to bind. */
import { routes } from "@/navigation/routes";
import { Header } from "@/ui";
import { AdminLoginForm } from "./parts/AdminLoginForm";
import { useGoBack } from "./parts/go-back";

export default function BindAdminLogin() {
  const back = useGoBack(routes.bind);
  return (
    <AdminLoginForm
      header={<Header title="Set up this phone" onBack={back} />}
      intro="A hotel admin signs in to bind this phone to the property. Staff sign on with a PIN afterwards."
      note="The password is not stored on this phone."
      submitLabel="Set up phone"
    />
  );
}
