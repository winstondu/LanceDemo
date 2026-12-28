import { DEMO_NOW_MS, endpoints } from "@lance/shared";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { notes, rooms } from "../../src/db/schema";
import { db } from "../../src/lib/db";
import { addJob, jobRow, P1, P2, revisionOf, roomId, seedHotel, signOn } from "./fixtures";

beforeEach(seedHotel);

const roomRow = async (number: string) => (await db().query.rooms.findFirst({ where: eq(rooms.id, roomId(number)) }))!;

describe("my jobs", () => {
	it("lists the caller's jobs: in progress, dirty rooms, by room number, completed last", async () => {
		await db().update(rooms).set({ condition: "clean" }).where(eq(rooms.id, roomId("101")));
		const done = await addJob("203", { assigneeId: "maya", state: "completed", completedAt: Date.now() });
		const cleanRoom = await addJob("101", { assigneeId: "maya", kind: "work_order" });
		const later = await addJob("204", { assigneeId: "maya" });
		const sooner = await addJob("102", { assigneeId: "maya" });
		const running = await addJob("302", { assigneeId: "maya", state: "in_progress", startedAt: Date.now() });
		await addJob("103", { assigneeId: "priya" });
		await addJob("104");
		const maya = await signOn("maya");

		const res = await maya.get("/me/jobs");
		expect(res.status).toBe(200);
		expect(endpoints.myJobs.response.safeParse(res.json).success).toBe(true);
		expect(res.json.jobs.map((j: any) => j.job.id)).toEqual([running, sooner, later, cleanRoom, done]);
		expect(res.json.jobs[0].room).toMatchObject({ number: "302", floorNumber: 3 });
		expect(res.json).toMatchObject({ demoNow: DEMO_NOW_MS, revision: 10 });
	});

	it("is empty for someone with no work", async () => {
		const nina = await signOn("nina");
		expect((await nina.get("/me/jobs")).json.jobs).toEqual([]);
	});
});

describe("job detail", () => {
	it("returns the job with notes, room, assignee and its activity newest first", async () => {
		const id = await addJob("201", { assigneeId: "maya" });
		const [maya, jordan] = await Promise.all([signOn("maya"), signOn("jordan")]);
		await jordan.post(`/jobs/${id}/notes`, { body: "Guest asked for extra towels" });
		await maya.post(`/jobs/${id}/start`);

		const res = await jordan.get(`/jobs/${id}`);
		expect(res.status).toBe(200);
		expect(endpoints.job.response.safeParse(res.json).success).toBe(true);
		expect(res.json.job).toMatchObject({ id, state: "in_progress", version: 3, notes: [{ body: "Guest asked for extra towels", authorName: "Jordan Blake" }] });
		expect(res.json.room).toMatchObject({ number: "201", floorNumber: 2 });
		expect(res.json.assignee).toMatchObject({ id: "maya", name: "Maya Chen", onShift: true });
		expect(res.json.activity.map((e: any) => e.type)).toEqual(["job.started", "job.note_added"]);
		expect(res.json.activity[0]).toMatchObject({ actorName: "Maya Chen", roomNumber: "201", jobKind: "clean", message: "Maya started cleaning 201" });
	});

	it("refuses another hotel's job and unknown ones", async () => {
		const id = await addJob("201");
		const lena = await signOn("p2_hk", P2);
		expect((await lena.get(`/jobs/${id}`)).json.error.code).toBe("WRONG_PROPERTY");
		expect((await lena.post(`/jobs/${id}/start`)).json.error.code).toBe("WRONG_PROPERTY");
		expect((await lena.post(`/jobs/${id}/notes`, { body: "hi" })).json.error.code).toBe("WRONG_PROPERTY");
		expect((await lena.get("/jobs/nope")).status).toBe(404);
		expect((await lena.post("/jobs/nope/complete")).status).toBe(404);
	});
});

describe("start, complete, stop", () => {
	it("starts a clean: in progress, real start time, room shown in cleaning but still dirty", async () => {
		const id = await addJob("201", { assigneeId: "maya" });
		const maya = await signOn("maya");
		const before = Date.now();

		const res = await maya.post(`/jobs/${id}/start`);
		expect(res.status).toBe(200);
		expect(endpoints.startJob.response.safeParse(res.json).success).toBe(true);
		expect(res.json).toMatchObject({ job: { state: "in_progress", version: 2 }, room: { number: "201", condition: "dirty" }, revision: 11, remaining: 1 });
		// timers use real time, not the demo clock
		expect(res.json.job.startedAt).toBeGreaterThanOrEqual(before);
		expect(res.json.job.startedAt).toBeLessThanOrEqual(Date.now());
		expect(Math.abs(res.json.job.startedAt - DEMO_NOW_MS)).toBeGreaterThan(60_000);

		const board = await maya.get(`/properties/${P1}/board`);
		expect(board.json.rooms.find((r: any) => r.number === "201")).toMatchObject({ inCleaning: true, condition: "dirty", statusCode: "VD" });
		expect(board.json.workers.find((w: any) => w.id === "maya").currentJobId).toBe(id);
	});

	it("completes a clean: room becomes clean, its strip is completed, remaining counts what is left", async () => {
		await db().update(rooms).set({ occupancy: "occupied" }).where(eq(rooms.id, roomId("201")));
		const id = await addJob("201", { assigneeId: "maya" });
		const strip = await addJob("201", { kind: "strip", assigneeId: "jordan", plannedMinutes: 5 });
		await addJob("202", { assigneeId: "maya" });
		await addJob("203", { assigneeId: "maya" });
		const maya = await signOn("maya");
		await maya.post(`/jobs/${id}/start`);

		const res = await maya.post(`/jobs/${id}/complete`);
		expect(res.status).toBe(200);
		expect(res.json).toMatchObject({ job: { state: "completed", version: 3 }, room: { number: "201", condition: "clean" }, revision: 12, remaining: 2 });
		expect(res.json.job.completedAt).toBeGreaterThanOrEqual(res.json.job.startedAt);
		expect((await roomRow("201")).condition).toBe("clean");
		expect(await jobRow(strip)).toMatchObject({ state: "completed", version: 2 });
		expect((await jobRow(strip)).completedAt).not.toBeNull();

		const board = await maya.get(`/properties/${P1}/board`);
		expect(board.json.rooms.find((r: any) => r.number === "201")).toMatchObject({ inCleaning: false, statusCode: "OC" });
		expect(board.json.workers.find((w: any) => w.id === "maya").workload).toMatchObject({ rooms: 3, roomsDone: 1, openJobs: 2 });
	});

	it("leaves the room's condition alone when a work order or a strip is completed", async () => {
		const order = await addJob("301", { kind: "work_order", assigneeId: "sam", title: "Leaking tap" });
		const strip = await addJob("302", { kind: "strip", assigneeId: "jordan" });
		const [sam, jordan] = await Promise.all([signOn("sam"), signOn("jordan")]);
		await sam.post(`/jobs/${order}/start`);
		const done = await sam.post(`/jobs/${order}/complete`);
		expect(done.json).toMatchObject({ job: { state: "completed" }, room: { condition: "dirty" }, remaining: 0 });
		await jordan.post(`/jobs/${strip}/start`);
		expect((await jordan.post(`/jobs/${strip}/complete`)).json.room.condition).toBe("dirty");
		expect((await roomRow("301")).condition).toBe("dirty");
		expect((await roomRow("302")).condition).toBe("dirty");

		const activity = await jordan.get(`/properties/${P1}/activity`);
		expect(activity.json.events.map((e: any) => e.message)).toEqual([
			"Jordan finished stripping 302",
			"Jordan started stripping 302",
			'Sam finished "Leaking tap" in 301',
			'Sam started "Leaking tap" in 301',
		]);
	});

	it("stop returns the job to not started and clears the timer", async () => {
		const id = await addJob("201", { assigneeId: "maya" });
		const maya = await signOn("maya");
		await maya.post(`/jobs/${id}/start`);
		const res = await maya.post(`/jobs/${id}/stop`);
		expect(res.json).toMatchObject({ job: { state: "not_started", startedAt: null, version: 3 }, remaining: 1 });
		expect(await jobRow(id)).toMatchObject({ state: "not_started", startedAt: null });
		// and it can be started again
		expect((await maya.post(`/jobs/${id}/start`)).status).toBe(200);
	});

	it("only lets the assignee act", async () => {
		const id = await addJob("201", { assigneeId: "maya" });
		const unowned = await addJob("202");
		const [priya, jordan] = await Promise.all([signOn("priya"), signOn("jordan")]);
		for (const phone of [priya, jordan]) {
			const res = await phone.post(`/jobs/${id}/start`);
			expect(res.status).toBe(403);
			expect(res.json.error).toMatchObject({ code: "NOT_YOUR_JOB", values: { roomNumber: "201" } });
		}
		expect((await priya.post(`/jobs/${unowned}/start`)).json.error.code).toBe("NOT_YOUR_JOB");
		expect((await priya.post(`/jobs/${id}/complete`)).json.error.code).toBe("NOT_YOUR_JOB");
		expect((await priya.post(`/jobs/${id}/stop`)).json.error.code).toBe("NOT_YOUR_JOB");
		expect(await revisionOf()).toBe(10);
	});

	it("refuses transitions from the wrong state with 409", async () => {
		const id = await addJob("201", { assigneeId: "maya" });
		const maya = await signOn("maya");
		const complete = await maya.post(`/jobs/${id}/complete`);
		expect(complete.status).toBe(409);
		expect(complete.json.error).toMatchObject({ code: "JOB_WRONG_STATE", values: { state: "not_started" } });
		expect((await maya.post(`/jobs/${id}/stop`)).json.error.code).toBe("JOB_WRONG_STATE");
		await maya.post(`/jobs/${id}/start`);
		expect((await maya.post(`/jobs/${id}/start`)).json.error).toMatchObject({ code: "JOB_WRONG_STATE", values: { state: "in_progress" } });
		await maya.post(`/jobs/${id}/complete`);
		for (const action of ["start", "complete", "stop"]) {
			expect((await maya.post(`/jobs/${id}/${action}`)).json.error).toMatchObject({ code: "JOB_WRONG_STATE", values: { state: "completed" } });
		}
	});

	it("refuses a second job while one is in progress", async () => {
		const first = await addJob("201", { assigneeId: "maya" });
		const second = await addJob("202", { assigneeId: "maya" });
		const maya = await signOn("maya");
		await maya.post(`/jobs/${first}/start`);
		const res = await maya.post(`/jobs/${second}/start`);
		expect(res.status).toBe(409);
		expect(res.json.error).toMatchObject({ code: "ALREADY_WORKING", values: { roomNumber: "201" } });
		// two simultaneous starts: exactly one wins
		await maya.post(`/jobs/${first}/stop`);
		const both = await Promise.all([maya.post(`/jobs/${first}/start`), maya.post(`/jobs/${second}/start`)]);
		expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
	});
});

describe("notes", () => {
	it("lets any staff member of the hotel add a note, as an event", async () => {
		const id = await addJob("201", { assigneeId: "maya" });
		const [sam, maya] = await Promise.all([signOn("sam"), signOn("maya")]);

		const res = await sam.post(`/jobs/${id}/notes`, { body: "  Tap in the bathroom drips  " });
		expect(res.status).toBe(200);
		expect(endpoints.addNote.response.safeParse(res.json).success).toBe(true);
		expect(res.json).toMatchObject({
			note: { jobId: id, authorId: "sam", authorName: "Sam Okafor", body: "Tap in the bathroom drips" },
			job: { id, version: 2, notes: [{ body: "Tap in the bathroom drips", authorName: "Sam Okafor" }] },
			revision: 11,
		});
		await maya.post(`/jobs/${id}/notes`, { body: "Reported to the front desk" });
		expect((await db().select().from(notes).where(eq(notes.jobId, id))).length).toBe(2);
		const detail = await maya.get(`/jobs/${id}`);
		expect(detail.json.job.notes.map((n: any) => n.authorName)).toEqual(["Sam Okafor", "Maya Chen"]);
		expect((await maya.get("/me/jobs")).json.jobs[0].job.notes).toHaveLength(2);
	});

	it("validates the body", async () => {
		const id = await addJob("201");
		const maya = await signOn("maya");
		const res = await maya.post(`/jobs/${id}/notes`, { body: "   " });
		expect(res.status).toBe(400);
		expect(res.json.error.code).toBe("VALIDATION");
	});
});
