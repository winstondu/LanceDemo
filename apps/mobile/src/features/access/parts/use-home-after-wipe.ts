import { useRouter } from "expo-router";
import { useEffect, useRef } from "react";
import { routes } from "@/navigation/routes";
import { usePhone } from "@/state/phone";

/**
 * Go back to the first screen when this phone is wiped (the demo was reset, or the server no longer
 * knows it). The session guards already do this for signed-on screens; this covers the signed-out ones.
 */
export function useHomeAfterWipe(): void {
  const router = useRouter();
  const { epoch } = usePhone();
  const seen = useRef(epoch);
  useEffect(() => {
    if (seen.current === epoch) return;
    seen.current = epoch;
    router.dismissTo(routes.home);
  }, [epoch, router]);
}
