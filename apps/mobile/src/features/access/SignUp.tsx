/** OWNER: app-access. Sign up on a phone that is already bound: a request for a person only. */
import { routes } from "@/navigation/routes";
import { useLocalSearchParams } from "expo-router";
import { useGoBack } from "./parts/go-back";
import { SignUpFlow } from "./parts/SignUpFlow";

export default function SignUp() {
  const { propertyId } = useLocalSearchParams<{ propertyId: string }>();
  const back = useGoBack(routes.property(propertyId));
  return <SignUpFlow wantsPhone={false} title="Sign up" intro="Enter your details. An admin checks them, then you create a PIN." onBack={back} />;
}
