/**
 * The database schema (TECH_PLAN.md "Data schema"). IDs are text, times are UTC milliseconds,
 * dates are hotel-local YYYY-MM-DD. Every operational table has a property_id.
 *
 * Change this file, then run `npm run db:generate -w @lance/api` to add a migration.
 * Additions to the plan's tables are marked "(added)".
 */
import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type {
  AccessRequestStatus,
  AvatarColor,
  CleanCategory,
  CleanType,
  Condition,
  Decision,
  DecorPath,
  EventType,
  JobKind,
  JobSnapshot,
  JobState,
  Occupancy,
  PlanSpaceKind,
  Polygon,
  Priority,
  StaffCodePurpose,
  StaffRole,
  StaffStatus,
  WorkOrderSource,
} from "@lance/shared";

const bool = (name: string) => integer(name, { mode: "boolean" });

// ───────────────────────────── access ─────────────────────────────

export const properties = sqliteTable("properties", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull(),
  /** Bumped by PropertyDO on every change to work data. */
  revision: integer("revision").notNull().default(0),
  /** Frozen demo clock, UTC ms. */
  demoNow: integer("demo_now").notNull(),
  maxRooms: integer("max_rooms").notNull(),
  maxCheckouts: integer("max_checkouts").notNull(),
  maxFloors: integer("max_floors").notNull(),
  /** (added) display order on property lists */
  sortOrder: integer("sort_order").notNull().default(0),
});

export const admins = sqliteTable("admins", {
  id: text("id").primaryKey(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
});

export const adminProperties = sqliteTable(
  "admin_properties",
  {
    adminId: text("admin_id").notNull().references(() => admins.id, { onDelete: "cascade" }),
    propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.adminId, t.propertyId] })],
);

export const staff = sqliteTable(
  "staff",
  {
    id: text("id").primaryKey(),
    propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    role: text("role").$type<StaffRole>().notNull(),
    avatarColor: text("avatar_color").$type<AvatarColor>().notNull(),
    status: text("status").$type<StaffStatus>().notNull().default("active"),
    /** Null until the person has created a PIN. */
    pinHash: text("pin_hash"),
    failedPinCount: integer("failed_pin_count").notNull().default(0),
    lockedAt: integer("locked_at"),
    maxRooms: integer("max_rooms"),
    maxCheckouts: integer("max_checkouts"),
    maxFloors: integer("max_floors"),
    /** (added) true for rows created by the seed; "reset staff" removes the others. */
    seeded: bool("seeded").notNull().default(false),
    /** (added) */
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("staff_property_idx").on(t.propertyId)],
);

export const installations = sqliteTable("installations", {
  id: text("id").primaryKey(),
  secretHash: text("secret_hash").notNull(),
  label: text("label"),
  /** (added) */
  createdAt: integer("created_at").notNull(),
  /** (added) updated at most once a minute by the auth middleware */
  lastSeenAt: integer("last_seen_at").notNull(),
});

export const installationProperties = sqliteTable(
  "installation_properties",
  {
    installationId: text("installation_id").notNull().references(() => installations.id, { onDelete: "cascade" }),
    propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    boundByAdminId: text("bound_by_admin_id"),
    /** (added) Set when a one-time staff code bound the phone (no approval): whose code it was. The admin panel lists these as notifications. */
    boundByCodeStaffId: text("bound_by_code_staff_id"),
    /** (added) */
    boundAt: integer("bound_at").notNull(),
    revokedAt: integer("revoked_at"),
    /** (added) A notification the admin answered with "Ok": when, and which admin. Cleared when the phone is bound again. */
    acknowledgedAt: integer("acknowledged_at"),
    acknowledgedByAdminId: text("acknowledged_by_admin_id"),
  },
  (t) => [primaryKey({ columns: [t.installationId, t.propertyId] })],
);

export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    installationId: text("installation_id").notNull().references(() => installations.id, { onDelete: "cascade" }),
    /** Staff sessions: the hotel. Admin sessions: the selected hotel, null until one is chosen. */
    propertyId: text("property_id"),
    staffId: text("staff_id"),
    adminId: text("admin_id"),
    /** (added) */
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [index("sessions_installation_idx").on(t.installationId), index("sessions_staff_idx").on(t.staffId)],
);

export const accessRequests = sqliteTable(
  "access_requests",
  {
    id: text("id").primaryKey(),
    installationId: text("installation_id").notNull().references(() => installations.id, { onDelete: "cascade" }),
    wantsPhone: bool("wants_phone").notNull(),
    wantsUser: bool("wants_user").notNull(),
    name: text("name"),
    role: text("role").$type<StaffRole>(),
    /** Hash of the current request code; null once reviewing or closed. */
    codeHash: text("code_hash"),
    codeExpiresAt: integer("code_expires_at"),
    status: text("status").$type<AccessRequestStatus>().notNull().default("pending"),
    reviewedPropertyId: text("reviewed_property_id"),
    reviewedBy: text("reviewed_by"),
    phoneDecision: text("phone_decision").$type<Decision>(),
    userDecision: text("user_decision").$type<Decision>(),
    /** (added) hash of the secret the requester's socket authenticates with */
    connectSecretHash: text("connect_secret_hash").notNull(),
    /** (added) the staff row created on approval */
    createdStaffId: text("created_staff_id"),
    /** (added) */
    createdAt: integer("created_at").notNull(),
    /** (added) */
    closedAt: integer("closed_at"),
  },
  (t) => [index("access_requests_code_idx").on(t.codeHash), index("access_requests_installation_idx").on(t.installationId)],
);

export const staffCodes = sqliteTable(
  "staff_codes",
  {
    id: text("id").primaryKey(),
    staffId: text("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
    purpose: text("purpose").$type<StaffCodePurpose>().notNull(),
    codeHash: text("code_hash").notNull(),
    expiresAt: integer("expires_at").notNull(),
    usedAt: integer("used_at"),
    /** (added) The admin who issued the code, when known (null for seeded codes). */
    issuedByAdminId: text("issued_by_admin_id"),
    /** (added) An admin revoked the code ("Review codes"): when, and who. An unused revoked code no longer works. */
    revokedAt: integer("revoked_at"),
    revokedByAdminId: text("revoked_by_admin_id"),
    /** (added) The phone this code bound when it was used, if it bound one. */
    boundInstallationId: text("bound_installation_id"),
    /**
     * (added) The PIN hash this code stored when it was used. While it equals the person's
     * pin_hash, their PIN is still the one this code created, so revoking the code removes it.
     */
    setPinHash: text("set_pin_hash"),
    /** (added) */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("staff_codes_code_idx").on(t.codeHash), index("staff_codes_staff_idx").on(t.staffId)],
);

// ───────────────────────────── building ─────────────────────────────

export const floors = sqliteTable(
  "floors",
  {
    id: text("id").primaryKey(),
    propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    name: text("name").notNull(),
  },
  (t) => [uniqueIndex("floors_property_number_idx").on(t.propertyId, t.number)],
);

export const floorPlans = sqliteTable("floor_plans", {
  id: text("id").primaryKey(),
  floorId: text("floor_id").notNull().unique().references(() => floors.id, { onDelete: "cascade" }),
  width: real("width").notNull(),
  height: real("height").notNull(),
  decorJson: text("decor_json", { mode: "json" }).$type<DecorPath[]>().notNull(),
});

export const planSpaces = sqliteTable(
  "plan_spaces",
  {
    id: text("id").primaryKey(),
    planId: text("plan_id").notNull().references(() => floorPlans.id, { onDelete: "cascade" }),
    /** Null for non-rooms. */
    roomId: text("room_id"),
    kind: text("kind").$type<PlanSpaceKind>().notNull(),
    label: text("label").notNull(),
    polygonJson: text("polygon_json", { mode: "json" }).$type<Polygon>().notNull(),
    labelX: real("label_x").notNull(),
    labelY: real("label_y").notNull(),
  },
  (t) => [index("plan_spaces_plan_idx").on(t.planId)],
);

export const rooms = sqliteTable(
  "rooms",
  {
    id: text("id").primaryKey(),
    propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    floorId: text("floor_id").notNull().references(() => floors.id, { onDelete: "cascade" }),
    number: text("number").notNull(),
    roomType: text("room_type").notNull(),
    occupancy: text("occupancy").$type<Occupancy>().notNull(),
    condition: text("condition").$type<Condition>().notNull(),
    outOfOrder: bool("out_of_order").notNull().default(false),
    checkoutDate: text("checkout_date"),
  },
  (t) => [uniqueIndex("rooms_property_number_idx").on(t.propertyId, t.number), index("rooms_floor_idx").on(t.floorId)],
);

// ───────────────────────────── work ─────────────────────────────

export const shifts = sqliteTable(
  "shifts",
  {
    id: text("id").primaryKey(),
    staffId: text("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    startsAt: integer("starts_at").notNull(),
    endsAt: integer("ends_at").notNull(),
  },
  (t) => [uniqueIndex("shifts_staff_date_idx").on(t.staffId, t.date)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    roomId: text("room_id").notNull().references(() => rooms.id, { onDelete: "cascade" }),
    kind: text("kind").$type<JobKind>().notNull(),
    serviceDate: text("service_date").notNull(),
    state: text("state").$type<JobState>().notNull().default("not_started"),
    assigneeId: text("assignee_id"),
    priority: text("priority").$type<Priority>().notNull().default("standard"),
    plannedMinutes: integer("planned_minutes").notNull(),
    startedAt: integer("started_at"),
    completedAt: integer("completed_at"),
    version: integer("version").notNull().default(1),
    cleanType: text("clean_type").$type<CleanType>(),
    category: text("category").$type<CleanCategory>(),
    title: text("title"),
    description: text("description"),
    source: text("source").$type<WorkOrderSource>(),
    /** (added) */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("jobs_property_date_idx").on(t.propertyId, t.serviceDate),
    index("jobs_assignee_idx").on(t.assigneeId),
    index("jobs_room_idx").on(t.roomId),
  ],
);

export const notes = sqliteTable(
  "notes",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
    authorId: text("author_id").notNull(),
    body: text("body").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("notes_job_idx").on(t.jobId)],
);

export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    actorId: text("actor_id").notNull(),
    type: text("type").$type<EventType>().notNull(),
    jobId: text("job_id").notNull(),
    beforeJson: text("before_json", { mode: "json" }).$type<JobSnapshot | null>(),
    afterJson: text("after_json", { mode: "json" }).$type<JobSnapshot | null>(),
    /** (added) ready-to-show sentence, e.g. "207 moved from Maya to Priya" */
    message: text("message").notNull().default(""),
    /** (added) idempotency key of the request that caused it; unique per hotel */
    requestId: text("request_id"),
    /** (added) JSON of the response returned for request_id, replayed on a retry */
    responseJson: text("response_json"),
    /** (added) id of the event that undid this one */
    undoneByEventId: text("undone_by_event_id"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("events_property_revision_idx").on(t.propertyId, t.revision),
    index("events_job_idx").on(t.jobId),
    uniqueIndex("events_request_idx").on(t.propertyId, t.requestId).where(sql`${t.requestId} is not null`),
  ],
);

export const schema = {
  properties,
  admins,
  adminProperties,
  staff,
  installations,
  installationProperties,
  sessions,
  accessRequests,
  staffCodes,
  floors,
  floorPlans,
  planSpaces,
  rooms,
  shifts,
  jobs,
  notes,
  events,
};

/** Every table, children before parents: safe order for DELETE. Reverse it for INSERT. */
export const TABLES_DELETE_ORDER = [
  "events",
  "notes",
  "jobs",
  "shifts",
  "plan_spaces",
  "floor_plans",
  "rooms",
  "floors",
  "staff_codes",
  "access_requests",
  "sessions",
  "installation_properties",
  "installations",
  "staff",
  "admin_properties",
  "admins",
  "properties",
] as const;
export type TableName = (typeof TABLES_DELETE_ORDER)[number];

export type PropertyRow = typeof properties.$inferSelect;
export type AdminRow = typeof admins.$inferSelect;
export type StaffRow = typeof staff.$inferSelect;
export type InstallationRow = typeof installations.$inferSelect;
export type InstallationPropertyRow = typeof installationProperties.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type AccessRequestRow = typeof accessRequests.$inferSelect;
export type StaffCodeRow = typeof staffCodes.$inferSelect;
export type FloorRow = typeof floors.$inferSelect;
export type FloorPlanRow = typeof floorPlans.$inferSelect;
export type PlanSpaceRow = typeof planSpaces.$inferSelect;
export type RoomRow = typeof rooms.$inferSelect;
export type ShiftRow = typeof shifts.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type NoteRow = typeof notes.$inferSelect;
export type EventRow = typeof events.$inferSelect;
