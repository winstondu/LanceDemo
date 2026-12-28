/** OWNER: app-access. Pure rules behind the access screens (no React, no network), so they can be tested. */
import type { AccessRequestReview, AccessRequestState, Decision, StaffRole } from "@lance/shared";

// ───────────── codes ─────────────

const CODE_LENGTH = 8;

/** Upper case letters and digits only: the server's canonical form of any code. */
export function canonicalCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Tidy a code while it is typed: "k7m29q" → "K7M2-9Q". Extra characters are dropped. */
export function formatCodeInput(input: string): string {
  const code = canonicalCode(input).slice(0, CODE_LENGTH);
  return code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}

export function isCompleteCode(input: string): boolean {
  return canonicalCode(input).length === CODE_LENGTH;
}

/** The request code in a scanned QR, or null when the QR is something else (a link, a Wi-Fi code …). */
export function codeFromQr(data: string): string | null {
  const text = data.trim();
  return /^[A-Za-z0-9]{4}[- ]?[A-Za-z0-9]{4}$/.test(text) ? formatCodeInput(text) : null;
}

// ───────────── times ─────────────

/** "9:41" until `at`; never negative. */
export function countdown(at: number, now: number): string {
  const seconds = Math.max(0, Math.ceil((at - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** "7 days", "1 day", "5 hours", "less than an hour". */
export function timeLeft(at: number, now: number): string {
  const hours = (at - now) / 3_600_000;
  if (hours < 1) return "less than an hour";
  if (hours < 23.5) return `${Math.round(hours)} ${Math.round(hours) === 1 ? "hour" : "hours"}`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}`;
}

// ───────────── PIN entry ─────────────

export const PIN_LENGTH = 4;

/** The PIN after pressing a digit or "back". Digits beyond the fourth are ignored. */
export function pressPinKey(pin: string, key: string): string {
  if (key === "back") return pin.slice(0, -1);
  if (!/^\d$/.test(key) || pin.length >= PIN_LENGTH) return pin;
  return pin + key;
}

// ───────────── the requester's side ─────────────

export type RequestOutcome =
  /** The person was approved: go on to creating a PIN. */
  | { kind: "create-pin"; propertyId: string; setupCode: string }
  /** A phone-only request was approved. */
  | { kind: "phone-approved"; propertyId: string; hotel: string }
  /** A combined request where only the phone was approved. */
  | { kind: "person-rejected"; propertyId: string; hotel: string }
  | { kind: "rejected" };

/** What a decided request means for the person holding the phone. Null while it is not decided. */
export function requestOutcome(state: AccessRequestState): RequestOutcome | null {
  if (state.status !== "decided") return null;
  if (state.userDecision === "approved" && state.property && state.setupCode) {
    return { kind: "create-pin", propertyId: state.property.id, setupCode: state.setupCode };
  }
  if (state.phoneDecision === "approved" && state.property) {
    return { kind: state.wantsUser ? "person-rejected" : "phone-approved", propertyId: state.property.id, hotel: state.property.name };
  }
  return { kind: "rejected" };
}

// ───────────── the admin's side ─────────────

export interface ReviewChoice {
  id: "approve" | "approve-phone" | "reject";
  label: string;
  decision: { phone: Decision | null; user: Decision | null };
}

/**
 * The decisions an admin may take. A combined request can be approved, rejected, or approved for
 * the phone only; approving only the person is never offered.
 */
export function reviewChoices(review: Pick<AccessRequestReview, "wantsPhone" | "wantsUser">): ReviewChoice[] {
  const { wantsPhone, wantsUser } = review;
  const all = (value: Decision) => ({ phone: wantsPhone ? value : null, user: wantsUser ? value : null });
  if (wantsPhone && wantsUser) {
    return [
      { id: "approve", label: "Approve both", decision: all("approved") },
      { id: "approve-phone", label: "Approve only the phone", decision: { phone: "approved", user: "rejected" } },
      { id: "reject", label: "Reject both", decision: all("rejected") },
    ];
  }
  return [
    { id: "approve", label: "Approve", decision: all("approved") },
    { id: "reject", label: "Reject", decision: all("rejected") },
  ];
}

/** One sentence for the admin after deciding. */
export function decisionSummary(input: { phoneDecision: Decision | null; userDecision: Decision | null; hotel: string; person: string | null }): { title: string; body?: string } {
  const { phoneDecision, userDecision, hotel, person } = input;
  const who = person ?? "The person";
  if (userDecision === "approved") {
    return { title: `${who} approved`, body: phoneDecision === "approved" ? `Their phone is set up for ${hotel}. They're creating a PIN now.` : "They're creating a PIN now." };
  }
  if (phoneDecision === "approved") return { title: `Phone approved for ${hotel}`, body: userDecision === "rejected" ? `${who} was not approved.` : undefined };
  return { title: "Request rejected" };
}

export const ROLE_HINTS: Record<StaffRole, string> = {
  housekeeper: "Cleans rooms",
  supervisor: "Runs the floor and assigns work",
  maintenance: "Takes work orders",
};

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}
