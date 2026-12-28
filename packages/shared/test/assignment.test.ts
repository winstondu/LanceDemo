import { describe, expect, it } from "vitest";
import type { AssignmentInput, Job } from "../src/index";
import { describeCantAssign, evaluateAssignment, evaluateUndo, tapIntent } from "../src/index";
import { floorOfRoom, job, NOW, room, staffNames, worker } from "./fixtures";

const priya = worker({ id: "priya", name: "Priya Patel" });
const maya = worker({ id: "maya", name: "Maya Chen" });
const sam = worker({ id: "sam", name: "Sam Okafor", role: "maintenance" });

function run(partial: Partial<AssignmentInput> & Pick<AssignmentInput, "room" | "jobs">) {
  return evaluateAssignment({ action: "assign", worker: priya, floorOfRoom, staffNames, demoNow: NOW, ...partial });
}
const refusal = (r: ReturnType<typeof run>) => (r.ok ? `ok:${r.result}` : r.code);

describe("what a tap does", () => {
  it("assigns an unassigned room", () => {
    const j = job({ roomId: "r207" });
    const r = run({ room: room("207"), jobs: [j], version: 1 });
    expect(r).toMatchObject({ ok: true, result: "assigned", fromWorkerId: null, toWorkerId: "priya", message: "207 assigned to Priya" });
  });
  it("unassigns a room already assigned to the selected worker", () => {
    const j = job({ roomId: "r207", assigneeId: "priya" });
    expect(tapIntent([j], priya)).toEqual({ action: "unassign", version: 1, jobId: j.id });
    const r = run({ action: "unassign", room: room("207"), jobs: [j], version: 1 });
    expect(r).toMatchObject({ ok: true, result: "unassigned", fromWorkerId: "priya", toWorkerId: null, message: "207 unassigned from Priya" });
  });
  it("moves a room assigned to someone else", () => {
    const j = job({ roomId: "r207", assigneeId: "maya" });
    expect(tapIntent([j], priya).action).toBe("assign");
    expect(run({ room: room("207"), jobs: [j], version: 1 })).toMatchObject({
      ok: true,
      result: "moved",
      fromWorkerId: "maya",
      message: "207 moved from Maya to Priya",
    });
  });
  it("states intent, so two supervisors tapping the same room for the same worker leave it assigned", () => {
    const afterFirst = job({ roomId: "r207", assigneeId: "priya", version: 2 });
    // the second supervisor still saw version 1 and an unassigned room, so their intent was "assign"
    expect(run({ room: room("207"), jobs: [afterFirst], version: 1 })).toMatchObject({ ok: true, result: "noop" });
  });
  it("treats unassigning an already unassigned room as a no-op", () => {
    expect(run({ action: "unassign", room: room("207"), jobs: [job({ roomId: "r207" })], version: 9 })).toMatchObject({ ok: true, result: "noop" });
  });
});

describe("matching work to the worker", () => {
  const cleanJob = job({ roomId: "r305", assigneeId: "rosa" });
  const order = job({ roomId: "r305", kind: "work_order", title: "AC not cooling", category: null, cleanType: null, priority: "high" });
  it("gives a housekeeper the clean and maintenance the open work order", () => {
    const hk = run({ room: room("305"), jobs: [cleanJob, order], version: 1 });
    expect(hk.ok && hk.job.id).toBe(cleanJob.id);
    const mt = run({ worker: sam, room: room("305"), jobs: [cleanJob, order], version: 1 });
    expect(mt.ok && mt.job.id).toBe(order.id);
    expect(mt).toMatchObject({ result: "assigned", message: "305 assigned to Sam" });
  });
  it("lets maintenance take a work order in an out-of-order room", () => {
    expect(refusal(run({ worker: sam, room: room("305", true), jobs: [order], version: 1 }))).toBe("ok:assigned");
  });
});

describe("Can't assign", () => {
  it("names each limit", () => {
    const full = (extra: Partial<Job>, n: number) => Array.from({ length: n }, (_, i) => job({ roomId: `r2${10 + i}`, assigneeId: "priya", ...extra }));
    const target = job({ roomId: "r207", category: "checkout" });
    const checkouts = run({ room: room("207"), jobs: [...full({ category: "checkout", plannedMinutes: 5 }, 6), target], version: 1 });
    expect(checkouts).toMatchObject({ ok: false, code: "LIMIT_CHECKOUTS", values: { workerName: "Priya", current: 6, max: 6 } });
    expect(!checkouts.ok && checkouts.message).toBe("Can't assign: Priya is at 6 of 6 checkouts.");

    expect(refusal(run({ room: room("207"), jobs: [...full({ plannedMinutes: 5 }, 10), target], version: 1 }))).toBe("LIMIT_ROOMS");

    const twoFloors = [job({ roomId: "r101", assigneeId: "priya" }), job({ roomId: "r201", assigneeId: "priya" })];
    expect(refusal(run({ room: room("301"), jobs: [...twoFloors, job({ roomId: "r301" })], version: 1 }))).toBe("LIMIT_FLOORS");
    expect(refusal(run({ room: room("202"), jobs: [...twoFloors, job({ roomId: "r202" })], version: 1 }))).toBe("ok:assigned");

    const busy = full({ plannedMinutes: 60 }, 3); // 180 of 199 minutes
    expect(refusal(run({ room: room("207"), jobs: [...busy, job({ roomId: "r207", plannedMinutes: 19 })], version: 1 }))).toBe("ok:assigned");
    const time = run({ room: room("207"), jobs: [...busy, job({ roomId: "r207", plannedMinutes: 20 })], version: 1 });
    expect(time).toMatchObject({ ok: false, code: "LIMIT_TIME", values: { current: 180, max: 199, adding: 20 } });
  });
  it("refuses a room with no matching work", () => {
    const r = run({ room: room("101"), jobs: [], version: 0 });
    expect(r).toMatchObject({ ok: false, code: "NO_MATCHING_WORK", message: "Can't assign: 101 doesn't need a clean." });
    expect(refusal(run({ worker: sam, room: room("101"), jobs: [job({ roomId: "r101" })], version: 0 }))).toBe("NO_MATCHING_WORK");
  });
  it("refuses work in progress or done, before looking at the version", () => {
    const started = job({ roomId: "r104", assigneeId: "maya", state: "in_progress", version: 5 });
    const r = run({ room: room("104"), jobs: [started], version: 4 });
    expect(r).toMatchObject({ ok: false, code: "WORK_IN_PROGRESS", message: "Can't assign: Maya is already cleaning 104." });
    expect(refusal(run({ room: room("104"), jobs: [{ ...started, state: "completed" }], version: 5 }))).toBe("WORK_DONE");
    expect(refusal(run({ action: "unassign", worker: maya, room: room("104"), jobs: [started], version: 5 }))).toBe("WORK_IN_PROGRESS");
  });
  it("refuses an out-of-order room", () => {
    const r = run({ room: room("302", true), jobs: [job({ roomId: "r302" })], version: 1 });
    expect(r).toMatchObject({ ok: false, code: "ROOM_OUT_OF_ORDER", message: "Can't assign: 302 is out of order." });
  });
  it("refuses an off-shift worker but still lets their rooms be unassigned", () => {
    const rosa = worker({ id: "rosa", name: "Rosa Alvarez", shift: { startsAt: NOW - 7_200_000, endsAt: NOW - 60_000 } });
    const r = run({ worker: rosa, room: room("207"), jobs: [job({ roomId: "r207" })], version: 1 });
    expect(r).toMatchObject({ ok: false, code: "WORKER_OFF_SHIFT", message: "Can't assign: Rosa's shift has ended." });
    expect(refusal(run({ worker: worker({ id: "new", shift: null }), room: room("207"), jobs: [job({ roomId: "r207" })] }))).toBe("WORKER_OFF_SHIFT");
    const hers = job({ roomId: "r303", assigneeId: "rosa" });
    expect(refusal(run({ action: "unassign", worker: rosa, room: room("303"), jobs: [hers], version: 1 }))).toBe("ok:unassigned");
  });
  it("refuses a supervisor as the worker", () => {
    expect(refusal(run({ worker: worker({ id: "jordan", role: "supervisor" }), room: room("207"), jobs: [job({ roomId: "r207" })] }))).toBe(
      "WORKER_NOT_ASSIGNABLE",
    );
  });
  it("refuses an outdated version with 'just changed'", () => {
    const moved = job({ roomId: "r207", assigneeId: "maya", version: 3 });
    const r = run({ room: room("207"), jobs: [moved], version: 2 });
    expect(r).toMatchObject({ ok: false, code: "STALE_VERSION", message: "Can't assign: 207 just changed. Try again." });
    // unassign for Priya, but Maya has it now
    expect(refusal(run({ action: "unassign", room: room("207"), jobs: [moved], version: 3 }))).toBe("STALE_VERSION");
    // without a version (client-side preview) there is no version check
    expect(refusal(run({ room: room("207"), jobs: [moved] }))).toBe("ok:moved");
  });
  it("has a sentence for every code", () => {
    expect(describeCantAssign("WORKER_OFF_SHIFT", { workerName: "Rosa", shiftState: "not_started" })).toBe("Can't assign: Rosa's shift hasn't started.");
    expect(describeCantAssign("NO_MATCHING_WORK", { roomNumber: "101", work: "work_order" })).toBe("Can't assign: 101 has no open work order.");
    expect(describeCantAssign("UNDO_STARTED", { roomNumber: "207" })).toBe("Can't undo: work on 207 has already started.");
  });
});

describe("undo", () => {
  const before = { state: "not_started", assigneeId: "maya", version: 1, startedAt: null, completedAt: null } as const;
  const after = { ...before, assigneeId: "priya", version: 2 } as const;
  const current = job({ roomId: "r207", assigneeId: "priya", version: 2 });
  const base = { room: room("207"), previousWorker: maya, floorOfRoom, staffNames, demoNow: NOW };
  it("returns the job to the previous worker", () => {
    const r = evaluateUndo({ ...base, event: { type: "job.moved", before, after }, job: current, jobs: [current] });
    expect(r).toMatchObject({ ok: true, restoreAssigneeId: "maya", fromWorkerId: "priya", result: "moved", message: "Undone: 207 is back with Maya" });
  });
  it("returns the job to nobody after an assign", () => {
    const r = evaluateUndo({
      ...base,
      previousWorker: null,
      event: { type: "job.assigned", before: { ...before, assigneeId: null }, after },
      job: current,
      jobs: [current],
    });
    expect(r).toMatchObject({ ok: true, restoreAssigneeId: null, result: "unassigned" });
  });
  it("is refused once the work has started or the job changed again", () => {
    const started = { ...current, state: "in_progress" as const, version: 3 };
    expect(evaluateUndo({ ...base, event: { type: "job.moved", before, after }, job: started, jobs: [started] })).toMatchObject({ code: "UNDO_STARTED" });
    const changed = { ...current, version: 3 };
    expect(evaluateUndo({ ...base, event: { type: "job.moved", before, after }, job: changed, jobs: [changed] })).toMatchObject({ code: "UNDO_STALE" });
    expect(evaluateUndo({ ...base, event: { type: "job.started", before, after }, job: current, jobs: [current] })).toMatchObject({
      code: "UNDO_NOT_UNDOABLE",
    });
    expect(evaluateUndo({ ...base, event: { type: "job.moved", before, after, undone: true }, job: current, jobs: [current] })).toMatchObject({
      code: "UNDO_NOT_UNDOABLE",
    });
  });
  it("rechecks the previous worker's limits", () => {
    const filled = Array.from({ length: 10 }, (_, i) => job({ roomId: `r1${10 + i}`, assigneeId: "maya", plannedMinutes: 5 }));
    const r = evaluateUndo({ ...base, event: { type: "job.moved", before, after }, job: current, jobs: [...filled, current] });
    expect(r).toMatchObject({ ok: false, code: "LIMIT_ROOMS", values: { workerName: "Maya", current: 10, max: 10 } });
  });
});
