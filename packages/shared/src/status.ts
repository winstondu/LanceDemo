import type { BoardRoom, BoardTotals, Job, Room } from "./entities";
import type { Condition, Occupancy, StaffRole, StatusCode } from "./enums";

export const STATUS_CODE_LABELS: Record<StatusCode, string> = {
  OD: "Occupied dirty",
  OC: "Occupied clean",
  VD: "Vacant dirty",
  VC: "Vacant clean",
  VR: "Vacant ready",
  OOO: "Out of order",
};
export const STATUS_CODE_ORDER: readonly StatusCode[] = ["OD", "OC", "VD", "VC", "VR", "OOO"];

/** Occupancy + condition → board code. Out of order wins. An occupied "ready" room reads as OC. */
export function statusCodeOf(room: { occupancy: Occupancy; condition: Condition; outOfOrder: boolean }): StatusCode {
  if (room.outOfOrder) return "OOO";
  if (room.occupancy === "occupied") return room.condition === "dirty" ? "OD" : "OC";
  if (room.condition === "dirty") return "VD";
  return room.condition === "clean" ? "VC" : "VR";
}

/** "Vacant dirty" – the words used on work cards. Out of order is appended, not substituted. */
export function roomStatusLabel(room: { occupancy: Occupancy; condition: Condition; outOfOrder: boolean }): string {
  const base = `${room.occupancy === "occupied" ? "Occupied" : "Vacant"} ${room.condition}`;
  return room.outOfOrder ? `${base} · out of order` : base;
}

const ROOM_TYPE_LABELS: Record<string, string> = {
  KING: "king bed",
  QNQN: "two queens",
  SUITE: "suite",
  KNGA: "accessible king",
  QNQC: "two queens, connecting",
  PENT: "penthouse suite",
  STUD: "studio",
};
/** "KING" → "king bed". Unknown types fall back to the lower-cased code. */
export function roomTypeLabel(roomType: string): string {
  return ROOM_TYPE_LABELS[roomType] ?? roomType.toLowerCase();
}

// ───────────── jobs of a room ─────────────

/** The room's clean for the service date (there is at most one). */
export function roomClean(jobs: readonly Job[]): Job | null {
  return jobs.find((j) => j.kind === "clean") ?? null;
}
export function roomStrip(jobs: readonly Job[]): Job | null {
  return jobs.find((j) => j.kind === "strip") ?? null;
}
const PRIORITY_RANK = { high: 0, standard: 1, low: 2 } as const;
/** Work orders that are not completed, most urgent first, then oldest first. */
export function openWorkOrders(jobs: readonly Job[]): Job[] {
  return jobs
    .filter((j) => j.kind === "work_order" && j.state !== "completed")
    .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}
export function openWorkOrder(jobs: readonly Job[]): Job | null {
  return openWorkOrders(jobs)[0] ?? null;
}
/** "In cleaning" is derived from an in-progress clean; it is never stored on the room. */
export function isInCleaning(jobs: readonly Job[]): boolean {
  return jobs.some((j) => j.kind === "clean" && j.state === "in_progress");
}
/** The room has an unfinished clean and nobody owns it. */
export function isUnassigned(jobs: readonly Job[]): boolean {
  const clean = roomClean(jobs);
  return clean !== null && clean.state !== "completed" && clean.assigneeId === null;
}

/**
 * The job a tap on a room addresses for a worker of this role:
 * housekeeper → the room's clean; maintenance → the room's most urgent open work order.
 * Supervisors are not assignable (null). Strips are never assigned from the map.
 */
export function matchingJob(jobs: readonly Job[], role: StaffRole): Job | null {
  if (role === "housekeeper") return roomClean(jobs);
  if (role === "maintenance") return openWorkOrder(jobs) ?? jobs.find((j) => j.kind === "work_order") ?? null;
  return null;
}

/** Build the derived fields of a BoardRoom. */
export function toBoardRoom(room: Room, floorNumber: number, jobs: Job[]): BoardRoom {
  return { ...room, floorNumber, statusCode: statusCodeOf(room), inCleaning: isInCleaning(jobs), jobs };
}

/** Hotel totals. Pure, so the app can recompute after applying a live delta. */
export function computeTotals(rooms: readonly BoardRoom[]): BoardTotals {
  const t: BoardTotals = {
    rooms: rooms.length,
    occupied: 0,
    dirty: 0,
    ready: 0,
    outOfOrder: 0,
    assignedRooms: 0,
    assignedRoomsDone: 0,
    unassignedRooms: 0,
    departures: 0,
    stayovers: 0,
  };
  for (const room of rooms) {
    if (room.occupancy === "occupied") t.occupied++;
    if (room.condition === "dirty") t.dirty++;
    if (room.condition === "ready" && room.occupancy === "vacant" && !room.outOfOrder) t.ready++;
    if (room.outOfOrder) t.outOfOrder++;
    const clean = roomClean(room.jobs);
    if (!clean) continue;
    if (clean.category === "checkout") t.departures++;
    if (clean.category === "stayover" && room.occupancy === "occupied") t.stayovers++;
    if (clean.assigneeId !== null) {
      t.assignedRooms++;
      if (clean.state === "completed") t.assignedRoomsDone++;
    } else if (clean.state !== "completed") {
      t.unassignedRooms++;
    }
  }
  return t;
}

/** "9 of 18 assigned rooms done · 2 unassigned" – progress always states unassigned rooms separately. */
export function progressLabel(t: BoardTotals): string {
  return `${t.assignedRoomsDone} of ${t.assignedRooms} assigned rooms done · ${t.unassignedRooms} unassigned`;
}

/** Accessible label for a room on the map: "Room 207, vacant dirty, unassigned". */
export function roomAccessibilityLabel(room: BoardRoom, assigneeName: string | null): string {
  const parts = [`Room ${room.number}`, roomStatusLabel(room).toLowerCase()];
  if (room.inCleaning) parts.push("in cleaning");
  const clean = roomClean(room.jobs);
  if (assigneeName) parts.push(`assigned to ${assigneeName}`);
  else if (clean && clean.state !== "completed") parts.push("unassigned");
  if (openWorkOrder(room.jobs)) parts.push("open work order");
  return parts.join(", ");
}

/** Short title of a job for cards and messages: "Full service", "AC not cooling", "Strip". */
export function jobTitle(job: Job): string {
  if (job.kind === "clean") return job.cleanType === "refresh" ? "Refresh" : "Full service";
  if (job.kind === "strip") return "Strip";
  return job.title ?? "Work order";
}
