/**
 * OWNER: app-map. What the map shows for one room, worked out once from the board.
 *
 * The "lens" is the kind of work the marks refer to: cleans normally, work orders while a
 * maintenance worker is selected in the Assign tool (tapping a room then assigns its work order).
 */
import { openWorkOrder, roomAccessibilityLabel, roomClean, type BoardRoom, type BoardWorker, type Job, type StaffRole } from "@lance/shared";

export type Lens = "clean" | "work_order";

export function lensFor(role: StaffRole | null | undefined): Lens {
  return role === "maintenance" ? "work_order" : "clean";
}

export interface RoomView {
  room: BoardRoom;
  /** The job the marks refer to under the current lens, if the room has one. */
  job: Job | null;
  assignee: BoardWorker | null;
  /** The lens job is unfinished and nobody owns it. */
  unassigned: boolean;
  done: boolean;
  /** An open work order exists (shown as a small mark under the clean lens). */
  hasOpenWorkOrder: boolean;
  /** "Room 207, vacant dirty, unassigned" */
  label: string;
}

export function lensJob(room: BoardRoom, lens: Lens): Job | null {
  return lens === "clean" ? roomClean(room.jobs) : openWorkOrder(room.jobs);
}

export function toRoomView(room: BoardRoom, lens: Lens, workersById: ReadonlyMap<string, BoardWorker>): RoomView {
  const job = lensJob(room, lens);
  const assignee = job?.assigneeId ? (workersById.get(job.assigneeId) ?? null) : null;
  const clean = roomClean(room.jobs);
  const cleanAssignee = clean?.assigneeId ? (workersById.get(clean.assigneeId)?.name ?? null) : null;
  return {
    room,
    job,
    assignee,
    unassigned: job !== null && job.state !== "completed" && job.assigneeId === null,
    done: job?.state === "completed",
    hasOpenWorkOrder: openWorkOrder(room.jobs) !== null,
    label: roomAccessibilityLabel(room, cleanAssignee),
  };
}

/** Rooms in the order a person walks them: by floor, then by number. */
export function byRoomNumber(a: { floorNumber: number; number: string }, b: { floorNumber: number; number: string }): number {
  return a.floorNumber - b.floorNumber || a.number.localeCompare(b.number, undefined, { numeric: true });
}

export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}
