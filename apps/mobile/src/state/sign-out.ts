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
  // Only the hotel data goes. The first screen is already on its way in and has started asking for
  // this phone's hotels: clearing the whole cache would cut that query loose from its screen, which
  // then showed a spinner until the next poll (15 s).
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "installation" });
}
