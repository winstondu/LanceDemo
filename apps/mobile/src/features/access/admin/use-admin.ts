import type { AdminProperty } from "@lance/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { api, queryClient, queryKeys } from "@/api";
import { getPhone, updateAdminSession, usePhone, type AdminSession } from "@/state/phone";
import { showBanner } from "@/ui";

/** The admin session, or null for the moment between logging out and the guard leaving the screen. */
export function useAdmin(): AdminSession | null {
  const session = usePhone().session;
  return session?.kind === "admin" ? session : null;
}

/** The hotel currently selected in the admin's app. */
export function selectedHotel(session: AdminSession | null): AdminProperty | null {
  return session?.properties.find((p) => p.id === session.selectedPropertyId) ?? null;
}

/**
 * Keeps the list of managed hotels (and "bound to this phone") current. An admin session has no
 * live socket, so the poll is also how the panel notices a demo reset or an ended session.
 */
export function useAdminProperties() {
  return useQuery({
    queryKey: queryKeys.adminProperties,
    queryFn: async () => {
      const response = await api("adminProperties");
      updateAdminSession(response);
      return response;
    },
    refetchInterval: 15_000,
    staleTime: 0,
  });
}

/** Bind this phone to a hotel (which also selects it), or only switch the panel to it. */
export function useChooseHotel(onDone?: () => void) {
  return useMutation({
    mutationFn: ({ propertyId, bind }: { propertyId: string; bind: boolean }) => (bind ? api("adminBindProperty", { params: { id: propertyId } }) : api("adminSelectProperty", { params: { id: propertyId } })),
    onSuccess: (response, { bind }) => {
      const session = getPhone().session;
      if (session?.kind !== "admin") return;
      updateAdminSession({
        selectedPropertyId: response.selectedPropertyId,
        properties: session.properties.map((p) => (p.id === response.property.id ? { ...p, boundToThisPhone: response.boundToThisPhone } : p)),
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminProperties });
      void queryClient.invalidateQueries({ queryKey: ["installation"] });
      if (bind) showBanner({ title: `This phone is set up for ${response.property.name}`, tone: "success" });
      onDone?.();
    },
  });
}

// ───────────── a review the admin left without deciding ─────────────

/**
 * Once opened, a request waits for a decision and its code is no longer on the requester's screen.
 * The code is remembered (in memory) so the admin can come back to it from the panel.
 */
interface OpenReview {
  code: string;
  token: string;
  label: string;
}
let openReview: OpenReview | null = null;
const listeners = new Set<() => void>();
export function setOpenReview(next: Omit<OpenReview, "token"> | null): void {
  const token = getPhone().session?.token;
  openReview = next && token ? { ...next, token } : null;
  for (const listener of [...listeners]) listener();
}
export function useOpenReview(): OpenReview | null {
  const review = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => openReview,
    () => openReview,
  );
  const token = usePhone().session?.token;
  return review?.token === token ? review : null;
}
