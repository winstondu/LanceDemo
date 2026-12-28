import { describe, expect, it } from "vitest";
import { computeWorkload, findLimitBreach, minutesLeftInShift, resolveLimits, shiftStateAt, workloadBars } from "../src/index";
import { floorOfRoom, job, NOW, shift } from "./fixtures";

const limits = { maxRooms: 3, maxCheckouts: 1, maxFloors: 1 };

describe("shift", () => {
  it("classifies the demo clock against a shift", () => {
    expect(shiftStateAt(shift, NOW)).toBe("on");
    expect(shiftStateAt(null, NOW)).toBe("none");
    expect(shiftStateAt({ startsAt: NOW + 1, endsAt: NOW + 2 }, NOW)).toBe("not_started");
    expect(shiftStateAt({ startsAt: NOW - 2, endsAt: NOW }, NOW)).toBe("ended");
    expect(minutesLeftInShift(shift, NOW)).toBe(199);
    expect(minutesLeftInShift({ startsAt: NOW - 2, endsAt: NOW - 1 }, NOW)).toBe(0);
  });
});

describe("computeWorkload", () => {
  const jobs = [
    job({ roomId: "r101", assigneeId: "maya", category: "checkout", state: "completed" }),
    job({ roomId: "r102", assigneeId: "maya", plannedMinutes: 20 }),
    job({ roomId: "r201", assigneeId: "maya", plannedMinutes: 45, state: "in_progress" }),
    job({ roomId: "r201", assigneeId: "maya", kind: "strip", plannedMinutes: 10, category: null, cleanType: null }),
    job({ roomId: "r301", assigneeId: "priya" }),
    job({ roomId: "r302" }),
  ];
  it("counts rooms, checkouts and floors from cleans, and time from all unfinished work", () => {
    const w = computeWorkload({ workerId: "maya", shift, demoNow: NOW, jobs, floorOfRoom });
    expect(w).toMatchObject({ rooms: 3, checkouts: 1, floors: 2, floorIds: ["f1", "f2"], roomsDone: 1, openJobs: 3 });
    expect(w.plannedMinutes).toBe(75);
    expect(w.minutesLeft).toBe(199);
  });
  it("is empty for someone with nothing", () => {
    expect(computeWorkload({ workerId: "rosa", shift: null, demoNow: NOW, jobs, floorOfRoom })).toMatchObject({
      rooms: 0,
      plannedMinutes: 0,
      minutesLeft: 0,
    });
  });
});

describe("findLimitBreach", () => {
  const base = { plannedMinutes: 0, minutesLeft: 199, rooms: 0, checkouts: 0, floors: 0, floorIds: [], roomsDone: 0, openJobs: 0 };
  const clean = job({ roomId: "r101" });
  it("allows reaching a limit exactly and refuses the next one", () => {
    expect(findLimitBreach({ role: "housekeeper", limits, before: { ...base, rooms: 2 }, job: clean, floorId: "f1" })).toBeNull();
    expect(findLimitBreach({ role: "housekeeper", limits, before: { ...base, rooms: 3 }, job: clean, floorId: "f1" })).toEqual({
      code: "LIMIT_ROOMS",
      current: 3,
      max: 3,
    });
  });
  it("applies the checkout limit only to checkout cleans", () => {
    const before = { ...base, checkouts: 1 };
    expect(findLimitBreach({ role: "housekeeper", limits, before, job: clean, floorId: "f1" })).toBeNull();
    expect(findLimitBreach({ role: "housekeeper", limits, before, job: { ...clean, category: "checkout" }, floorId: "f1" })?.code).toBe(
      "LIMIT_CHECKOUTS",
    );
  });
  it("applies the floor limit only to a new floor", () => {
    const before = { ...base, floors: 1, floorIds: ["f1"] };
    expect(findLimitBreach({ role: "housekeeper", limits, before, job: clean, floorId: "f1" })).toBeNull();
    expect(findLimitBreach({ role: "housekeeper", limits, before, job: clean, floorId: "f2" })?.code).toBe("LIMIT_FLOORS");
  });
  it("applies the time limit to both roles, and only time to maintenance", () => {
    const before = { ...base, plannedMinutes: 170, rooms: 99, checkouts: 99 };
    const order = job({ roomId: "r101", kind: "work_order", plannedMinutes: 29, category: null, cleanType: null });
    expect(findLimitBreach({ role: "maintenance", limits, before, job: order, floorId: "f1" })).toBeNull();
    expect(findLimitBreach({ role: "maintenance", limits, before, job: { ...order, plannedMinutes: 30 }, floorId: "f1" })).toEqual({
      code: "LIMIT_TIME",
      current: 170,
      max: 199,
    });
    expect(
      findLimitBreach({ role: "housekeeper", limits: { maxRooms: 100, maxCheckouts: 100, maxFloors: 9 }, before, job: clean, floorId: "f1" })?.code,
    ).toBe("LIMIT_TIME");
  });
});

describe("limits and bars", () => {
  it("applies overrides over hotel defaults", () => {
    expect(resolveLimits({ maxRooms: 10, maxCheckouts: 6, maxFloors: 2 }, { maxRooms: 4, maxCheckouts: null, maxFloors: null })).toEqual({
      maxRooms: 4,
      maxCheckouts: 6,
      maxFloors: 2,
    });
  });
  it("shows four bars for housekeepers and only time for maintenance", () => {
    const w = { plannedMinutes: 150, minutesLeft: 180, rooms: 7, checkouts: 6, floors: 1, floorIds: ["f2"], roomsDone: 0, openJobs: 7 };
    const bars = workloadBars("housekeeper", w, { maxRooms: 10, maxCheckouts: 6, maxFloors: 2 });
    expect(bars.map((b) => [b.key, b.value, b.max, b.full])).toEqual([
      ["time", 150, 180, false],
      ["rooms", 7, 10, false],
      ["checkouts", 6, 6, true],
      ["floors", 1, 2, false],
    ]);
    expect(workloadBars("maintenance", w, { maxRooms: 10, maxCheckouts: 6, maxFloors: 2 }).map((b) => b.key)).toEqual(["time"]);
  });
});
