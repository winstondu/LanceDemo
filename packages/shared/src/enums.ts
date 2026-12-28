import { z } from "zod";

/** Staff roles. Admins are a separate identity (table `admins`), not a staff role. */
export const StaffRoleSchema = z.enum(["housekeeper", "supervisor", "maintenance"]);
export type StaffRole = z.infer<typeof StaffRoleSchema>;
export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  housekeeper: "Housekeeper",
  supervisor: "Supervisor",
  maintenance: "Maintenance",
};
/** Roles that can be picked in "Find a worker" and receive work from the map. */
export const ASSIGNABLE_ROLES: readonly StaffRole[] = ["housekeeper", "maintenance"];

export const StaffStatusSchema = z.enum(["active", "disabled"]);
export type StaffStatus = z.infer<typeof StaffStatusSchema>;

export const OccupancySchema = z.enum(["occupied", "vacant"]);
export type Occupancy = z.infer<typeof OccupancySchema>;

export const ConditionSchema = z.enum(["dirty", "clean", "ready"]);
export type Condition = z.infer<typeof ConditionSchema>;

/** Board code for a room: occupancy + condition, or OOO. */
export const StatusCodeSchema = z.enum(["OD", "OC", "VD", "VC", "VR", "OOO"]);
export type StatusCode = z.infer<typeof StatusCodeSchema>;

export const JobKindSchema = z.enum(["clean", "work_order", "strip"]);
export type JobKind = z.infer<typeof JobKindSchema>;

/**
 * Work state. `stop` on an in-progress job returns it to `not_started`
 * (started_at cleared); there is no separate "stopped" state.
 */
export const JobStateSchema = z.enum(["not_started", "in_progress", "completed"]);
export type JobState = z.infer<typeof JobStateSchema>;
export const JOB_STATE_LABELS: Record<JobState, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
};

export const CleanTypeSchema = z.enum(["full_service", "refresh"]);
export type CleanType = z.infer<typeof CleanTypeSchema>;
export const CLEAN_TYPE_LABELS: Record<CleanType, string> = {
  full_service: "Full service",
  refresh: "Refresh",
};

/** Checkout vs stayover. Only occupied rooms count as stayovers. */
export const CleanCategorySchema = z.enum(["checkout", "stayover"]);
export type CleanCategory = z.infer<typeof CleanCategorySchema>;
export const CLEAN_CATEGORY_LABELS: Record<CleanCategory, string> = {
  checkout: "Checkout",
  stayover: "Stayover",
};

export const PrioritySchema = z.enum(["low", "standard", "high"]);
export type Priority = z.infer<typeof PrioritySchema>;
export const PRIORITY_LABELS: Record<Priority, string> = { low: "Low", standard: "Standard", high: "High" };

export const WorkOrderSourceSchema = z.enum(["guest", "staff", "inspection"]);
export type WorkOrderSource = z.infer<typeof WorkOrderSourceSchema>;

export const PlanSpaceKindSchema = z.enum([
  "guestroom",
  "corridor",
  "stairs",
  "elevator",
  "lobby",
  "service",
  "office",
  "other",
]);
export type PlanSpaceKind = z.infer<typeof PlanSpaceKindSchema>;

export const DecorKindSchema = z.enum(["outline", "wall", "door", "window", "fixture", "stairs", "label"]);
export type DecorKind = z.infer<typeof DecorKindSchema>;

/**
 * pending   – code shown, no admin has opened it (code refreshes every 10 min)
 * reviewing – an admin resolved the code; stays until decided or cancelled
 * decided   – see phoneDecision / userDecision
 * cancelled – requester closed the app, or stayed disconnected > 2 min
 */
export const AccessRequestStatusSchema = z.enum(["pending", "reviewing", "decided", "cancelled"]);
export type AccessRequestStatus = z.infer<typeof AccessRequestStatusSchema>;

export const DecisionSchema = z.enum(["approved", "rejected"]);
export type Decision = z.infer<typeof DecisionSchema>;

export const StaffCodePurposeSchema = z.enum(["first_login", "pin_reset"]);
export type StaffCodePurpose = z.infer<typeof StaffCodePurposeSchema>;

/** Keys into PERSON_COLORS (theme.ts). One colour per person, everywhere. */
export const AvatarColorSchema = z.enum([
  "sage",
  "mauve",
  "slate",
  "clay",
  "teal",
  "gold",
  "rose",
  "indigo",
  "olive",
  "plum",
  "sky",
  "rust",
]);
export type AvatarColor = z.infer<typeof AvatarColorSchema>;

export const EventTypeSchema = z.enum([
  "job.assigned",
  "job.unassigned",
  "job.moved",
  "job.started",
  "job.stopped",
  "job.completed",
  "job.note_added",
  "assignment.undone",
]);
export type EventType = z.infer<typeof EventTypeSchema>;
