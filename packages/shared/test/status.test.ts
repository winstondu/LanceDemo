import { describe, expect, it } from "vitest";
import {
  buildPath,
  computeTotals,
  CreateAccessRequestBody,
  endpoints,
  ERROR_CODES,
  matchingJob,
  progressLabel,
  roomAccessibilityLabel,
  statusCodeOf,
  toBoardRoom,
} from "../src/index";
import type { Room } from "../src/index";
import { job } from "./fixtures";

const room = (number: string, partial: Partial<Room> = {}): Room => ({
  id: `r${number}`,
  propertyId: "p1",
  floorId: `f${number[0]}`,
  number,
  roomType: "KING",
  occupancy: "vacant",
  condition: "dirty",
  outOfOrder: false,
  checkoutDate: null,
  ...partial,
});

describe("room status", () => {
  it("derives the board code", () => {
    expect(statusCodeOf({ occupancy: "occupied", condition: "dirty", outOfOrder: false })).toBe("OD");
    expect(statusCodeOf({ occupancy: "occupied", condition: "clean", outOfOrder: false })).toBe("OC");
    expect(statusCodeOf({ occupancy: "vacant", condition: "dirty", outOfOrder: false })).toBe("VD");
    expect(statusCodeOf({ occupancy: "vacant", condition: "clean", outOfOrder: false })).toBe("VC");
    expect(statusCodeOf({ occupancy: "vacant", condition: "ready", outOfOrder: false })).toBe("VR");
    expect(statusCodeOf({ occupancy: "vacant", condition: "dirty", outOfOrder: true })).toBe("OOO");
  });
  it("keeps a room dirty while it is in cleaning, and labels it", () => {
    const r = toBoardRoom(room("103"), 1, [job({ roomId: "r103", assigneeId: "maya", state: "in_progress" })]);
    expect(r).toMatchObject({ statusCode: "VD", inCleaning: true });
    expect(roomAccessibilityLabel(r, "Maya Chen")).toBe("Room 103, vacant dirty, in cleaning, assigned to Maya Chen");
    const u = toBoardRoom(room("207"), 2, [job({ roomId: "r207" })]);
    expect(roomAccessibilityLabel(u, null)).toBe("Room 207, vacant dirty, unassigned");
  });
  it("totals state unassigned rooms separately and count stayovers only for occupied rooms", () => {
    const rooms = [
      toBoardRoom(room("101", { condition: "ready" }), 1, [job({ roomId: "r101", assigneeId: "maya", state: "completed" })]),
      toBoardRoom(room("104", { occupancy: "occupied" }), 1, [job({ roomId: "r104", assigneeId: "maya" })]),
      toBoardRoom(room("106"), 1, [job({ roomId: "r106", assigneeId: "maya", category: "checkout" })]),
      toBoardRoom(room("207"), 2, [job({ roomId: "r207" })]),
      toBoardRoom(room("302", { outOfOrder: true }), 3, []),
    ];
    const t = computeTotals(rooms);
    expect(t).toMatchObject({ rooms: 5, occupied: 1, dirty: 4, ready: 1, outOfOrder: 1, assignedRooms: 3, assignedRoomsDone: 1, unassignedRooms: 1, departures: 1, stayovers: 1 });
    expect(progressLabel(t)).toBe("1 of 3 assigned rooms done · 1 unassigned");
  });
  it("picks the most urgent open work order for maintenance", () => {
    const low = job({ roomId: "r1", kind: "work_order", priority: "low", createdAt: 1 });
    const high = job({ roomId: "r1", kind: "work_order", priority: "high", createdAt: 2 });
    const done = job({ roomId: "r1", kind: "work_order", priority: "high", state: "completed", createdAt: 0 });
    expect(matchingJob([low, done, high], "maintenance")?.id).toBe(high.id);
    expect(matchingJob([done], "maintenance")?.id).toBe(done.id);
    expect(matchingJob([low], "supervisor")).toBeNull();
  });
});

describe("contract table", () => {
  it("has unique method + path pairs and fills path parameters", () => {
    const keys = Object.values(endpoints).map((e) => `${e.method} ${e.path}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(buildPath(endpoints.startJob.path, { id: "a/b" })).toBe("/jobs/a%2Fb/start");
    expect(() => buildPath(endpoints.board.path, {})).toThrow();
  });
  it("uses 409 for every refusal with values", () => {
    for (const code of ["LIMIT_CHECKOUTS", "STALE_VERSION", "WORKER_OFF_SHIFT", "UNDO_STARTED", "REQUESTER_OFFLINE"] as const) {
      expect(ERROR_CODES[code].status).toBe(409);
    }
  });
  it("validates access request combinations", () => {
    expect(CreateAccessRequestBody.safeParse({ wantsPhone: true, wantsUser: false }).success).toBe(true);
    expect(CreateAccessRequestBody.safeParse({ wantsPhone: false, wantsUser: false }).success).toBe(false);
    expect(CreateAccessRequestBody.safeParse({ wantsPhone: true, wantsUser: true }).success).toBe(false);
    expect(CreateAccessRequestBody.safeParse({ wantsPhone: true, wantsUser: true, name: "Ana", role: "housekeeper" }).success).toBe(true);
  });
});
