/** OWNER: app-access. Admin login for a hotel already bound to this phone: the session starts with it selected. */
import { useLocalSearchParams, useRouter } from "expo-router";
import { View } from "react-native";
import { routes } from "@/navigation/routes";
import { Header } from "@/ui";
import { AdminLoginForm } from "./parts/AdminLoginForm";
import { StaffOrAdmin } from "./parts/StaffOrAdmin";
import { usePropertyStaff } from "./use-property-staff";

export default function PropertyAdminLogin() {
  const { propertyId } = useLocalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const hotel = usePropertyStaff(propertyId).data?.property.name;
  return (
    <AdminLoginForm
      propertyId={propertyId}
      header={
        <View>
          <Header title="Admin login" subtitle={hotel} onBack={() => router.dismissTo(routes.home)} />
          <StaffOrAdmin value="admin" onChange={() => router.replace(routes.property(propertyId))} />
        </View>
      }
      intro="Approve requests, add staff and issue codes."
      submitLabel="Log in"
    />
  );
}
