import type { AdminCode, AdminNotification, AdminProperty } from "@lance/shared";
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

// ───────────── notifications: phones a staff code set up ─────────────

/**
 * A code from an admin needs no approval, so the admin is told afterwards (the bell) and answers
 * with Ok or Revoke. An admin session has no live socket, so the list is asked for every few
 * seconds while the panel or the list is open.
 */
export function useAdminNotifications(propertyId: string | null) {
  return useQuery({
    queryKey: queryKeys.adminNotifications(propertyId),
    queryFn: async () => (await api("adminNotifications")).notifications,
    enabled: propertyId !== null,
    refetchInterval: 5_000,
    staleTime: 0,
  });
}

const putNotification = (propertyId: string | null, notification: AdminNotification) =>
  queryClient.setQueryData<AdminNotification[]>(queryKeys.adminNotifications(propertyId), (list) => list?.map((n) => (n.id === notification.id ? notification : n)));

/** After a phone was unbound: the hotel list of this phone may have changed, and so has what a code can still undo. */
function afterUnbind(propertyId: string | null): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.adminProperties });
  void queryClient.invalidateQueries({ queryKey: ["installation"] });
  void queryClient.invalidateQueries({ queryKey: queryKeys.adminCodes(propertyId) });
}

export function useRevokeNotification(propertyId: string | null) {
  return useMutation({
    mutationFn: (id: string) => api("revokeAdminNotification", { params: { id } }),
    onSuccess: ({ notification }) => {
      putNotification(propertyId, notification);
      afterUnbind(propertyId);
    },
  });
}

/** "Ok": seen and fine. Kept on the server, so it holds for every admin, phone and login. */
export function useAcknowledgeNotification(propertyId: string | null) {
  return useMutation({
    mutationFn: (id: string) => api("acknowledgeAdminNotification", { params: { id } }),
    onSuccess: ({ notification }) => putNotification(propertyId, notification),
  });
}

// ───────────── review codes ─────────────

export function useAdminCodes(propertyId: string | null) {
  return useQuery({
    queryKey: queryKeys.adminCodes(propertyId),
    queryFn: async () => (await api("adminCodes")).codes,
    enabled: propertyId !== null,
    refetchInterval: 15_000,
    staleTime: 0,
  });
}

export function useRevokeCode(propertyId: string | null) {
  return useMutation({
    mutationFn: (id: string) => api("revokeAdminCode", { params: { id } }),
    onSuccess: ({ code }) => {
      queryClient.setQueryData<AdminCode[]>(queryKeys.adminCodes(propertyId), (list) => list?.map((c) => (c.id === code.id ? code : c)));
      // revoking a used code may have unbound a phone and removed a PIN
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminNotifications(propertyId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminStaff(propertyId) });
      afterUnbind(propertyId);
    },
  });
}
