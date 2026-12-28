import { DEMO_DATE, DEMO_NOW_MS, endpoints, ERROR_CODES } from "@lance/shared";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { events, rooms, shifts, staff } from "../../src/db/schema";
import { db } from "../../src/lib/db";
import { addJob, jobRow, P1, P2, requestIdFor, revisionOf, roomId, seedHotel, signOn, type Phone } from "./fixtures";

beforeEach(seedHotel);

const undo = (phone: Phone, eventId: string) => phone.post(`/events/${eventId}/undo`, { requestId: requestIdFor() });

describe("assign, unassign, move", () => {
	it("assigns an unassigned clean to a housekeeper", async () => {
		const id = await addJob("201");
		const jordan = await signOn("jordan");

		const res = await jordan.assign("assign", "201", "maya", 1);
		expect(res.status).toBe(200);
		expect(endpoints.assign.response.safeParse(res.json).success).toBe(true);
		expect(res.json).toMatchObject({
			result: "assigned",
			roomNumber: "201",
			fromWorkerId: null,
			toWorkerId: "maya",
			message: "201 assigned to Maya",
			revision: 11,
			job: { id, assigneeId: "maya", version: 2, state: "not_started" },
		});
		expect(res.json.eventId).toMatch(/^evt_/);
		expect(await jobRow(id)).toMatchObject({ assigneeId: "maya", version: 2 });
		const [event] = await db().select().from(events).where(eq(events.id, res.json.eventId));
		expect(event).toMatchObject({
			propertyId: P1,
			revision: 11,
			actorId: "jordan",
			type: "job.assigned",
			jobId: id,
			beforeJson: { assigneeId: null, version: 1 },
			afterJson: { assigneeId: "maya", version: 2 },
			message: "201 assigned to Maya",
		});
	});

	it("moves a clean from one housekeeper to another, and unassigns it", async () => {
		const id = await addJob("201", { assigneeId: "maya" });
		const jordan = await signOn("jordan");

		const moved = await jordan.assign("assign", "201", "priya", 1);
		expect(moved.json).toMatchObject({ result: "moved", fromWorkerId: "maya", toWorkerId: "priya", message: "201 moved from Maya to Priya", revision: 11 });
		const unassigned = await jordan.assign("unassign", "201", "priya", 2);
		expect(unassigned.json).toMatchObject({ result: "unassigned", fromWorkerId: "priya", toWorkerId: null, message: "201 unassigned from Priya", revision: 12 });
		expect(await jobRow(id)).toMatchObject({ assigneeId: null, version: 3 });

		const activity = await jordan.get(`/properties/${P1}/activity`);
		expect(endpoints.activity.response.safeParse(activity.json).success).toBe(true);
		expect(activity.json.events.map((e: any) => [e.revision, e.type, e.message, e.actorName])).toEqual([
			[12, "job.unassigned", "201 unassigned from Priya", "Jordan Blake"],
			[11, "job.moved", "201 moved from Maya to Priya", "Jordan Blake"],
		]);
		expect((await jordan.get(`/properties/${P1}/activity?limit=1`)).json.events).toHaveLength(1);
		expect((await jordan.get(`/properties/${P1}/activity?limit=0`)).status).toBe(400);
	});

	it("matches the work to the worker's role: maintenance gets the room's most urgent open work order", async () => {
		const clean = await addJob("201");
		await addJob("201", { kind: "work_order", priority: "low", title: "Loose handle", id: "wo_low" });
		await addJob("201", { kind: "work_order", priority: "high", title: "AC not cooling", id: "wo_high" });
		await addJob("201", { kind: "strip", assigneeId: "jordan", id: "strip_201" });
		const jordan = await signOn("jordan");

		const res = await jordan.assign("assign", "201", "sam", 1);
		expect(res.json).toMatchObject({ result: "assigned", job: { id: "wo_high", kind: "work_order", assigneeId: "sam" } });
		expect((await jobRow(clean)).assigneeId).toBeNull();
		expect((await jobRow("wo_low")).assigneeId).toBeNull();
		expect((await jobRow("strip_201")).assigneeId).toBe("jordan");
		// and a housekeeper tap on the same room addresses the clean
		expect((await jordan.assign("assign", "201", "maya", 1)).json.job).toMatchObject({ id: clean, kind: "clean" });
	});

	it("lets maintenance take a work order in an out-of-order room", async () => {
		await db().update(rooms).set({ outOfOrder: true }).where(eq(rooms.id, roomId("104")));
		await addJob("104", { kind: "work_order" });
		const jordan = await signOn("jordan");
		expect((await jordan.assign("assign", "104", "sam", 1)).json.result).toBe("assigned");
	});

	it("is for supervisors of the hotel only", async () => {
		await addJob("201");
		const [maya, lena] = await Promise.all([signOn("maya"), signOn("p2_hk", P2)]);
		const res = await maya.assign("assign", "201", "maya", 1);
		expect(res.status).toBe(403);
		expect(res.json.error).toMatchObject({ code: "ROLE_FORBIDDEN", values: { role: "housekeeper" } });
		expect((await lena.assign("assign", "201", "maya", 1)).status).toBe(403);
		const jordan = await signOn("jordan");
		expect((await jordan.post(`/properties/${P2}/assignments`, { action: "assign", roomId: "p2_room_101", workerId: "p2_hk", version: 1, requestId: requestIdFor() })).json.error.code).toBe("WRONG_PROPERTY");
		// a room or a worker of another hotel does not exist here
		expect((await jordan.post(`/properties/${P1}/assignments`, { action: "assign", roomId: "p2_room_101", workerId: "maya", version: 1, requestId: requestIdFor() })).status).toBe(404);
		expect((await jordan.assign("assign", "201", "p2_hk", 1)).status).toBe(404);
		expect((await jordan.post(`/properties/${P1}/assignments`, { action: "toggle", roomId: roomId("201"), workerId: "maya", version: 1, requestId: requestIdFor() })).status).toBe(400);
	});
});

describe("every refusal is a 409 with a reason code and values", () => {
	async function refusal(setup: () => Promise<unknown>, tap: (jordan: Phone) => Promise<any>) {
		await setup();
		const jordan = await signOn("jordan");
		const before = await revisionOf();
		const res = await tap(jordan);
		expect(res.status).toBe(409);
		expect(ERROR_CODES[res.json.error.code as keyof typeof ERROR_CODES].status).toBe(409);
		expect(await revisionOf()).toBe(before); // nothing was written
		return res.json.error;
	}

	it("LIMIT_ROOMS", async () => {
		const error = await refusal(
			async () => {
				for (const room of ["101", "102", "103"]) await addJob(room, { assigneeId: "maya" });
				await addJob("104");
			},
			(jordan) => jordan.assign("assign", "104", "maya", 1),
		);
		expect(error).toEqual({ code: "LIMIT_ROOMS", message: "Can't assign: Maya is at 3 of 3 rooms.", values: { workerName: "Maya", current: 3, max: 3, adding: 30 } });
	});

	it("LIMIT_ROOMS counts finished cleans too, and reaching the limit exactly is allowed", async () => {
		await addJob("101", { assigneeId: "maya", state: "completed" });
		await addJob("102", { assigneeId: "maya" });
		await addJob("103");
		await addJob("104");
		const jordan = await signOn("jordan");
		expect((await jordan.assign("assign", "103", "maya", 1)).status).toBe(200);
		expect((await jordan.assign("assign", "104", "maya", 1)).json.error.code).toBe("LIMIT_ROOMS");
	});

	it("LIMIT_CHECKOUTS", async () => {
		const error = await refusal(
			async () => {
				await addJob("101", { assigneeId: "priya", category: "checkout" });
				await addJob("102", { assigneeId: "priya", category: "checkout" });
				await addJob("103", { category: "checkout" });
			},
			(jordan) => jordan.assign("assign", "103", "priya", 1),
		);
		expect(error).toMatchObject({ code: "LIMIT_CHECKOUTS", message: "Can't assign: Priya is at 2 of 2 checkouts.", values: { workerName: "Priya", current: 2, max: 2 } });
	});

	it("LIMIT_FLOORS", async () => {
		const error = await refusal(
			async () => {
				await addJob("101", { assigneeId: "priya" });
				await addJob("201", { assigneeId: "priya" });
				await addJob("301");
			},
			(jordan) => jordan.assign("assign", "301", "priya", 1),
		);
		expect(error).toMatchObject({ code: "LIMIT_FLOORS", message: "Can't assign: Priya is at 2 of 2 floors.", values: { current: 2, max: 2 } });
	});

	it("LIMIT_TIME uses the time left in the shift at the demo clock", async () => {
		const error = await refusal(
			async () => {
				// Priya's shift ends 40 minutes after the demo clock.
				await db().update(shifts).set({ endsAt: DEMO_NOW_MS + 40 * 60_000 }).where(eq(shifts.staffId, "priya"));
				await addJob("101", { assigneeId: "priya", plannedMinutes: 25 });
				await addJob("102", { plannedMinutes: 20 });
			},
			(jordan) => jordan.assign("assign", "102", "priya", 1),
		);
		expect(error).toEqual({
			code: "LIMIT_TIME",
			message: "Can't assign: Priya has 25 of 40 minutes planned, and this needs 20.",
			values: { workerName: "Priya", current: 25, max: 40, adding: 20 },
		});
	});

	it("LIMIT_TIME applies to maintenance as well", async () => {
		const error = await refusal(
			async () => {
				await db().update(shifts).set({ endsAt: DEMO_NOW_MS + 30 * 60_000 }).where(eq(shifts.staffId, "sam"));
				await addJob("101", { kind: "work_order", plannedMinutes: 45 });
			},
			(jordan) => jordan.assign("assign", "101", "sam", 1),
		);
		expect(error).toMatchObject({ code: "LIMIT_TIME", values: { workerName: "Sam", current: 0, max: 30, adding: 45 } });
	});

	it("NO_MATCHING_WORK", async () => {
		const clean = await refusal(async () => addJob("201", { kind: "work_order" }), (jordan) => jordan.assign("assign", "201", "maya", 0));
		expect(clean).toMatchObject({ code: "NO_MATCHING_WORK", values: { roomNumber: "201", work: "clean" }, message: "Can't assign: 201 doesn't need a clean." });
		const order = await refusal(async () => addJob("202"), (jordan) => jordan.assign("assign", "202", "sam", 0));
		expect(order).toMatchObject({ code: "NO_MATCHING_WORK", values: { roomNumber: "202", work: "work_order" } });
	});

	it("WORK_IN_PROGRESS and WORK_DONE", async () => {
		const running = await refusal(
			async () => addJob("201", { assigneeId: "maya", state: "in_progress", startedAt: Date.now() }),
			(jordan) => jordan.assign("assign", "201", "priya", 1),
		);
		expect(running).toMatchObject({ code: "WORK_IN_PROGRESS", values: { roomNumber: "201", assigneeName: "Maya", work: "clean" } });
		const done = await refusal(
			async () => addJob("202", { assigneeId: "maya", state: "completed" }),
			(jordan) => jordan.assign("assign", "202", "priya", 1),
		);
		expect(done).toMatchObject({ code: "WORK_DONE", values: { roomNumber: "202", work: "clean" }, message: "Can't assign: 202 is already cleaned." });
	});

	it("ROOM_OUT_OF_ORDER", async () => {
		const error = await refusal(
			async () => {
				await db().update(rooms).set({ outOfOrder: true }).where(eq(rooms.id, roomId("104")));
				await addJob("104");
			},
			(jordan) => jordan.assign("assign", "104", "maya", 1),
		);
		expect(error).toMatchObject({ code: "ROOM_OUT_OF_ORDER", values: { roomNumber: "104" }, message: "Can't assign: 104 is out of order." });
	});

	it("WORKER_OFF_SHIFT: shift ended, not started, or none, by the demo clock", async () => {
		const ended = await refusal(async () => addJob("201"), (jordan) => jordan.assign("assign", "201", "omar", 1));
		expect(ended).toMatchObject({ code: "WORKER_OFF_SHIFT", values: { workerName: "Omar", shiftState: "ended" }, message: "Can't assign: Omar's shift has ended." });
		const none = await refusal(async () => addJob("202"), (jordan) => jordan.assign("assign", "202", "nina", 1));
		expect(none).toMatchObject({ code: "WORKER_OFF_SHIFT", values: { workerName: "Nina", shiftState: "none" } });
		const later = await refusal(
			async () => {
				await db().insert(shifts).values({ id: "shift_nina", staffId: "nina", date: DEMO_DATE, startsAt: DEMO_NOW_MS + 60_000, endsAt: DEMO_NOW_MS + 3_600_000 });
				await addJob("203");
			},
			(jordan) => jordan.assign("assign", "203", "nina", 1),
		);
		expect(later).toMatchObject({ code: "WORKER_OFF_SHIFT", values: { shiftState: "not_started" } });
	});

	it("an off-shift worker's work can still be unassigned", async () => {
		const id = await addJob("201", { assigneeId: "omar" });
		const jordan = await signOn("jordan");
		expect((await jordan.assign("unassign", "201", "omar", 1)).json.result).toBe("unassigned");
		expect((await jobRow(id)).assigneeId).toBeNull();
	});

	it("WORKER_NOT_ASSIGNABLE", async () => {
		const error = await refusal(async () => addJob("201"), (jordan) => jordan.assign("assign", "201", "alex", 1));
		expect(error).toMatchObject({ code: "WORKER_NOT_ASSIGNABLE", values: { workerName: "Alex" } });
	});

	it("STALE_VERSION: the room changed since the supervisor saw it", async () => {
		const assign = await refusal(async () => addJob("201", { version: 4 }), (jordan) => jordan.assign("assign", "201", "maya", 3));
		expect(assign).toMatchObject({ code: "STALE_VERSION", values: { roomNumber: "201" }, message: "Can't assign: 201 just changed. Try again." });
		// unassign: the job meanwhile belongs to someone else
		const unassign = await refusal(async () => addJob("202", { assigneeId: "priya", version: 2 }), (jordan) => jordan.assign("unassign", "202", "maya", 2));
		expect(unassign.code).toBe("STALE_VERSION");
		const version = await refusal(async () => addJob("203", { assigneeId: "maya", version: 5 }), (jordan) => jordan.assign("unassign", "203", "maya", 4));
		expect(version.code).toBe("STALE_VERSION");
	});

	it("a disabled worker cannot be given work", async () => {
		await addJob("201");
		await db().update(staff).set({ status: "disabled" }).where(eq(staff.id, "priya"));
		const jordan = await signOn("jordan");
		expect((await jordan.assign("assign", "201", "priya", 1)).status).toBe(404);
	});
});

describe("undo", () => {
	it("undoes an assignment, a move and an unassignment by naming the event", async () => {
		const id = await addJob("201");
		const jordan = await signOn("jordan");

		const assigned = await jordan.assign("assign", "201", "maya", 1);
		const undone = await undo(jordan, assigned.json.eventId);
		expect(undone.status).toBe(200);
		expect(endpoints.undo.response.safeParse(undone.json).success).toBe(true);
		expect(undone.json).toMatchObject({
			result: "unassigned",
			fromWorkerId: "maya",
			toWorkerId: null,
			eventId: null,
			message: "Undone: 201 is unassigned again",
			revision: 12,
			job: { assigneeId: null, version: 3 },
		});
		expect((await jobRow(id)).assigneeId).toBeNull();

		await jordan.assign("assign", "201", "maya", 3);
		const moved = await jordan.assign("assign", "201", "priya", 4);
		const back = await undo(jordan, moved.json.eventId);
		expect(back.json).toMatchObject({ result: "moved", fromWorkerId: "priya", toWorkerId: "maya", message: "Undone: 201 is back with Maya" });
		expect((await jobRow(id)).assigneeId).toBe("maya");

		const unassigned = await jordan.assign("unassign", "201", "maya", 6);
		const restored = await undo(jordan, unassigned.json.eventId);
		expect(restored.json).toMatchObject({ result: "assigned", fromWorkerId: null, toWorkerId: "maya" });
		expect(await jobRow(id)).toMatchObject({ assigneeId: "maya", version: 8 });

		const activity = await jordan.get(`/properties/${P1}/activity`);
		expect(activity.json.events[0]).toMatchObject({ type: "assignment.undone", message: "Undone: 201 is back with Maya", actorName: "Jordan Blake" });
		const [original] = await db().select().from(events).where(eq(events.id, unassigned.json.eventId));
		expect(original!.undoneByEventId).toBe(activity.json.events[0].id);
	});

	it("can be done by another supervisor", async () => {
		await addJob("201");
		const [jordan, alex] = await Promise.all([signOn("jordan"), signOn("alex")]);
		const assigned = await jordan.assign("assign", "201", "maya", 1);
		expect((await undo(alex, assigned.json.eventId)).status).toBe(200);
	});

	it("is refused once the version has moved", async () => {
		await addJob("201");
		const jordan = await signOn("jordan");
		const assigned = await jordan.assign("assign", "201", "maya", 1);
		await jordan.assign("assign", "201", "priya", 2);
		const res = await undo(jordan, assigned.json.eventId);
		expect(res.status).toBe(409);
		expect(res.json.error).toEqual({ code: "UNDO_STALE", message: "Can't undo: 201 has changed since.", values: { roomNumber: "201" } });
	});

	it("is refused once work has started, even if it was stopped again", async () => {
		const id = await addJob("201");
		const [jordan, maya] = await Promise.all([signOn("jordan"), signOn("maya")]);
		const assigned = await jordan.assign("assign", "201", "maya", 1);
		await maya.post(`/jobs/${id}/start`);
		expect((await undo(jordan, assigned.json.eventId)).json.error).toMatchObject({ code: "UNDO_STARTED", values: { roomNumber: "201" } });
		await maya.post(`/jobs/${id}/stop`);
		expect((await undo(jordan, assigned.json.eventId)).json.error.code).toBe("UNDO_STALE");
		expect((await jobRow(id)).assigneeId).toBe("maya");
	});

	it("works only once, and only for assignment events", async () => {
		const id = await addJob("201");
		const [jordan, maya] = await Promise.all([signOn("jordan"), signOn("maya")]);
		const assigned = await jordan.assign("assign", "201", "maya", 1);
		expect((await undo(jordan, assigned.json.eventId)).status).toBe(200);
		expect((await undo(jordan, assigned.json.eventId)).json.error.code).toBe("UNDO_NOT_UNDOABLE");

		// the undo itself, and a "started" event, are not undoable
		const all = (await jordan.get(`/properties/${P1}/activity`)).json.events;
		expect((await undo(jordan, all[0].id)).json.error.code).toBe("UNDO_NOT_UNDOABLE");
		await jordan.assign("assign", "201", "maya", 3);
		await maya.post(`/jobs/${id}/start`);
		const started = (await jordan.get(`/properties/${P1}/activity`)).json.events[0];
		expect(started.type).toBe("job.started");
		expect((await undo(jordan, started.id)).json.error.code).toBe("UNDO_NOT_UNDOABLE");
	});

	it("rechecks the previous worker's limits", async () => {
		// Maya has 201 and 2 other rooms (3 of 3). 201 moves to Priya, then Maya gets 104.
		await addJob("101", { assigneeId: "maya" });
		await addJob("102", { assigneeId: "maya" });
		const id = await addJob("201", { assigneeId: "maya" });
		await addJob("104");
		const jordan = await signOn("jordan");
		const moved = await jordan.assign("assign", "201", "priya", 1);
		expect((await jordan.assign("assign", "104", "maya", 1)).status).toBe(200);

		const res = await undo(jordan, moved.json.eventId);
		expect(res.status).toBe(409);
		expect(res.json.error).toMatchObject({ code: "LIMIT_ROOMS", values: { workerName: "Maya", current: 3, max: 3 } });
		expect((await jobRow(id)).assigneeId).toBe("priya");
	});

	it("does not recheck the previous worker's shift: undo back to someone whose shift is over works", async () => {
		const id = await addJob("201", { assigneeId: "omar" });
		const jordan = await signOn("jordan");
		const moved = await jordan.assign("assign", "201", "maya", 1);
		const res = await undo(jordan, moved.json.eventId);
		expect(res.status).toBe(200);
		expect((await jobRow(id)).assigneeId).toBe("omar");
	});

	it("is for supervisors of the event's hotel", async () => {
		await addJob("201");
		const [jordan, maya, lena] = await Promise.all([signOn("jordan"), signOn("maya"), signOn("p2_hk", P2)]);
		const assigned = await jordan.assign("assign", "201", "maya", 1);
		expect((await undo(maya, assigned.json.eventId)).json.error.code).toBe("ROLE_FORBIDDEN");
		expect((await undo(lena, assigned.json.eventId)).status).toBe(403);
		expect((await undo(jordan, "evt_nope")).status).toBe(404);
		expect((await jordan.post(`/events/${assigned.json.eventId}/undo`, {})).status).toBe(400);
	});
});
