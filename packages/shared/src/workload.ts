import type { Job, Limits, LimitOverrides, Shift, ShiftState, Workload } from "./entities";
import type { StaffRole } from "./enums";

export function resolveLimits(defaults: Limits, overrides?: Partial<LimitOverrides> | null): Limits {
  return {
    maxRooms: overrides?.maxRooms ?? defaults.maxRooms,
    maxCheckouts: overrides?.maxCheckouts ?? defaults.maxCheckouts,
    maxFloors: overrides?.maxFloors ?? defaults.maxFloors,
  };
}

/** Where the demo clock sits relative to the shift. The end instant itself counts as ended. */
export function shiftStateAt(shift: Pick<Shift, "startsAt" | "endsAt"> | null | undefined, demoNow: number): ShiftState {
  if (!shift) return "none";
  if (demoNow < shift.startsAt) return "not_started";
  if (demoNow >= shift.endsAt) return "ended";
  return "on";
}

export function minutesLeftInShift(shift: Pick<Shift, "startsAt" | "endsAt"> | null | undefined, demoNow: number): number {
  if (!shift || shiftStateAt(shift, demoNow) !== "on") return 0;
  return Math.floor((shift.endsAt - demoNow) / 60_000);
}

export interface WorkloadInput {
  workerId: string;
  shift: Pick<Shift, "startsAt" | "endsAt"> | null;
  demoNow: number;
  /** Jobs for the service date. Jobs of other workers are ignored, so the hotel's whole list may be passed. */
  jobs: readonly Job[];
  /** roomId → floorId */
  floorOfRoom: Readonly<Record<string, string>>;
}

/**
 * Time      planned minutes of unfinished work, against the time left in the shift (all roles)
 * Rooms     rooms with a clean assigned today (finished or not)
 * Checkouts checkout cleans assigned today (finished or not)
 * Floors    different floors among today's assigned cleans
 */
export function computeWorkload(input: WorkloadInput): Workload {
  const mine = input.jobs.filter((j) => j.assigneeId === input.workerId);
  const cleans = mine.filter((j) => j.kind === "clean");
  const roomIds = new Set(cleans.map((j) => j.roomId));
  const floorIds = new Set<string>();
  for (const roomId of roomIds) {
    const floorId = input.floorOfRoom[roomId];
    if (floorId !== undefined) floorIds.add(floorId);
  }
  const open = mine.filter((j) => j.state !== "completed");
  return {
    plannedMinutes: open.reduce((sum, j) => sum + j.plannedMinutes, 0),
    minutesLeft: minutesLeftInShift(input.shift, input.demoNow),
    rooms: roomIds.size,
    checkouts: cleans.filter((j) => j.category === "checkout").length,
    floors: floorIds.size,
    floorIds: [...floorIds].sort(),
    roomsDone: cleans.filter((j) => j.state === "completed").length,
    openJobs: open.length,
  };
}

export type LimitCode = "LIMIT_ROOMS" | "LIMIT_CHECKOUTS" | "LIMIT_FLOORS" | "LIMIT_TIME";
export interface LimitBreach {
  code: LimitCode;
  /** The worker's value BEFORE the assignment. */
  current: number;
  max: number;
}

/**
 * Would giving `job` to the worker exceed a limit? Reaching a limit exactly is allowed.
 * Only a limit that the new job itself pushes over is reported, in the order
 * rooms, checkouts, floors, time. Rooms / checkouts / floors apply to housekeepers only;
 * time applies to housekeepers and maintenance.
 */
export function findLimitBreach(args: {
  role: StaffRole;
  limits: Limits;
  /** Workload before the assignment (must not already include `job`). */
  before: Workload;
  job: Pick<Job, "kind" | "category" | "plannedMinutes" | "roomId" | "state">;
  /** Floor of the job's room. */
  floorId: string;
}): LimitBreach | null {
  const { role, limits, before, job, floorId } = args;
  if (role === "housekeeper" && job.kind === "clean") {
    if (before.rooms + 1 > limits.maxRooms) return { code: "LIMIT_ROOMS", current: before.rooms, max: limits.maxRooms };
    if (job.category === "checkout" && before.checkouts + 1 > limits.maxCheckouts) {
      return { code: "LIMIT_CHECKOUTS", current: before.checkouts, max: limits.maxCheckouts };
    }
    if (!before.floorIds.includes(floorId) && before.floors + 1 > limits.maxFloors) {
      return { code: "LIMIT_FLOORS", current: before.floors, max: limits.maxFloors };
    }
  }
  const adds = job.state === "completed" ? 0 : job.plannedMinutes;
  if (adds > 0 && before.plannedMinutes + adds > before.minutesLeft) {
    return { code: "LIMIT_TIME", current: before.plannedMinutes, max: before.minutesLeft };
  }
  return null;
}

/** The four bars of the worker panel. `full` marks a limit that is reached (the FULL tag). */
export interface WorkloadBar {
  key: "time" | "rooms" | "checkouts" | "floors";
  label: string;
  value: number;
  max: number;
  unit: string;
  full: boolean;
}
export function workloadBars(role: StaffRole, workload: Workload, limits: Limits): WorkloadBar[] {
  const bars: WorkloadBar[] = [
    {
      key: "time",
      label: "Time",
      value: workload.plannedMinutes,
      max: workload.minutesLeft,
      unit: "min",
      full: workload.plannedMinutes >= workload.minutesLeft,
    },
  ];
  if (role === "housekeeper") {
    bars.push(
      { key: "rooms", label: "Rooms", value: workload.rooms, max: limits.maxRooms, unit: "", full: workload.rooms >= limits.maxRooms },
      {
        key: "checkouts",
        label: "Checkouts",
        value: workload.checkouts,
        max: limits.maxCheckouts,
        unit: "",
        full: workload.checkouts >= limits.maxCheckouts,
      },
      { key: "floors", label: "Floors", value: workload.floors, max: limits.maxFloors, unit: "", full: workload.floors >= limits.maxFloors },
    );
  }
  return bars;
}
