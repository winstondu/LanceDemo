/**
 * The phone's identity and who is signed on, in memory only (see storage.ts).
 *
 *   installation  this tab's registration with the server; created on launch, re-created after a demo reset
 *   session       null (first screens), a staff session, or an admin session
 *
 * Read with the hooks (usePhone, useSession, useStaffSession, useAdminSession); change with the
 * functions below. Sign-on screens call setStaffSession / setAdminSession with the API response.
 */
import type { AdminProperty, AdminSelf, Property, Session, StaffSelf } from "@lance/shared";
import { useSyncExternalStore } from "react";
import { storage } from "./storage";

export interface Installation {
  installationId: string;
  secret: string;
}
export interface StaffSession {
  kind: "staff";
  token: string;
  expiresAt: number;
  staff: StaffSelf;
  property: Property;
}
export interface AdminSession {
  kind: "admin";
  token: string;
  expiresAt: number;
  admin: AdminSelf;
  properties: AdminProperty[];
  selectedPropertyId: string | null;
}
export type PhoneSession = StaffSession | AdminSession;

export interface PhoneState {
  installation: Installation | null;
  session: PhoneSession | null;
  /** Bumped whenever the phone is wiped (demo reset, unknown installation). Useful as a React key. */
  epoch: number;
  /** Why registering this phone with the server failed, if it did. Cleared on success. */
  registrationError: string | null;
}

const KEY = "lance.phone";
let state: PhoneState = load();
const listeners = new Set<() => void>();

function load(): PhoneState {
  const raw = storage.get(KEY);
  if (raw) {
    try {
      return JSON.parse(raw) as PhoneState;
    } catch {
      // fall through to a fresh phone
    }
  }
  return { installation: null, session: null, epoch: 0, registrationError: null };
}

function commit(next: PhoneState): void {
  state = next;
  storage.set(KEY, JSON.stringify(next));
  for (const listener of [...listeners]) listener();
}

export function getPhone(): PhoneState {
  return state;
}
export function subscribePhone(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setInstallation(installation: Installation): void {
  commit({ ...state, installation, registrationError: null });
}
export function setRegistrationError(message: string | null): void {
  if (state.registrationError === message) return;
  commit({ ...state, registrationError: message });
}

export function setStaffSession(input: { session: Session; staff: StaffSelf; property: Property }): void {
  commit({
    ...state,
    session: { kind: "staff", token: input.session.token, expiresAt: input.session.expiresAt, staff: input.staff, property: input.property },
  });
}

export function setAdminSession(input: {
  session: Session;
  admin: AdminSelf;
  properties: AdminProperty[];
  selectedPropertyId: string | null;
}): void {
  commit({
    ...state,
    session: {
      kind: "admin",
      token: input.session.token,
      expiresAt: input.session.expiresAt,
      admin: input.admin,
      properties: input.properties,
      selectedPropertyId: input.selectedPropertyId,
    },
  });
}

/** Update the admin session after choosing / binding a hotel. */
export function updateAdminSession(patch: Partial<Pick<AdminSession, "properties" | "selectedPropertyId">>): void {
  if (state.session?.kind !== "admin") return;
  commit({ ...state, session: { ...state.session, ...patch } });
}

/** Forget the session locally (the navigation guards then show the first screen). Does not call the server. */
export function clearSession(): void {
  if (state.session === null) return;
  commit({ ...state, session: null });
}

/** Forget everything: session and installation. The root layout registers a new installation right away. */
export function resetPhone(): void {
  commit({ installation: null, session: null, epoch: state.epoch + 1, registrationError: null });
}

// ───────────── hooks ─────────────

export function usePhone(): PhoneState {
  return useSyncExternalStore(subscribePhone, getPhone, getPhone);
}
export function useInstallation(): Installation | null {
  return usePhone().installation;
}
export function useSession(): PhoneSession | null {
  return usePhone().session;
}
/** The staff session. Throws when used outside the signed-on staff screens. */
export function useStaffSession(): StaffSession {
  const session = useSession();
  if (session?.kind !== "staff") throw new Error("useStaffSession used without a staff session");
  return session;
}
/** The admin session. Throws when used outside the admin panel. */
export function useAdminSession(): AdminSession {
  const session = useSession();
  if (session?.kind !== "admin") throw new Error("useAdminSession used without an admin session");
  return session;
}
