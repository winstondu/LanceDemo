import type { AssignmentAction, AssignmentResult } from "./api";
import type { Job, JobSnapshot, Limits, Shift } from "./entities";
import type { StaffRole } from "./enums";
import type { ErrorCode, ErrorValues } from "./errors";
import { matchingJob } from "./status";
import { computeWorkload, findLimitBreach, shiftStateAt } from "./workload";

/** The 409 codes an assignment or undo can be refused with. */
export const CANT_ASSIGN_CODES = [
  "LIMIT_TIME",
  "LIMIT_ROOMS",
  "LIMIT_CHECKOUTS",
  "LIMIT_FLOORS",
  "NO_MATCHING_WORK",
  "WORK_IN_PROGRESS",
  "WORK_DONE",
  "ROOM_OUT_OF_ORDER",
  "WORKER_OFF_SHIFT",
  "WORKER_NOT_ASSIGNABLE",
  "STALE_VERSION",
  "UNDO_STARTED",
  "UNDO_STALE",
  "UNDO_NOT_UNDOABLE",
] as const satisfies readonly ErrorCode[];
export type CantAssignCode = (typeof CANT_ASSIGN_CODES)[number];

export interface Refusal {
  ok: false;
  code: CantAssignCode;
  values: ErrorValues;
  /** "Can't assign: Priya is at 6 of 6 checkouts." */
  message: string;
}
export interface AssignmentOutcome {
  ok: true;
  result: AssignmentResult;
  /** The job addressed. For "noop" nothing is to be written. */
  job: Job;
  fromWorkerId: string | null;
  toWorkerId: string | null;
  /** "207 moved from Maya to Priya". Empty for "noop". */
  message: string;
}
export type AssignmentEvaluation = AssignmentOutcome | Refusal;

export interface AssignableWorker {
  id: string;
  name: string;
  role: StaffRole;
  shift: Pick<Shift, "startsAt" | "endsAt"> | null;
  /** Hotel defaults with the worker's overrides applied (resolveLimits). */
  limits: Limits;
}

export interface AssignmentInput {
  action: AssignmentAction;
  room: { id: string; number: string; floorId: string; outOfOrder: boolean };
  /** The worker named in the request. */
  worker: AssignableWorker;
  /** The matching job's version as the requester saw it. Omit to skip the version check (client-side preview). */
  version?: number;
  /** Every job of the hotel for the service date (the room's jobs are taken from it). */
  jobs: readonly Job[];
  /** roomId → floorId for every room that has a job. */
  floorOfRoom: Readonly<Record<string, string>>;
  /** staffId → display name, for messages. */
  staffNames: Readonly<Record<string, string>>;
  demoNow: number;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const workWord = (role: StaffRole): "clean" | "work_order" => (role === "maintenance" ? "work_order" : "clean");

function refuse(code: CantAssignCode, values: ErrorValues): Refusal {
  return { ok: false, code, values, message: describeCantAssign(code, values) };
}

/**
 * What a tap means, from what the supervisor sees. The server never toggles:
 * the app sends this intent and the version it saw.
 *
 *   matching job owned by the selected worker → unassign
 *   anything else                             → assign (covers "move"; the server refuses invalid ones)
 */
export function tapIntent(
  roomJobs: readonly Job[],
  worker: { id: string; role: StaffRole },
): { action: AssignmentAction; version: number; jobId: string | null } {
  const job = matchingJob(roomJobs, worker.role);
  if (!job) return { action: "assign", version: 0, jobId: null };
  return { action: job.assigneeId === worker.id ? "unassign" : "assign", version: job.version, jobId: job.id };
}

/**
 * The assignment rules, shared by the server (authoritative, inside PropertyDO with fresh data)
 * and the app (instant "Can't assign" preview). Check order for `assign`:
 *
 *   1 WORKER_NOT_ASSIGNABLE  the worker is a supervisor
 *   2 WORKER_OFF_SHIFT       no shift, not started, or ended at the demo clock
 *   3 ROOM_OUT_OF_ORDER      housekeepers only; maintenance may take work orders in such rooms
 *   4 NO_MATCHING_WORK       no clean (housekeeper) / no work order (maintenance) for the room today
 *   5 WORK_DONE / WORK_IN_PROGRESS
 *   6 noop                   already assigned to this worker (two supervisors tapped the same room)
 *   7 STALE_VERSION          "This room just changed"
 *   8 LIMIT_ROOMS, LIMIT_CHECKOUTS, LIMIT_FLOORS, LIMIT_TIME
 *
 * `unassign` checks 1, 4, 5, then: nobody has it → noop; someone other than `worker`
 * has it → STALE_VERSION; then 7. Shift, out-of-order and limits never block an unassign.
 */
export function evaluateAssignment(input: AssignmentInput): AssignmentEvaluation {
  const { action, room, worker, jobs } = input;
  const workerName = firstName(worker.name);
  const work = workWord(worker.role);

  if (worker.role === "supervisor") return refuse("WORKER_NOT_ASSIGNABLE", { workerName });

  if (action === "assign") {
    const shiftState = shiftStateAt(worker.shift, input.demoNow);
    if (shiftState !== "on") return refuse("WORKER_OFF_SHIFT", { workerName, shiftState });
    if (room.outOfOrder && worker.role === "housekeeper") return refuse("ROOM_OUT_OF_ORDER", { roomNumber: room.number });
  }

  const roomJobs = jobs.filter((j) => j.roomId === room.id);
  const job = matchingJob(roomJobs, worker.role);
  if (!job) return refuse("NO_MATCHING_WORK", { roomNumber: room.number, work });
  if (job.state === "completed") return refuse("WORK_DONE", { roomNumber: room.number, work });
  if (job.state === "in_progress") {
    const assigneeName = job.assigneeId ? firstName(input.staffNames[job.assigneeId] ?? "Someone") : "Someone";
    return refuse("WORK_IN_PROGRESS", { roomNumber: room.number, assigneeName, work });
  }

  const stale = () => refuse("STALE_VERSION", { roomNumber: room.number });
  const versionMismatch = input.version !== undefined && input.version !== job.version;

  if (action === "unassign") {
    if (job.assigneeId === null) {
      return { ok: true, result: "noop", job, fromWorkerId: null, toWorkerId: null, message: "" };
    }
    if (job.assigneeId !== worker.id || versionMismatch) return stale();
    return {
      ok: true,
      result: "unassigned",
      job,
      fromWorkerId: worker.id,
      toWorkerId: null,
      message: `${room.number} unassigned from ${workerName}`,
    };
  }

  if (job.assigneeId === worker.id) {
    return { ok: true, result: "noop", job, fromWorkerId: worker.id, toWorkerId: worker.id, message: "" };
  }
  if (versionMismatch) return stale();

  const before = computeWorkload({
    workerId: worker.id,
    shift: worker.shift,
    demoNow: input.demoNow,
    jobs,
    floorOfRoom: input.floorOfRoom,
  });
  const breach = findLimitBreach({ role: worker.role, limits: worker.limits, before, job, floorId: room.floorId });
  if (breach) {
    return refuse(breach.code, { workerName, current: breach.current, max: breach.max, adding: job.plannedMinutes });
  }

  if (job.assigneeId === null) {
    return {
      ok: true,
      result: "assigned",
      job,
      fromWorkerId: null,
      toWorkerId: worker.id,
      message: `${room.number} assigned to ${workerName}`,
    };
  }
  const fromName = firstName(input.staffNames[job.assigneeId] ?? "someone");
  return {
    ok: true,
    result: "moved",
    job,
    fromWorkerId: job.assigneeId,
    toWorkerId: worker.id,
    message: `${room.number} moved from ${fromName} to ${workerName}`,
  };
}

export interface UndoInput {
  /** The event being undone: its before/after snapshots of the job. */
  event: { type: string; before: JobSnapshot | null; after: JobSnapshot | null; undone?: boolean };
  /** The job as it is now. */
  job: Job;
  room: { id: string; number: string; floorId: string };
  /** The worker the job would return to (event.before.assigneeId), or null when it returns to nobody. */
  previousWorker: AssignableWorker | null;
  jobs: readonly Job[];
  floorOfRoom: Readonly<Record<string, string>>;
  staffNames: Readonly<Record<string, string>>;
  demoNow: number;
}
export type UndoEvaluation =
  | { ok: true; restoreAssigneeId: string | null; fromWorkerId: string | null; result: AssignmentResult; message: string }
  | Refusal;

export const UNDOABLE_EVENT_TYPES: readonly string[] = ["job.assigned", "job.unassigned", "job.moved"];

/**
 * Undo names an event. It succeeds only if the event is an assignment change, the job's version
 * has not changed since (UNDO_STALE), and the work has not started (UNDO_STARTED). The previous
 * worker's limits are rechecked, since they may have filled up in the meantime (LIMIT_*).
 * The previous worker's shift is not rechecked.
 */
export function evaluateUndo(input: UndoInput): UndoEvaluation {
  const { event, job, room } = input;
  if (!UNDOABLE_EVENT_TYPES.includes(event.type) || !event.before || !event.after || event.undone) {
    return refuse("UNDO_NOT_UNDOABLE", { roomNumber: room.number });
  }
  if (job.state !== "not_started") return refuse("UNDO_STARTED", { roomNumber: room.number });
  if (job.version !== event.after.version) return refuse("UNDO_STALE", { roomNumber: room.number });

  const restoreAssigneeId = event.before.assigneeId;
  const fromWorkerId = job.assigneeId;
  if (restoreAssigneeId !== null) {
    const worker = input.previousWorker;
    if (!worker || worker.id !== restoreAssigneeId) return refuse("UNDO_NOT_UNDOABLE", { roomNumber: room.number });
    const before = computeWorkload({
      workerId: worker.id,
      shift: worker.shift,
      demoNow: input.demoNow,
      jobs: input.jobs,
      floorOfRoom: input.floorOfRoom,
    });
    const breach = findLimitBreach({ role: worker.role, limits: worker.limits, before, job, floorId: room.floorId });
    // An off-shift worker has no time left by definition; that is the shift, which undo does not recheck.
    const shiftOnly = breach?.code === "LIMIT_TIME" && shiftStateAt(worker.shift, input.demoNow) !== "on";
    if (breach && !shiftOnly) {
      return refuse(breach.code, {
        workerName: firstName(worker.name),
        current: breach.current,
        max: breach.max,
        adding: job.plannedMinutes,
      });
    }
  }
  const result: AssignmentResult =
    restoreAssigneeId === null ? "unassigned" : fromWorkerId === null ? "assigned" : "moved";
  const backTo = restoreAssigneeId ? firstName(input.staffNames[restoreAssigneeId] ?? "the previous worker") : null;
  return {
    ok: true,
    restoreAssigneeId,
    fromWorkerId,
    result,
    message: backTo ? `Undone: ${room.number} is back with ${backTo}` : `Undone: ${room.number} is unassigned again`,
  };
}

/** The "Can't assign" sentence for a refusal. Used by the server for `error.message` and by the app. */
export function describeCantAssign(code: string, values: ErrorValues = {}): string {
  const v = (key: string, fallback = "") => String(values[key] ?? fallback);
  const who = v("workerName", "This worker");
  const room = v("roomNumber", "This room");
  const prefix = code.startsWith("UNDO_") ? "Can't undo" : "Can't assign";
  const body = (() => {
    switch (code) {
      case "LIMIT_ROOMS":
        return `${who} is at ${v("current")} of ${v("max")} rooms.`;
      case "LIMIT_CHECKOUTS":
        return `${who} is at ${v("current")} of ${v("max")} checkouts.`;
      case "LIMIT_FLOORS":
        return `${who} is at ${v("current")} of ${v("max")} floors.`;
      case "LIMIT_TIME":
        return `${who} has ${v("current")} of ${v("max")} minutes planned, and this needs ${v("adding", "more")}.`;
      case "NO_MATCHING_WORK":
        return values.work === "work_order" ? `${room} has no open work order.` : `${room} doesn't need a clean.`;
      case "WORK_IN_PROGRESS":
        return values.work === "work_order"
          ? `${v("assigneeName", "Someone")} is already working on ${room}.`
          : `${v("assigneeName", "Someone")} is already cleaning ${room}.`;
      case "WORK_DONE":
        return values.work === "work_order" ? `the work order in ${room} is done.` : `${room} is already cleaned.`;
      case "ROOM_OUT_OF_ORDER":
        return `${room} is out of order.`;
      case "WORKER_OFF_SHIFT":
        return values.shiftState === "ended"
          ? `${who}'s shift has ended.`
          : values.shiftState === "not_started"
            ? `${who}'s shift hasn't started.`
            : `${who} has no shift today.`;
      case "WORKER_NOT_ASSIGNABLE":
        return `${who} is a supervisor.`;
      case "STALE_VERSION":
        return `${room} just changed. Try again.`;
      case "UNDO_STARTED":
        return `work on ${room} has already started.`;
      case "UNDO_STALE":
        return `${room} has changed since.`;
      case "UNDO_NOT_UNDOABLE":
        return "this change can't be undone.";
      default:
        return "something went wrong.";
    }
  })();
  return `${prefix}: ${body}`;
}

export function isCantAssignCode(code: string): code is CantAssignCode {
  return (CANT_ASSIGN_CODES as readonly string[]).includes(code);
}
