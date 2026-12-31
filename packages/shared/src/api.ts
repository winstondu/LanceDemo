import { z } from "zod";
import {
  AccessRequestReviewSchema,
  AccessRequestStateSchema,
  ActivityEventSchema,
  AdminSelfSchema,
  AdminStaffSchema,
  BoardRoomSchema,
  BoardTotalsSchema,
  BoardWorkerSchema,
  DateStringSchema,
  FloorPlanSchema,
  FloorSchema,
  IdSchema,
  JobSchema,
  NoteSchema,
  PropertySchema,
  PropertySummarySchema,
  RoomSchema,
  StaffPublicSchema,
  StaffSelfSchema,
  TimestampSchema,
} from "./entities";
import { DecisionSchema, StaffCodePurposeSchema, StaffRoleSchema } from "./enums";

/**
 * The REST surface. All paths are relative to API_PREFIX ("/api").
 * `endpoints` below is the single table both sides use: the server validates with
 * `.body` / `.response`, the app's client calls through it.
 *
 * Headers (see docs/CONTRACT.md):
 *   X-Lance-Installation: <installationId>.<secret>     every call except auth "none"
 *   Authorization: Bearer <sessionToken>                every call with a session auth level
 */
export const API_PREFIX = "/api";
export const HEADER_INSTALLATION = "X-Lance-Installation";
export const HEADER_AUTHORIZATION = "Authorization";

/** PIN: exactly four digits. */
export const PinSchema = z.string().regex(/^\d{4}$/);
/** Codes are shown in groups ("K7M2-9QXP"); the server ignores case, spaces and dashes. */
export const CodeInputSchema = z.string().trim().min(4).max(32);
export const RequestIdSchema = z.string().min(8).max(64);
const NameSchema = z.string().trim().min(1).max(60);
const Empty = z.object({});

// ───────────── installation ─────────────

export const CreateInstallationBody = z.object({
  /** Free text to recognise the phone in admin views, e.g. "Chrome on macOS". */
  label: z.string().trim().max(80).optional(),
});
export const CreateInstallationResponse = z.object({
  installationId: IdSchema,
  /** Returned once. Kept in JavaScript memory only. */
  secret: z.string(),
});

export const InstallationPropertiesResponse = z.object({ properties: z.array(PropertySummarySchema) });
export const PropertyStaffResponse = z.object({
  property: PropertySummarySchema,
  staff: z.array(StaffPublicSchema),
});

// ───────────── sign-on ─────────────

export const SessionSchema = z.object({
  /** Opaque. Sent as `Authorization: Bearer <token>` and in the live socket's first message. */
  token: z.string(),
  expiresAt: TimestampSchema,
});

export const AdminLoginBody = z.object({
  username: z.string().trim().min(1).max(120),
  password: z.string().min(1).max(200),
  /**
   * Given when logging in from a hotel already bound to this phone ("Choose a bound property → Admin"):
   * the session starts with that hotel selected. Omitted from "Bind a new property → Admin".
   */
  propertyId: IdSchema.optional(),
});
export const AdminPropertySchema = PropertySummarySchema.extend({
  /** This phone is already bound to the hotel. */
  boundToThisPhone: z.boolean(),
});
export const AdminLoginResponse = z.object({
  session: SessionSchema,
  admin: AdminSelfSchema,
  /** Hotels this admin manages. */
  properties: z.array(AdminPropertySchema),
  selectedPropertyId: IdSchema.nullable(),
});

export const PinLoginBody = z.object({ propertyId: IdSchema, staffId: IdSchema, pin: PinSchema });
export const StaffLoginResponse = z.object({
  session: SessionSchema,
  staff: StaffSelfSchema,
  property: PropertySchema,
});

/**
 * Check a one-time code ("I have a code") before asking for a new PIN. Does not consume it and
 * never binds the phone. The phone does not have to be bound: without `propertyId` the hotel is
 * found from the code. With `propertyId` (the hotel screen the person is on) a code of another
 * hotel is reported as invalid.
 */
export const CodeCheckBody = z.object({ propertyId: IdSchema.optional(), code: CodeInputSchema });
export const CodeCheckResponse = z.object({
  staff: z.object({ id: IdSchema, name: z.string(), role: StaffRoleSchema }),
  purpose: StaffCodePurposeSchema,
  /** The hotel the code belongs to. */
  property: PropertySummarySchema,
  /** Whether this phone is already bound to that hotel. When false, creating the PIN binds it. */
  phoneBound: z.boolean(),
});

/**
 * Create (or replace) the PIN with a one-time code, consume the code, unlock the account and sign
 * on. A code given by an admin needs no further approval: if this phone is not bound to the code's
 * hotel yet, it is bound now, and the hotel's admins get a notification they can revoke.
 * `propertyId` is optional and only restricts the code to that hotel, as in the check.
 */
export const PinCreateBody = z.object({ propertyId: IdSchema.optional(), code: CodeInputSchema, pin: PinSchema });

/** Something an admin is told about, not asked to approve. Today: a phone that a staff code set up. */
export const AdminNotificationSchema = z.object({
  /** The phone's installation id; unique per hotel. */
  id: IdSchema,
  kind: z.literal("phone_bound_by_code"),
  staff: z.object({ id: IdSchema, name: z.string(), role: StaffRoleSchema }),
  /** Ready-to-show sentence, e.g. "Nora Quist set up a new phone with their code". */
  message: z.string(),
  phoneLabel: z.string().nullable(),
  /** When the phone was bound. */
  at: TimestampSchema,
  /** Set once an admin revoked the phone (or it was unbound some other way). */
  revokedAt: TimestampSchema.nullable(),
  /** Set once an admin answered "Ok". Stored on the server, so it holds for every admin and login. */
  acknowledgedAt: TimestampSchema.nullable(),
});
export type AdminNotification = z.infer<typeof AdminNotificationSchema>;
export const AdminNotificationsResponse = z.object({ notifications: z.array(AdminNotificationSchema) });
export const RevokeAdminNotificationResponse = z.object({ notification: AdminNotificationSchema });
export const AcknowledgeAdminNotificationResponse = z.object({ notification: AdminNotificationSchema });
/** A notification still asks for the admin's attention until it is answered with Ok or Revoke. */
export function isOpenNotification(n: Pick<AdminNotification, "revokedAt" | "acknowledgedAt">): boolean {
  return n.revokedAt === null && n.acknowledgedAt === null;
}

/**
 * One staff code as the admin reviews it ("Review codes"). The code itself is never shown: only
 * its hash is stored. `state`: revoked wins over used, used over expired.
 */
export const AdminCodeStateSchema = z.enum(["unused", "used", "expired", "revoked"]);
export type AdminCodeState = z.infer<typeof AdminCodeStateSchema>;
export const AdminCodeSchema = z.object({
  id: IdSchema,
  staff: z.object({ id: IdSchema, name: z.string(), role: StaffRoleSchema }),
  purpose: StaffCodePurposeSchema,
  state: AdminCodeStateSchema,
  issuedAt: TimestampSchema,
  /** The issuing admin's name, when known. */
  issuedBy: z.string().nullable(),
  expiresAt: TimestampSchema,
  usedAt: TimestampSchema.nullable(),
  revokedAt: TimestampSchema.nullable(),
  /** The code set up a new phone when it was used. */
  boundPhone: z.boolean(),
  /** ...and that phone is still bound to the hotel by this code, so revoking the code unbinds it. */
  phoneStillBound: z.boolean(),
  /** The person's PIN is still the one this code created, so revoking the code removes it. */
  pinFromThisCode: z.boolean(),
  /** Unused (and not expired) or used, and not revoked yet. */
  canRevoke: z.boolean(),
});
export type AdminCode = z.infer<typeof AdminCodeSchema>;
export const AdminCodesResponse = z.object({ codes: z.array(AdminCodeSchema) });
export const RevokeAdminCodeResponse = z.object({ code: AdminCodeSchema });

export const MeResponse = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("staff"), staff: StaffSelfSchema, property: PropertySchema }),
  z.object({
    kind: z.literal("admin"),
    admin: AdminSelfSchema,
    properties: z.array(AdminPropertySchema),
    selectedPropertyId: IdSchema.nullable(),
  }),
]);

// ───────────── access requests ─────────────

export const CreateAccessRequestBody = z
  .object({
    wantsPhone: z.boolean(),
    wantsUser: z.boolean(),
    /** Required when wantsUser. */
    name: NameSchema.optional(),
    role: StaffRoleSchema.optional(),
  })
  .refine((b) => b.wantsPhone || b.wantsUser, { message: "A request must ask for a phone, a user, or both." })
  .refine((b) => !b.wantsUser || (b.name !== undefined && b.role !== undefined), {
    message: "name and role are required when wantsUser is true.",
  });
export const CreateAccessRequestResponse = z.object({
  /** Held in memory only; authenticates the live socket (and reconnects). */
  connectSecret: z.string(),
  state: AccessRequestStateSchema,
});

export const ResolveAccessRequestBody = z.object({ code: CodeInputSchema });
export const ResolveAccessRequestResponse = z.object({ review: AccessRequestReviewSchema });

export const DecideAccessRequestBody = z.object({
  /** Required exactly when the request wants a phone. */
  phone: DecisionSchema.nullable(),
  /** Required exactly when the request wants a user. "approved" needs phone "approved" on a combined request. */
  user: DecisionSchema.nullable(),
});
export const DecideAccessRequestResponse = z.object({
  requestId: IdSchema,
  phoneDecision: DecisionSchema.nullable(),
  userDecision: DecisionSchema.nullable(),
  property: PropertySummarySchema,
  /** The account that was created, when the person was approved. It has no PIN yet. */
  staff: StaffPublicSchema.nullable(),
});

// ───────────── in-app admin panel ─────────────

export const AdminPropertiesResponse = z.object({
  properties: z.array(AdminPropertySchema),
  selectedPropertyId: IdSchema.nullable(),
});
export const AdminSelectPropertyResponse = z.object({
  property: PropertySummarySchema,
  selectedPropertyId: IdSchema,
  boundToThisPhone: z.boolean(),
});
export const AdminStaffResponse = z.object({ property: PropertySummarySchema, staff: z.array(AdminStaffSchema) });

export const CreateStaffBody = z.object({ name: NameSchema, role: StaffRoleSchema });
export const IssuedCodeSchema = z.object({
  /** Shown once to the admin to pass on. Formatted "XXXX-XXXX". */
  code: z.string(),
  purpose: StaffCodePurposeSchema,
  expiresAt: TimestampSchema,
});
export const CreateStaffResponse = z.object({ staff: AdminStaffSchema, code: IssuedCodeSchema });
/** Purpose is derived: `first_login` while the account has no PIN, otherwise `pin_reset`. Earlier unused codes stop working. */
export const IssueStaffCodeResponse = z.object({ staff: AdminStaffSchema, code: IssuedCodeSchema });

// ───────────── map ─────────────

export const FloorsResponse = z.object({ floors: z.array(FloorSchema) });
export const FloorPlanResponse = z.object({ floor: FloorSchema, plan: FloorPlanSchema });
export const BoardResponse = z.object({
  property: PropertySchema,
  /** Equal to property.revision; repeated so live deltas can be compared cheaply. */
  revision: z.number().int().nonnegative(),
  demoNow: TimestampSchema,
  serviceDate: DateStringSchema,
  floors: z.array(FloorSchema),
  rooms: z.array(BoardRoomSchema),
  /** Every active staff member of the hotel, with workload. Supervisors are listed but are not assignable. */
  workers: z.array(BoardWorkerSchema),
  totals: BoardTotalsSchema,
});
export const ActivityResponse = z.object({ events: z.array(ActivityEventSchema) });
export const ActivityQuery = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) });

// ───────────── work ─────────────

export const MyJobSchema = z.object({ job: JobSchema, room: RoomSchema.extend({ floorNumber: z.number().int() }) });
export const MyJobsResponse = z.object({
  demoNow: TimestampSchema,
  serviceDate: DateStringSchema,
  revision: z.number().int().nonnegative(),
  /** The caller's jobs for the service date, any state. Order: in progress, then dirty rooms, then by room number; completed last. */
  jobs: z.array(MyJobSchema),
});
export const JobDetailResponse = z.object({
  job: JobSchema,
  room: RoomSchema.extend({ floorNumber: z.number().int() }),
  assignee: StaffPublicSchema.nullable(),
  /** Newest first. */
  activity: z.array(ActivityEventSchema),
});
/** start / complete / stop */
export const JobActionResponse = z.object({
  job: JobSchema,
  room: RoomSchema.extend({ floorNumber: z.number().int() }),
  revision: z.number().int().nonnegative(),
  /** Unfinished jobs left on the caller's list, for "103 completed, 3 rooms left on your board." */
  remaining: z.number().int().nonnegative(),
});
export const AddNoteBody = z.object({ body: z.string().trim().min(1).max(2000) });
export const AddNoteResponse = z.object({ note: NoteSchema, job: JobSchema, revision: z.number().int().nonnegative() });

// ───────────── assignment ─────────────

export const AssignmentActionSchema = z.enum(["assign", "unassign"]);
export type AssignmentAction = z.infer<typeof AssignmentActionSchema>;

/**
 * The app states its intent; the server never toggles.
 *  - assign:   the room's matching job should end up with `workerId` (covers "move" from someone else).
 *  - unassign: the room's matching job should end up with nobody; `workerId` is who the app believes has it.
 * `version` is the matching job's version as the app last saw it (0 when the app saw no matching job).
 * `requestId` is a fresh random id per tap; resending it returns the first outcome without doing anything again.
 */
export const AssignmentBody = z.object({
  action: AssignmentActionSchema,
  roomId: IdSchema,
  workerId: IdSchema,
  version: z.number().int().nonnegative(),
  requestId: RequestIdSchema,
});
export const AssignmentResultSchema = z.enum(["assigned", "unassigned", "moved", "noop"]);
export type AssignmentResult = z.infer<typeof AssignmentResultSchema>;
export const AssignmentResponse = z.object({
  /** "noop": the job was already in the requested state (e.g. two supervisors tapped the same room). */
  result: AssignmentResultSchema,
  job: JobSchema,
  roomNumber: z.string(),
  fromWorkerId: IdSchema.nullable(),
  toWorkerId: IdSchema.nullable(),
  /** The event to name in POST /events/:id/undo. Null for "noop". */
  eventId: IdSchema.nullable(),
  /** e.g. "207 moved from Maya to Priya". */
  message: z.string(),
  revision: z.number().int().nonnegative(),
});
export const UndoBody = z.object({ requestId: RequestIdSchema });

// ───────────── demo ─────────────

export const ResetScopeSchema = z.enum(["all", "work", "staff", "access"]);
export type ResetScope = z.infer<typeof ResetScopeSchema>;
export const DemoResetBody = z.object({ scope: ResetScopeSchema.default("all") });
export const ResetResultSchema = z.object({
  scope: ResetScopeSchema,
  /** Rows per table in the state the reset left (negative: rows removed), for the admin console. */
  counts: z.record(z.string(), z.number().int()),
  /** Rows the database counted as written. A reset only writes what differed, so this is small on an unused demo. */
  rowsWritten: z.number().int().optional(),
  durationMs: z.number(),
});
export type ResetResult = z.infer<typeof ResetResultSchema>;

/** What the demo menu lists. PINs are the SEEDED ones; a person who changed theirs is flagged. */
export const DemoInfoResponse = z.object({
  demoNow: TimestampSchema,
  serviceDate: DateStringSchema,
  admin: z.object({ username: z.string(), password: z.string() }),
  properties: z.array(
    z.object({
      property: PropertySummarySchema,
      staff: z.array(
        z.object({
          id: IdSchema,
          name: z.string(),
          role: StaffRoleSchema,
          /** Seeded PIN, or null when the person has none (created later, or seeded without one). */
          pin: z.string().nullable(),
          /** The stored PIN no longer is the seeded one, or the account is locked. */
          note: z.string().nullable(),
        }),
      ),
    }),
  ),
});

export const HealthResponse = z.object({
  ok: z.boolean(),
  time: TimestampSchema,
  version: z.string(),
  /** The relational database (SQLite in one Durable Object): can it be read? */
  database: z.object({ ok: z.boolean(), ms: z.number(), tables: z.number().int().optional(), error: z.string().optional() }),
  /** Can the database be written to? (Storage on the free plan has a daily allowance of written rows.) The latest real write, or a test change at most once a minute. */
  writes: z.object({ ok: z.boolean(), ms: z.number(), error: z.string().optional() }).optional(),
  durableObject: z.object({ ok: z.boolean(), ms: z.number(), error: z.string().optional() }),
  seeded: z.boolean(),
});

// ───────────── endpoint table ─────────────

/**
 * none         no headers needed
 * installation X-Lance-Installation
 * bound        installation that is bound to the hotel in the path / body
 * session      any session (staff or admin)
 * staff        staff session; the hotel in the path must be the session's hotel
 * supervisor   staff session with role supervisor
 * admin        admin session
 * adminProperty admin session with a selected hotel
 */
export type AuthLevel = "none" | "installation" | "bound" | "session" | "staff" | "supervisor" | "admin" | "adminProperty";

export interface Endpoint<P extends string, B extends z.ZodType, R extends z.ZodType> {
  method: "GET" | "POST";
  /** Hono-style pattern relative to /api, e.g. "/properties/:id/board". */
  path: P;
  auth: AuthLevel;
  body: B;
  response: R;
}
function ep<const P extends string, B extends z.ZodType, R extends z.ZodType>(
  method: "GET" | "POST",
  path: P,
  auth: AuthLevel,
  body: B,
  response: R,
): Endpoint<P, B, R> {
  return { method, path, auth, body, response };
}

export const endpoints = {
  health: ep("GET", "/health", "none", Empty, HealthResponse),

  // installation (api-access)
  createInstallation: ep("POST", "/installations", "none", CreateInstallationBody, CreateInstallationResponse),
  myProperties: ep("GET", "/installations/me/properties", "installation", Empty, InstallationPropertiesResponse),
  propertyStaff: ep("GET", "/properties/:id/staff", "bound", Empty, PropertyStaffResponse),

  // sign-on (api-access)
  adminLogin: ep("POST", "/auth/admin", "installation", AdminLoginBody, AdminLoginResponse),
  pinLogin: ep("POST", "/auth/pin", "bound", PinLoginBody, StaffLoginResponse),
  codeCheck: ep("POST", "/auth/code", "installation", CodeCheckBody, CodeCheckResponse),
  pinCreate: ep("POST", "/auth/pin/create", "installation", PinCreateBody, StaffLoginResponse),
  logout: ep("POST", "/auth/logout", "session", Empty, Empty),
  me: ep("GET", "/auth/me", "session", Empty, MeResponse),

  // access requests (api-access)
  createAccessRequest: ep("POST", "/access-requests", "installation", CreateAccessRequestBody, CreateAccessRequestResponse),
  resolveAccessRequest: ep("POST", "/access-requests/resolve", "adminProperty", ResolveAccessRequestBody, ResolveAccessRequestResponse),
  decideAccessRequest: ep("POST", "/access-requests/:id/decision", "adminProperty", DecideAccessRequestBody, DecideAccessRequestResponse),

  // in-app admin panel (api-access)
  adminProperties: ep("GET", "/admin/properties", "admin", Empty, AdminPropertiesResponse),
  adminBindProperty: ep("POST", "/admin/properties/:id/bind", "admin", Empty, AdminSelectPropertyResponse),
  adminSelectProperty: ep("POST", "/admin/properties/:id/select", "admin", Empty, AdminSelectPropertyResponse),
  adminStaff: ep("GET", "/admin/staff", "adminProperty", Empty, AdminStaffResponse),
  createStaff: ep("POST", "/staff", "adminProperty", CreateStaffBody, CreateStaffResponse),
  issueStaffCode: ep("POST", "/staff/:id/codes", "adminProperty", Empty, IssueStaffCodeResponse),
  /** Phones that a staff code set up in the admin's selected hotel, newest first. */
  adminNotifications: ep("GET", "/admin/notifications", "adminProperty", Empty, AdminNotificationsResponse),
  /** Unbind that phone from the hotel and end its sessions there. The person and their PIN stay. */
  revokeAdminNotification: ep("POST", "/admin/notifications/:id/revoke", "adminProperty", Empty, RevokeAdminNotificationResponse),
  /** "Ok": the admin has seen it and is fine with it. Idempotent; Revoke stays possible afterwards. */
  acknowledgeAdminNotification: ep("POST", "/admin/notifications/:id/ok", "adminProperty", Empty, AcknowledgeAdminNotificationResponse),
  /** Every one-time staff code of the admin's selected hotel, newest first (at most 100). */
  adminCodes: ep("GET", "/admin/codes", "adminProperty", Empty, AdminCodesResponse),
  /**
   * Revoke a code. Unused: it stops working. Used: what it granted is undone (the PIN it created is
   * removed and the person signed off, unless a later code replaced that PIN; the phone it bound is
   * unbound, if it is still bound by this code). The staff account is kept. Idempotent.
   */
  revokeAdminCode: ep("POST", "/admin/codes/:id/revoke", "adminProperty", Empty, RevokeAdminCodeResponse),

  // map (api-work)
  floors: ep("GET", "/properties/:id/floors", "staff", Empty, FloorsResponse),
  floorPlan: ep("GET", "/floors/:id/plan", "staff", Empty, FloorPlanResponse),
  board: ep("GET", "/properties/:id/board", "staff", Empty, BoardResponse),
  activity: ep("GET", "/properties/:id/activity", "staff", Empty, ActivityResponse),

  // work (api-work)
  myJobs: ep("GET", "/me/jobs", "staff", Empty, MyJobsResponse),
  job: ep("GET", "/jobs/:id", "staff", Empty, JobDetailResponse),
  startJob: ep("POST", "/jobs/:id/start", "staff", Empty, JobActionResponse),
  completeJob: ep("POST", "/jobs/:id/complete", "staff", Empty, JobActionResponse),
  stopJob: ep("POST", "/jobs/:id/stop", "staff", Empty, JobActionResponse),
  addNote: ep("POST", "/jobs/:id/notes", "staff", AddNoteBody, AddNoteResponse),

  // assignment (api-work)
  assign: ep("POST", "/properties/:id/assignments", "supervisor", AssignmentBody, AssignmentResponse),
  undo: ep("POST", "/events/:id/undo", "supervisor", UndoBody, AssignmentResponse),

  // demo (seed)
  demoInfo: ep("GET", "/demo/info", "none", Empty, DemoInfoResponse),
  demoReset: ep("POST", "/demo/reset", "none", DemoResetBody, ResetResultSchema),
} as const;

export type EndpointName = keyof typeof endpoints;
export type EndpointBody<N extends EndpointName> = z.input<(typeof endpoints)[N]["body"]>;
export type EndpointResponse<N extends EndpointName> = z.infer<(typeof endpoints)[N]["response"]>;
type ParamNames<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
  ? Name | ParamNames<`/${Rest}`>
  : P extends `${string}:${infer Name}`
    ? Name
    : never;
export type EndpointParams<N extends EndpointName> = { [K in ParamNames<(typeof endpoints)[N]["path"]>]: string };

/** Fill a path pattern: buildPath("/jobs/:id/start", { id: "j1" }) → "/jobs/j1/start". */
export function buildPath(pattern: string, params: Record<string, string> = {}): string {
  return pattern.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`Missing path parameter "${name}" for ${pattern}`);
    return encodeURIComponent(value);
  });
}

// inferred types most callers want
export type Session = z.infer<typeof SessionSchema>;
export type AdminProperty = z.infer<typeof AdminPropertySchema>;
export type AdminLoginResponseT = z.infer<typeof AdminLoginResponse>;
export type StaffLoginResponseT = z.infer<typeof StaffLoginResponse>;
export type MeResponseT = z.infer<typeof MeResponse>;
export type BoardResponseT = z.infer<typeof BoardResponse>;
export type MyJob = z.infer<typeof MyJobSchema>;
export type MyJobsResponseT = z.infer<typeof MyJobsResponse>;
export type JobDetailResponseT = z.infer<typeof JobDetailResponse>;
export type JobActionResponseT = z.infer<typeof JobActionResponse>;
export type AssignmentBodyT = z.infer<typeof AssignmentBody>;
export type AssignmentResponseT = z.infer<typeof AssignmentResponse>;
export type IssuedCode = z.infer<typeof IssuedCodeSchema>;
export type DemoInfoResponseT = z.infer<typeof DemoInfoResponse>;
export type HealthResponseT = z.infer<typeof HealthResponse>;
export type CreateAccessRequestBodyT = z.infer<typeof CreateAccessRequestBody>;
export type DecideAccessRequestBodyT = z.infer<typeof DecideAccessRequestBody>;
