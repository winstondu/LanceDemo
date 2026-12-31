import { z } from "zod";

/**
 * Every error response is `{ error: { code, message, values? } }` (ApiErrorBodySchema).
 * `ERROR_CODES[code].status` is the HTTP status the server uses for it.
 * 409 codes are business refusals; `values` carries what the app needs to phrase them
 * (see CantAssignReason and describeCantAssign in assignment.ts).
 */
export const ERROR_CODES = {
  // 400
  VALIDATION: { status: 400, about: "Body, query or path failed its schema. values.issues holds a summary." },
  // 401
  INSTALLATION_REQUIRED: { status: 401, about: "Missing or invalid X-Lance-Installation header." },
  SESSION_REQUIRED: { status: 401, about: "Missing, unknown or expired session token." },
  WRONG_CREDENTIALS: { status: 401, about: "Admin username or password is wrong." },
  WRONG_PIN: { status: 401, about: "values: { attemptsLeft }" },
  ADMIN_CONSOLE_PASSWORD: { status: 401, about: "Admin console password missing or wrong (admin host only)." },
  // 403
  ADMIN_REQUIRED: { status: 403, about: "The endpoint needs an admin session (supervisors are refused)." },
  STAFF_REQUIRED: { status: 403, about: "The endpoint needs a staff session." },
  ROLE_FORBIDDEN: { status: 403, about: "The staff role may not do this. values: { role }" },
  PHONE_NOT_BOUND: { status: 403, about: "This installation is not bound to the hotel." },
  WRONG_PROPERTY: { status: 403, about: "The session belongs to another hotel, or the admin does not manage it." },
  NOT_YOUR_JOB: { status: 403, about: "Only the assignee may start, stop or complete a job." },
  PIN_LOCKED: { status: 403, about: "Five wrong PINs. An admin must issue a reset code." },
  NO_PROPERTY_SELECTED: { status: 403, about: "The admin session has no hotel selected yet." },
  // 404
  NOT_FOUND: { status: 404, about: "No such resource (or it belongs to another hotel)." },
  CODE_INVALID: { status: 404, about: "No open request / unused staff code matches this code." },
  // 409 – access
  CODE_EXPIRED: { status: 409, about: "The code existed but has expired or was replaced." },
  CODE_USED: { status: 409, about: "The one-time code was already used." },
  CODE_REVOKED: { status: 409, about: "An admin revoked the one-time staff code." },
  PIN_NOT_SET: { status: 409, about: "The account has no PIN yet; use a one-time code." },
  PIN_INVALID: { status: 409, about: "A PIN must be exactly 4 digits." },
  REQUEST_CLOSED: { status: 409, about: "The request was cancelled or already decided." },
  REQUESTER_OFFLINE: { status: 409, about: "Approval needs the requester's app to be connected right now." },
  USER_REQUIRES_PHONE: { status: 409, about: "On a combined request the person cannot be approved without the phone." },
  DECISION_MISMATCH: { status: 409, about: "The decision does not match what was requested." },
  PHONE_NOT_BOUND_TO_HOTEL: {
    status: 409,
    about: "A user-only request came from a phone that is not bound to the admin's selected hotel.",
  },
  USERNAME_TAKEN: { status: 409, about: "Reserved." },
  // 409 – assignment (CantAssignReason)
  LIMIT_TIME: { status: 409, about: "values: { workerName, current, max } minutes" },
  LIMIT_ROOMS: { status: 409, about: "values: { workerName, current, max }" },
  LIMIT_CHECKOUTS: { status: 409, about: "values: { workerName, current, max }" },
  LIMIT_FLOORS: { status: 409, about: "values: { workerName, current, max }" },
  NO_MATCHING_WORK: { status: 409, about: "values: { roomNumber, work: 'clean' | 'work_order' }" },
  WORK_IN_PROGRESS: { status: 409, about: "values: { roomNumber, assigneeName, work }" },
  WORK_DONE: { status: 409, about: "values: { roomNumber, work }" },
  ROOM_OUT_OF_ORDER: { status: 409, about: "values: { roomNumber }" },
  WORKER_OFF_SHIFT: { status: 409, about: "values: { workerName, shiftState: 'ended' | 'not_started' | 'none' }" },
  WORKER_NOT_ASSIGNABLE: { status: 409, about: "The chosen person is a supervisor. values: { workerName }" },
  STALE_VERSION: { status: 409, about: "This room just changed. values: { roomNumber }" },
  // 409 – undo
  UNDO_STARTED: { status: 409, about: "The work has started or finished. values: { roomNumber }" },
  UNDO_STALE: { status: 409, about: "The job changed after the event. values: { roomNumber }" },
  UNDO_NOT_UNDOABLE: { status: 409, about: "The event is not an assignment change, or was already undone." },
  // 409 – work
  JOB_WRONG_STATE: { status: 409, about: "values: { state } – e.g. completing a job that is not in progress." },
  ALREADY_WORKING: { status: 409, about: "The worker already has a job in progress. values: { roomNumber }" },
  // 5xx
  NOT_IMPLEMENTED: { status: 501, about: "The route exists in the contract but its stream has not filled it in yet." },
  INTERNAL: { status: 500, about: "Unexpected failure. The message is a plain sentence; the cause is in the Worker's log (and in values.detail on the admin console only)." },
  STORAGE_UNAVAILABLE: {
    status: 503,
    about: "The database is not accepting changes right now (for example the free plan's daily allowance of written rows is used up). Reads still work. values.detail on the admin console only.",
  },
} as const satisfies Record<string, { status: number; about: string }>;

export type ErrorCode = keyof typeof ERROR_CODES;
export const ErrorCodeSchema = z.enum(Object.keys(ERROR_CODES) as [ErrorCode, ...ErrorCode[]]);

export const ErrorValuesSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]));
export type ErrorValues = z.infer<typeof ErrorValuesSchema>;

export const ApiErrorBodySchema = z.object({
  error: z.object({
    code: ErrorCodeSchema,
    /** English fallback text. The app prefers its own wording built from code + values. */
    message: z.string(),
    values: ErrorValuesSchema.optional(),
  }),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBodySchema>;

export function errorStatus(code: ErrorCode): number {
  return ERROR_CODES[code].status;
}

/** Codes that mean "this phone's session is gone": the app drops the token and returns to the first screen. */
export const SESSION_ENDING_CODES: readonly ErrorCode[] = ["SESSION_REQUIRED"];
/** Codes that mean "this installation is unknown" (e.g. after a demo reset): the app registers a new one. */
export const INSTALLATION_ENDING_CODES: readonly ErrorCode[] = ["INSTALLATION_REQUIRED"];
