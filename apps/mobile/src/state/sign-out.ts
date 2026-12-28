import { api } from "@/api/client";
import { queryClient } from "@/api/queries";
import { clearSession, getPhone } from "./phone";

/**
 * Sign off: end the session on the server, forget it locally and drop cached hotel data.
 * The navigation guards then return to the first screen. The phone stays bound.
 */
export async function signOut(): Promise<void> {
  if (getPhone().session) {
    try {
      await api("logout");
    } catch {
      // the local sign-out below still happens
    }
  }
  clearSession();
  queryClient.clear();
}
