/**
 * A handle for browser tests and demos: `window.__lance`. It only reads and changes this tab's
 * in-memory state; nothing here talks to storage.
 *
 *   __lance.phone()               the PhoneState (installation, session)
 *   __lance.dropLive()            drop the hotel live socket as a network failure would (it reconnects)
 *   __lance.setStaffSession(...)  / setAdminSession(...) / clearSession() / resetPhone()
 */
import { currentLiveClient } from "@/api/live-hooks";
import { queryClient } from "@/api/queries";
import { clearSession, getPhone, resetPhone, setAdminSession, setStaffSession } from "./phone";

export function installDebugHandle(): void {
  if (typeof window === "undefined") return;
  (window as unknown as { __lance: unknown }).__lance = {
    phone: getPhone,
    dropLive: () => currentLiveClient()?.simulateDrop(),
    liveStatus: () => currentLiveClient()?.status ?? "closed",
    setStaffSession,
    setAdminSession,
    clearSession,
    resetPhone,
    queryClient,
  };
}
