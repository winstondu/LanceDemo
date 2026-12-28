/** OWNER: app-access. Staff request from an unbound phone: the phone alone, or signing up as well. */
import { useLocalSearchParams } from "expo-router";
import { routes } from "@/navigation/routes";
import { useGoBack } from "./parts/go-back";
import { SignUpFlow } from "./parts/SignUpFlow";
import { RequestCode } from "./RequestCode";

export default function BindRequest() {
  const { signup } = useLocalSearchParams<{ signup?: string }>();
  const back = useGoBack(routes.bind);
  if (signup === "1") {
    return <SignUpFlow wantsPhone title="Sign up" intro="Enter your details. An admin approves you and this phone together, then you create a PIN." onBack={back} />;
  }
  return <RequestCode wantsPhone person={null} onBack={back} />;
}
