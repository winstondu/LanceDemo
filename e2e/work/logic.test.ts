/** Rules behind the work screens. Run: npx tsx --test e2e/work/logic.test.ts */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEMO_NOW_MS, type ActivityEvent, type Job, type MyJob } from "../../packages/shared/src/index";
import { agoLabel, assignmentNotice, checkoutLabel, clockLabel, completedBanner, dateLabel, filtersFor, matchesSearch, sectionsFor } from "../../apps/mobile/src/features/work/logic";

let n = 0;
function item(number: string, job: Partial<Job> = {}, room: Partial<MyJob["room"]> = {}): MyJob {
	const id = `job_${++n}`;
	return {
		job: { id, propertyId: "p", roomId: `r${number}`, kind: "clean", serviceDate: "2026-10-22", state: "not_started", assigneeId: "maya", priority: "standard", plannedMinutes: 30, startedAt: null, completedAt: null, version: 1, cleanType: "refresh", category: "stayover", title: null, description: null, source: null, createdAt: 0, notes: [], ...job },
		room: { id: `r${number}`, propertyId: "p", floorId: "f1", floorNumber: 1, number, roomType: "KING", occupancy: "vacant", condition: "dirty", outOfOrder: false, checkoutDate: null, ...room },
	};
}
const numbers = (items: MyJob[]) => items.map((i) => i.room.number);

test("housekeeper: in progress first, then dirty, then by number; done apart, newest first", () => {
	const items = [
		item("1002"), item("104"), item("101", {}, { condition: "clean" }), item("106", { state: "in_progress" }),
		item("103", { state: "completed", completedAt: 5 }), item("102", { state: "completed", completedAt: 9 }),
	];
	const [open, done] = sectionsFor("housekeeper", items);
	assert.equal(open!.title, "Assigned to you");
	assert.deepEqual(numbers(open!.items), ["106", "104", "1002", "101"]);
	assert.equal(done!.title, "Done today");
	assert.deepEqual(numbers(done!.items), ["102", "103"]);
});

test("maintenance: most urgent first; supervisor: work orders and strips apart", () => {
	const orders = [item("101", { kind: "work_order", priority: "low" }), item("305", { kind: "work_order", priority: "high" })];
	assert.deepEqual(numbers(sectionsFor("maintenance", orders)[0]!.items), ["305", "101"]);
	assert.deepEqual(sectionsFor("supervisor", [item("102", { kind: "strip" }), ...orders]).map((s) => s.title), ["Work orders", "Strips"]);
});

test("filters use Checkout and Stayover, and search covers room, issue and status", () => {
	assert.deepEqual(filtersFor("housekeeper").map((f) => f.label), ["All", "Checkout", "Stayover"]);
	const ac = item("305", { kind: "work_order", title: "AC not cooling" });
	for (const query of ["305", "ac cool", "vacant dirty", "king", " "]) assert.ok(matchesSearch(ac, query), query);
	assert.ok(!matchesSearch(ac, "306"));
});

test("completion banners", () => {
	const clean = item("103");
	assert.deepEqual(completedBanner({ ...clean, remaining: 3 }), { title: "103 completed", body: "3 rooms left on your board." });
	assert.equal(completedBanner({ ...clean, remaining: 1 }).body, "1 room left on your board.");
	assert.equal(completedBanner({ ...clean, remaining: 0 }).body, "Nothing left on your board.");
	assert.deepEqual(completedBanner({ ...item("305", { kind: "work_order", title: "AC not cooling" }), remaining: 2 }), { title: "305 AC not cooling completed", body: "Filed and off your list." });
});

test("assignment notices reach only the people whose list changed", () => {
	const snap = (assigneeId: string | null) => ({ state: "not_started" as const, assigneeId, version: 1, startedAt: null, completedAt: null });
	const moved: ActivityEvent = { id: "e", propertyId: "p", revision: 2, type: "job.moved", actorId: "jordan", actorName: "Jordan Blake", jobId: "j", jobKind: "clean", roomId: "r", roomNumber: "207", before: snap("maya"), after: snap("priya"), message: "", createdAt: 0 };
	assert.equal(assignmentNotice(moved, "priya")!.title, "207 is now yours");
	assert.equal(assignmentNotice(moved, "maya")!.title, "207 is off your list");
	assert.equal(assignmentNotice(moved, "rosa"), null);
	assert.equal(assignmentNotice(moved, "jordan"), null);
	assert.equal(assignmentNotice({ ...moved, type: "job.started", after: snap("maya") }, "maya"), null);
});

test("time labels", () => {
	assert.equal(clockLabel(DEMO_NOW_MS), "9:41 AM");
	assert.equal(agoLabel(1_000_000, 1_000_000 + 4 * 60_000), "4 min ago");
	assert.equal(agoLabel(1_000_000, 1_000_500), "Just now");
	assert.equal(agoLabel(1_000_000, 1_000_000 + 66 * 60_000), "1 h ago");
	assert.equal(agoLabel(DEMO_NOW_MS, DEMO_NOW_MS + 60 * 86_400_000), "9:41 AM");
	assert.equal(dateLabel("2026-10-22"), "Oct 22");
	assert.equal(checkoutLabel("2026-10-22", "2026-10-22"), "Today · Oct 22");
	assert.equal(checkoutLabel(null, "2026-10-22"), "No checkout");
});
