import { z } from "zod";
import {
  AccessRequestStatusSchema,
  AvatarColorSchema,
  CleanCategorySchema,
  CleanTypeSchema,
  ConditionSchema,
  DecisionSchema,
  DecorKindSchema,
  EventTypeSchema,
  JobKindSchema,
  JobStateSchema,
  OccupancySchema,
  PlanSpaceKindSchema,
  PrioritySchema,
  StaffCodePurposeSchema,
  StaffRoleSchema,
  StaffStatusSchema,
  StatusCodeSchema,
  WorkOrderSourceSchema,
} from "./enums";

/** IDs are opaque text. Times are UTC milliseconds. Dates are hotel-local YYYY-MM-DD. */
export const IdSchema = z.string().min(1).max(64);
export const TimestampSchema = z.number().int().nonnegative();
export const DateStringSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

// ───────────────────────────── Workload limits ─────────────────────────────

/** Per-hotel defaults, optionally overridden per worker. Time is not configured: it is the time left in the shift. */
export const LimitsSchema = z.object({
  maxRooms: z.number().int().positive(),
  maxCheckouts: z.number().int().positive(),
  maxFloors: z.number().int().positive(),
});
export type Limits = z.infer<typeof LimitsSchema>;

export const LimitOverridesSchema = z.object({
  maxRooms: z.number().int().positive().nullable(),
  maxCheckouts: z.number().int().positive().nullable(),
  maxFloors: z.number().int().positive().nullable(),
});
export type LimitOverrides = z.infer<typeof LimitOverridesSchema>;

// ───────────────────────────── Property ─────────────────────────────

export const PropertySummarySchema = z.object({
  id: IdSchema,
  name: z.string(),
  timezone: z.string(),
  floorCount: z.number().int().nonnegative(),
  roomCount: z.number().int().nonnegative(),
});
export type PropertySummary = z.infer<typeof PropertySummarySchema>;

export const PropertySchema = PropertySummarySchema.extend({
  /** Monotonic counter bumped by PropertyDO on every change to work data. */
  revision: z.number().int().nonnegative(),
  /** The frozen demo clock for this hotel, UTC ms. */
  demoNow: TimestampSchema,
  /** Hotel-local date of `demoNow`. All "today" rules use it. */
  serviceDate: DateStringSchema,
  limits: LimitsSchema,
});
export type Property = z.infer<typeof PropertySchema>;

// ───────────────────────────── People ─────────────────────────────

export const ShiftSchema = z.object({
  id: IdSchema,
  staffId: IdSchema,
  date: DateStringSchema,
  startsAt: TimestampSchema,
  endsAt: TimestampSchema,
});
export type Shift = z.infer<typeof ShiftSchema>;

/** What a bound phone may see before anyone has signed on ("Who are you?"). */
export const StaffPublicSchema = z.object({
  id: IdSchema,
  propertyId: IdSchema,
  name: z.string(),
  initials: z.string(),
  role: StaffRoleSchema,
  avatarColor: AvatarColorSchema,
  /** False until the person has created a PIN; they must use "I have a code". */
  hasPin: z.boolean(),
  /** True after five wrong PINs; they must use "I have a code" with a reset code. */
  locked: z.boolean(),
  /** On shift at the demo clock (the green dot on the sign-on list). */
  onShift: z.boolean(),
});
export type StaffPublic = z.infer<typeof StaffPublicSchema>;

/** The signed-on staff member, as returned by sign-on endpoints. */
export const StaffSelfSchema = StaffPublicSchema.extend({
  shift: ShiftSchema.nullable(),
});
export type StaffSelf = z.infer<typeof StaffSelfSchema>;

export const AdminSelfSchema = z.object({
  id: IdSchema,
  username: z.string(),
  name: z.string(),
});
export type AdminSelf = z.infer<typeof AdminSelfSchema>;

export const ActiveStaffCodeSchema = z.object({
  purpose: StaffCodePurposeSchema,
  expiresAt: TimestampSchema,
});

/** Staff as listed in the in-app admin panel. */
export const AdminStaffSchema = StaffPublicSchema.extend({
  status: StaffStatusSchema,
  failedPinCount: z.number().int().nonnegative(),
  lockedAt: TimestampSchema.nullable(),
  /** An unused, unexpired one-time code exists. The code text itself is only shown when issued. */
  activeCode: ActiveStaffCodeSchema.nullable(),
  limitOverrides: LimitOverridesSchema,
});
export type AdminStaff = z.infer<typeof AdminStaffSchema>;

// ───────────────────────────── Building ─────────────────────────────

export const FloorSchema = z.object({
  id: IdSchema,
  propertyId: IdSchema,
  number: z.number().int(),
  name: z.string(),
  roomCount: z.number().int().nonnegative(),
});
export type Floor = z.infer<typeof FloorSchema>;

/** A point in plan coordinates: [x, y]. Origin top-left, y grows downward, units arbitrary (plan.width × plan.height). */
export const PointSchema = z.tuple([z.number(), z.number()]);
export type Point = z.infer<typeof PointSchema>;
/** A closed, straight-sided polygon; the last point is NOT repeated. At least 3 points. */
export const PolygonSchema = z.array(PointSchema).min(3);
export type Polygon = z.infer<typeof PolygonSchema>;

/** Drawing detail that is rendered but never tapped (walls, door swings, windows, fixtures). */
export const DecorPathSchema = z.object({
  kind: DecorKindSchema,
  /** SVG path data in plan coordinates. */
  d: z.string(),
  /** Stroke width in plan units. Omitted: the renderer's default for the kind. */
  strokeWidth: z.number().positive().optional(),
  /** True when the path should be filled (solid walls, fixtures) rather than stroked. */
  fill: z.boolean().optional(),
  /** For kind "label": text drawn at (x, y). */
  text: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});
export type DecorPath = z.infer<typeof DecorPathSchema>;

export const PlanSpaceSchema = z.object({
  id: IdSchema,
  /** Null for corridors, stairs, lobby and other non-rooms. */
  roomId: IdSchema.nullable(),
  kind: PlanSpaceKindSchema,
  /** Room number for guestrooms ("207"), otherwise a short name ("Stairs A"). */
  label: z.string(),
  polygon: PolygonSchema,
  /** Where to draw the label / status badge. */
  labelX: z.number(),
  labelY: z.number(),
});
export type PlanSpace = z.infer<typeof PlanSpaceSchema>;

export const FloorPlanSchema = z.object({
  id: IdSchema,
  floorId: IdSchema,
  width: z.number().positive(),
  height: z.number().positive(),
  decor: z.array(DecorPathSchema),
  spaces: z.array(PlanSpaceSchema),
});
export type FloorPlan = z.infer<typeof FloorPlanSchema>;

export const RoomSchema = z.object({
  id: IdSchema,
  propertyId: IdSchema,
  floorId: IdSchema,
  number: z.string(),
  /** "KING", "QNQN", "SUITE", ... see roomTypeLabel(). */
  roomType: z.string(),
  occupancy: OccupancySchema,
  condition: ConditionSchema,
  outOfOrder: z.boolean(),
  /** Guest checkout date, or null. A checkout on the service date makes the clean a "checkout". */
  checkoutDate: DateStringSchema.nullable(),
});
export type Room = z.infer<typeof RoomSchema>;

// ───────────────────────────── Work ─────────────────────────────

export const NoteSchema = z.object({
  id: IdSchema,
  jobId: IdSchema,
  authorId: IdSchema,
  authorName: z.string(),
  body: z.string(),
  createdAt: TimestampSchema,
});
export type Note = z.infer<typeof NoteSchema>;

/** One shape for cleans, work orders and strips, used in every response. */
export const JobSchema = z.object({
  id: IdSchema,
  propertyId: IdSchema,
  roomId: IdSchema,
  kind: JobKindSchema,
  serviceDate: DateStringSchema,
  state: JobStateSchema,
  assigneeId: IdSchema.nullable(),
  priority: PrioritySchema,
  plannedMinutes: z.number().int().nonnegative(),
  /** REAL time, UTC ms. Timers are computed on the client from startedAt. */
  startedAt: TimestampSchema.nullable(),
  completedAt: TimestampSchema.nullable(),
  /** Bumped on every change to the job. Assignment requests must quote it. */
  version: z.number().int().nonnegative(),
  // cleans
  cleanType: CleanTypeSchema.nullable(),
  category: CleanCategorySchema.nullable(),
  // work orders
  title: z.string().nullable(),
  description: z.string().nullable(),
  source: WorkOrderSourceSchema.nullable(),
  createdAt: TimestampSchema,
  notes: z.array(NoteSchema),
});
export type Job = z.infer<typeof JobSchema>;

/** A compact before/after picture of a job, stored on events for Activity and Undo. */
export const JobSnapshotSchema = z.object({
  state: JobStateSchema,
  assigneeId: IdSchema.nullable(),
  version: z.number().int().nonnegative(),
  startedAt: TimestampSchema.nullable(),
  completedAt: TimestampSchema.nullable(),
});
export type JobSnapshot = z.infer<typeof JobSnapshotSchema>;

export const ActivityEventSchema = z.object({
  id: IdSchema,
  propertyId: IdSchema,
  revision: z.number().int().nonnegative(),
  type: EventTypeSchema,
  /** Staff id of who did it. */
  actorId: IdSchema,
  actorName: z.string(),
  jobId: IdSchema,
  jobKind: JobKindSchema,
  roomId: IdSchema,
  roomNumber: z.string(),
  before: JobSnapshotSchema.nullable(),
  after: JobSnapshotSchema.nullable(),
  /** Ready-to-show sentence, e.g. "207 moved from Maya to Priya". */
  message: z.string(),
  createdAt: TimestampSchema,
});
export type ActivityEvent = z.infer<typeof ActivityEventSchema>;

// ───────────────────────────── Board ─────────────────────────────

export const BoardRoomSchema = RoomSchema.extend({
  floorNumber: z.number().int(),
  statusCode: StatusCodeSchema,
  /** Derived: the room has a clean in progress. The room stays dirty until the clean completes. */
  inCleaning: z.boolean(),
  /** Every job for this room on the service date (clean, strip, work orders), any state. */
  jobs: z.array(JobSchema),
});
export type BoardRoom = z.infer<typeof BoardRoomSchema>;

export const WorkloadSchema = z.object({
  /** Planned minutes of unfinished work assigned to the worker. */
  plannedMinutes: z.number().int().nonnegative(),
  /** Minutes left in the shift at the demo clock; 0 when off shift or without a shift. */
  minutesLeft: z.number().int().nonnegative(),
  /** Rooms with a clean assigned today, finished or not (housekeepers). */
  rooms: z.number().int().nonnegative(),
  /** Checkout cleans assigned today, finished or not (housekeepers). */
  checkouts: z.number().int().nonnegative(),
  /** Different floors among today's assigned cleans (housekeepers). */
  floors: z.number().int().nonnegative(),
  floorIds: z.array(IdSchema),
  /** Cleans completed today, for "done of assigned" progress. */
  roomsDone: z.number().int().nonnegative(),
  /** Unfinished jobs (any kind) assigned to the worker. */
  openJobs: z.number().int().nonnegative(),
});
export type Workload = z.infer<typeof WorkloadSchema>;

export const ShiftStateSchema = z.enum(["on", "not_started", "ended", "none"]);
export type ShiftState = z.infer<typeof ShiftStateSchema>;

export const BoardWorkerSchema = z.object({
  id: IdSchema,
  name: z.string(),
  initials: z.string(),
  role: StaffRoleSchema,
  avatarColor: AvatarColorSchema,
  shift: ShiftSchema.nullable(),
  shiftState: ShiftStateSchema,
  /** Hotel defaults with this worker's overrides applied. */
  limits: LimitsSchema,
  workload: WorkloadSchema,
  /** The job the worker has in progress, if any ("Cleaning 204 · 12:40"). */
  currentJobId: IdSchema.nullable(),
});
export type BoardWorker = z.infer<typeof BoardWorkerSchema>;

export const BoardTotalsSchema = z.object({
  rooms: z.number().int(),
  occupied: z.number().int(),
  dirty: z.number().int(),
  ready: z.number().int(),
  outOfOrder: z.number().int(),
  /** Rooms whose clean has an owner. */
  assignedRooms: z.number().int(),
  /** Of those, cleans completed. */
  assignedRoomsDone: z.number().int(),
  /** Rooms with an unfinished clean and no owner. Always stated separately. */
  unassignedRooms: z.number().int(),
  /** Checkout cleans today. */
  departures: z.number().int(),
  /** Stayover cleans today (occupied rooms only). */
  stayovers: z.number().int(),
});
export type BoardTotals = z.infer<typeof BoardTotalsSchema>;

// ───────────────────────────── Access ─────────────────────────────

/** The requester's view of their access request. Sent whole on every change. */
export const AccessRequestStateSchema = z.object({
  requestId: IdSchema,
  status: AccessRequestStatusSchema,
  wantsPhone: z.boolean(),
  wantsUser: z.boolean(),
  /** The current request code (letters and numbers, shown also as QR). Null once reviewing or closed. */
  code: z.string().nullable(),
  /** REAL time at which an unscanned code is replaced. */
  codeExpiresAt: TimestampSchema.nullable(),
  phoneDecision: DecisionSchema.nullable(),
  userDecision: DecisionSchema.nullable(),
  /** Set once decided with the phone approved or already bound: the hotel that now is / stays on this phone. */
  property: PropertySummarySchema.nullable(),
  /** Set when the person was approved: the new account. */
  staff: z.object({ id: IdSchema, name: z.string(), role: StaffRoleSchema }).nullable(),
  /**
   * Set when the person was approved: a one-time first-login code. The app passes it to
   * POST /auth/pin/create together with the new PIN. Never shown to the user.
   */
  setupCode: z.string().nullable(),
});
export type AccessRequestState = z.infer<typeof AccessRequestStateSchema>;

/** The admin's review screen. */
export const AccessRequestReviewSchema = z.object({
  requestId: IdSchema,
  status: AccessRequestStatusSchema,
  /** The hotel currently selected in the admin's app. Displayed prominently. */
  property: PropertySummarySchema,
  wantsPhone: z.boolean(),
  wantsUser: z.boolean(),
  /** Requested person, when wantsUser. */
  name: z.string().nullable(),
  role: StaffRoleSchema.nullable(),
  phoneLabel: z.string().nullable(),
  /** The requesting phone is already bound to `property`. */
  phoneAlreadyBound: z.boolean(),
  /** The requester's app is connected right now. Approval is refused when false. */
  requesterConnected: z.boolean(),
});
export type AccessRequestReview = z.infer<typeof AccessRequestReviewSchema>;
