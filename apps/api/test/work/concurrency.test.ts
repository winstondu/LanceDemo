/**
 * The key concurrency tests of TECH_PLAN.md ("Key tests"). Requests are sent together through the
 * Worker's real fetch handler, so they reach PropertyDO at the same time.
 */
import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { events, jobs } from "../../src/db/schema";
import { db } from "../../src/lib/db";
import { propertyStub } from "../../src/lib/live";
import { commitChange, newEventId } from "../../src/routes/work/commands";
import { loadHotel } from "../../src/routes/work/hotel";
import { addJob, jobRow, P1, requestIdFor, revisionOf, seedHotel, signOn } from "./fixtures";

beforeEach(seedHotel);

const eventCount = async () => (await db().select().from(events).where(eq(events.propertyId, P1))).length;

describe("two supervisors, one last slot", () => {
	it("lets exactly one of two simultaneous assignments take the worker's last room", async () => {
		// Maya has 2 of 3 rooms; 103 and 104 are free.
		await addJob("101", { assigneeId: "maya" });
		await addJob("102", { assigneeId: "maya" });
		const a = await addJob("103");
		const b = await addJob("104");
		const [jordan, alex] = await Promise.all([signOn("jordan"), signOn("alex")]);

		const results = await Promise.all([jordan.assign("assign", "103", "maya", 1), alex.assign("assign", "104", "maya", 1)]);

		expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
		const refused = results.find((r) => r.status === 409)!;
		expect(refused.json.error).toMatchObject({
			code: "LIMIT_ROOMS",
			values: { workerName: "Maya", current: 3, max: 3 },
			message: "Can't assign: Maya is at 3 of 3 rooms.",
		});
		const assignees = [(await jobRow(a)).assigneeId, (await jobRow(b)).assigneeId];
		expect(assignees.filter((id) => id === "maya")).toHaveLength(1);
		expect(assignees.filter((id) => id === null)).toHaveLength(1);
		expect(await revisionOf()).toBe(11);
		expect(await eventCount()).toBe(1);
	});

	it("holds the limit under a burst of ten simultaneous taps", async () => {
		const ids: string[] = [];
		for (const room of ["101", "102", "103", "104", "201", "202", "203", "204"]) ids.push(await addJob(room));
		const phones = await Promise.all([signOn("jordan"), signOn("alex")]);
		const rooms = ["101", "102", "103", "104", "201", "202", "203", "204"];

		const results = await Promise.all(rooms.map((room, i) => phones[i % 2]!.assign("assign", room, "priya", 1)));

		expect(results.filter((r) => r.status === 200)).toHaveLength(3);
		expect(results.filter((r) => r.status === 409).every((r) => r.json.error.code.startsWith("LIMIT_"))).toBe(true);
		const mine = await db().select().from(jobs).where(and(eq(jobs.propertyId, P1), eq(jobs.assigneeId, "priya")));
		expect(mine).toHaveLength(3);
		// one revision and one event per change, with no gaps
		expect(await revisionOf()).toBe(13);
		const written = await db().select({ revision: events.revision }).from(events).where(eq(events.propertyId, P1));
		expect(written.map((e) => e.revision).sort()).toEqual([11, 12, 13]);
	});
});

describe("same room, same worker, tapped twice", () => {
	it("ends up assigned (the server does not toggle)", async () => {
		const id = await addJob("201");
		const [jordan, alex] = await Promise.all([signOn("jordan"), signOn("alex")]);

		const results = await Promise.all([jordan.assign("assign", "201", "priya", 1), alex.assign("assign", "201", "priya", 1)]);

		expect(results.map((r) => r.status)).toEqual([200, 200]);
		expect(results.map((r) => r.json.result).sort()).toEqual(["assigned", "noop"]);
		const noop = results.find((r) => r.json.result === "noop")!;
		expect(noop.json).toMatchObject({ eventId: null, toWorkerId: "priya", revision: 11 });
		expect(await jobRow(id)).toMatchObject({ assigneeId: "priya", version: 2 });
		expect(await eventCount()).toBe(1);
	});

	it("ends up unassigned when both tap to unassign", async () => {
		const id = await addJob("201", { assigneeId: "priya" });
		const [jordan, alex] = await Promise.all([signOn("jordan"), signOn("alex")]);
		const results = await Promise.all([jordan.assign("unassign", "201", "priya", 1), alex.assign("unassign", "201", "priya", 1)]);
		expect(results.map((r) => r.json.result).sort()).toEqual(["noop", "unassigned"]);
		expect((await jobRow(id)).assigneeId).toBeNull();
	});

	it("refuses the slower of two supervisors who give the same room to different workers", async () => {
		const id = await addJob("201");
		const [jordan, alex] = await Promise.all([signOn("jordan"), signOn("alex")]);
		const results = await Promise.all([jordan.assign("assign", "201", "priya", 1), alex.assign("assign", "201", "maya", 1)]);
		expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
		expect(results.find((r) => r.status === 409)!.json.error).toMatchObject({ code: "STALE_VERSION", values: { roomNumber: "201" } });
		expect((await jobRow(id)).version).toBe(2);
	});
});

describe("retries", () => {
	it("returns the first outcome again and changes nothing", async () => {
		const id = await addJob("202");
		const jordan = await signOn("jordan");
		const requestId = requestIdFor();

		const first = await jordan.assign("assign", "202", "maya", 1, requestId);
		expect(first.status).toBe(200);
		const retry = await jordan.assign("assign", "202", "maya", 1, requestId);
		const lateRetry = await jordan.assign("assign", "202", "maya", 1, requestId);

		expect(retry.status).toBe(200);
		expect(retry.json).toEqual(first.json);
		expect(lateRetry.json).toEqual(first.json);
		expect(first.json).toMatchObject({ result: "assigned", revision: 11, job: { version: 2, assigneeId: "maya" } });
		expect(await jobRow(id)).toMatchObject({ assigneeId: "maya", version: 2 });
		expect(await revisionOf()).toBe(11);
		expect(await eventCount()).toBe(1);
	});

	it("is a no-op even when the retry races the original", async () => {
		await addJob("202");
		const jordan = await signOn("jordan");
		const requestId = requestIdFor();
		const results = await Promise.all([1, 2, 3].map(() => jordan.assign("assign", "202", "maya", 1, requestId)));
		expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
		expect(results[1]!.json).toEqual(results[0]!.json);
		expect(results[2]!.json).toEqual(results[0]!.json);
		expect(await eventCount()).toBe(1);
	});

	it("does not replay an unassign as a toggle: the retry of an unassign stays unassigned", async () => {
		const id = await addJob("202", { assigneeId: "maya" });
		const jordan = await signOn("jordan");
		const requestId = requestIdFor();
		await jordan.assign("unassign", "202", "maya", 1, requestId);
		const retry = await jordan.assign("unassign", "202", "maya", 1, requestId);
		expect(retry.json.result).toBe("unassigned");
		expect((await jobRow(id)).assigneeId).toBeNull();
		expect(await eventCount()).toBe(1);
	});

	it("replays an undo", async () => {
		const id = await addJob("202");
		const jordan = await signOn("jordan");
		const assigned = await jordan.assign("assign", "202", "maya", 1);
		const requestId = requestIdFor();
		const first = await jordan.post(`/events/${assigned.json.eventId}/undo`, { requestId });
		const retry = await jordan.post(`/events/${assigned.json.eventId}/undo`, { requestId });
		expect(first.status).toBe(200);
		expect(retry.json).toEqual(first.json);
		expect((await jobRow(id)).assigneeId).toBeNull();
		expect(await eventCount()).toBe(2);
	});
});

describe("start just before reassign", () => {
	it("refuses the reassignment once the housekeeper has started", async () => {
		const id = await addJob("203", { assigneeId: "maya" });
		const [maya, jordan] = await Promise.all([signOn("maya"), signOn("jordan")]);

		expect((await maya.post(`/jobs/${id}/start`)).status).toBe(200);
		// Jordan still sees version 1 and Maya as the not-started owner.
		const move = await jordan.assign("assign", "203", "priya", 1);

		expect(move.status).toBe(409);
		expect(move.json.error).toMatchObject({
			code: "WORK_IN_PROGRESS",
			values: { roomNumber: "203", assigneeName: "Maya", work: "clean" },
			message: "Can't assign: Maya is already cleaning 203.",
		});
		expect(await jobRow(id)).toMatchObject({ assigneeId: "maya", state: "in_progress" });
	});

	it("gives a consistent result when the start and the reassignment arrive together", async () => {
		for (let round = 0; round < 3; round++) {
			await seedHotel();
			const id = await addJob("203", { assigneeId: "maya" });
			const [maya, jordan] = await Promise.all([signOn("maya"), signOn("jordan")]);
			const [start, move] = await Promise.all([maya.post(`/jobs/${id}/start`), jordan.assign("assign", "203", "priya", 1)]);
			const row = await jobRow(id);
			if (start.status === 200) {
				// Maya was first: the move must have been refused and the job is hers, in progress.
				expect(move.status).toBe(409);
				expect(move.json.error.code).toBe("WORK_IN_PROGRESS");
				expect(row).toMatchObject({ assigneeId: "maya", state: "in_progress" });
			} else {
				// The move was first: Maya no longer owns the job, so she cannot start it.
				expect(move.status).toBe(200);
				expect(start.json.error.code).toBe("NOT_YOUR_JOB");
				expect(row).toMatchObject({ assigneeId: "priya", state: "not_started" });
			}
		}
	});

	it("also refuses an unassign and an undo once work has started", async () => {
		const id = await addJob("203");
		const [maya, jordan] = await Promise.all([signOn("maya"), signOn("jordan")]);
		const assigned = await jordan.assign("assign", "203", "maya", 1);
		await maya.post(`/jobs/${id}/start`);
		expect((await jordan.assign("unassign", "203", "maya", 2)).json.error.code).toBe("WORK_IN_PROGRESS");
		const undo = await jordan.post(`/events/${assigned.json.eventId}/undo`, { requestId: requestIdFor() });
		expect(undo.status).toBe(409);
		expect(undo.json.error).toMatchObject({ code: "UNDO_STARTED", values: { roomNumber: "203" } });
	});
});

describe("the command queue", () => {
	it("keeps going after a command that fails", async () => {
		const id = await addJob("204");
		const jordan = await signOn("jordan");
		const stub = propertyStub(P1);
		const [broken, refused, fine] = await Promise.all([
			stub.command({ type: "bogus" } as never),
			stub.command({ type: "job.start", propertyId: P1, actorId: "maya", jobId: "no-such-job" }),
			jordan.assign("assign", "204", "maya", 1),
		]);
		expect(broken).toMatchObject({ ok: false, code: "INTERNAL" });
		expect(refused).toMatchObject({ ok: false, code: "NOT_FOUND" });
		expect(fine.status).toBe(200);
		expect((await jobRow(id)).assigneeId).toBe("maya");
	});

	it("runs commands in arrival order", async () => {
		const id = await addJob("204");
		const jordan = await signOn("jordan");
		// assign → unassign → assign, each quoting the version the previous one produces
		const results = await Promise.all([
			jordan.assign("assign", "204", "maya", 1),
			jordan.assign("unassign", "204", "maya", 2),
			jordan.assign("assign", "204", "priya", 3),
		]);
		expect(results.map((r) => r.json.result)).toEqual(["assigned", "unassigned", "assigned"]);
		expect(results.map((r) => r.json.revision)).toEqual([11, 12, 13]);
		expect(await jobRow(id)).toMatchObject({ assigneeId: "priya", version: 4 });
	});
});

describe("the version guard on the write", () => {
	it("writes nothing when the job changed after it was read", async () => {
		const id = await addJob("101");
		const hotel = await loadHotel(P1);
		const job = hotel.jobById.get(id)!;
		// Something else changes the job between the read and the write.
		await db().update(jobs).set({ assigneeId: "priya", version: 2 }).where(eq(jobs.id, id));

		const committed = await commitChange(P1, {
			eventId: newEventId(),
			type: "job.assigned",
			actorId: "jordan",
			job,
			patch: { assigneeId: "maya" },
			message: "101 assigned to Maya",
		});

		expect(committed).toBeNull();
		expect(await jobRow(id)).toMatchObject({ assigneeId: "priya", version: 2 });
		expect(await revisionOf()).toBe(10);
		expect(await eventCount()).toBe(0);
	});

	it("writes the job, the event and the revision together when the version matches", async () => {
		const id = await addJob("101");
		const hotel = await loadHotel(P1);
		const committed = await commitChange(P1, {
			eventId: newEventId(),
			type: "job.assigned",
			actorId: "jordan",
			job: hotel.jobById.get(id)!,
			patch: { assigneeId: "maya" },
			message: "101 assigned to Maya",
		});
		expect(committed).toMatchObject({ revision: 11, before: { assigneeId: null, version: 1 }, after: { assigneeId: "maya", version: 2 } });
		expect(await jobRow(id)).toMatchObject({ assigneeId: "maya", version: 2 });
		expect(await revisionOf()).toBe(11);
		const [event] = await db().select().from(events).where(eq(events.propertyId, P1));
		expect(event).toMatchObject({ revision: 11, type: "job.assigned", jobId: id, afterJson: { assigneeId: "maya", version: 2 } });
	});
});
