import { LIVE_CLOSE, PropertyLiveMessageSchema } from "@lance/shared";
import { runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propertyStub } from "../../src/lib/live";
import { openSocket, record } from "../helpers";
import { addJob, listen, P1, P2, seedHotel, signOn } from "./fixtures";

beforeEach(seedHotel);
afterEach(() => vi.useRealTimers());

describe("live deltas", () => {
	it("tells every signed-on phone of the hotel about each change, with the hotel's revision", async () => {
		const id = await addJob("201");
		await addJob("202", { assigneeId: "maya" });
		const [jordan, maya, lena] = await Promise.all([signOn("jordan"), signOn("maya"), signOn("p2_hk", P2)]);
		const [jordanLive, mayaLive, lenaLive] = await Promise.all([listen(jordan), listen(maya), listen(lena, P2)]);
		expect(jordanLive.ready).toEqual({ type: "ready", revision: 10 });

		const assigned = await jordan.assign("assign", "201", "maya", 1);
		for (const live of [jordanLive, mayaLive]) {
			const delta = await live.log.next();
			expect(PropertyLiveMessageSchema.safeParse(delta).success).toBe(true);
			expect(delta).toMatchObject({
				type: "board.delta",
				revision: 11,
				rooms: [{ number: "201", inCleaning: false, jobs: [{ id, assigneeId: "maya", version: 2 }] }],
				// the worker is complete: workload against limits after the change
				workers: [{ id: "maya", workload: { rooms: 2, plannedMinutes: 60, openJobs: 2 }, limits: { maxRooms: 3 }, currentJobId: null }],
				activity: { id: assigned.json.eventId, type: "job.assigned", message: "201 assigned to Maya", actorName: "Jordan Blake", roomNumber: "201" },
			});
		}

		// a clean started and completed on Maya's phone updates Jordan's map without a refresh
		await maya.post(`/jobs/${id}/start`);
		const started = await jordanLive.log.next();
		expect(started).toMatchObject({ revision: 12, rooms: [{ number: "201", inCleaning: true, condition: "dirty" }], workers: [{ id: "maya", currentJobId: id }] });
		await maya.post(`/jobs/${id}/complete`);
		const completed = await jordanLive.log.next();
		expect(completed).toMatchObject({
			revision: 13,
			rooms: [{ number: "201", inCleaning: false, condition: "clean", statusCode: "VC" }],
			workers: [{ id: "maya", currentJobId: null, workload: { roomsDone: 1, openJobs: 1 } }],
			activity: { type: "job.completed", message: "Maya finished cleaning 201" },
		});

		// a move names both workers; a refusal and a no-op send nothing
		await jordan.assign("assign", "202", "priya", 1);
		const moved = await jordanLive.log.next();
		expect(moved.workers.map((w: any) => [w.id, w.workload.rooms]).sort()).toEqual([["maya", 1], ["priya", 1]]);
		expect((await jordan.assign("assign", "202", "priya", 2)).json.result).toBe("noop");
		expect((await jordan.assign("assign", "202", "omar", 2)).status).toBe(409);
		await jordan.post(`/jobs/${id}/notes`, { body: "Minibar restocked" });
		const noted = await jordanLive.log.next();
		expect(noted).toMatchObject({ revision: 15, activity: { type: "job.note_added" }, rooms: [{ jobs: [{ notes: [{ body: "Minibar restocked" }] }] }] });

		// revisions rise by exactly one per delta; the other hotel heard nothing
		expect(jordanLive.log.messages.map((m) => m.revision)).toEqual([10, 11, 12, 13, 14, 15]);
		expect(mayaLive.log.messages.map((m) => m.revision)).toEqual([10, 11, 12, 13, 14, 15]);
		expect(lenaLive.log.messages).toHaveLength(1);
		for (const live of [jordanLive, mayaLive, lenaLive]) live.close();
	});

	it("includes the supervisor whose strip was completed with the clean", async () => {
		const id = await addJob("201", { assigneeId: "maya", state: "in_progress", startedAt: Date.now() });
		await addJob("201", { kind: "strip", assigneeId: "jordan", plannedMinutes: 5 });
		const [jordan, maya] = await Promise.all([signOn("jordan"), signOn("maya")]);
		const live = await listen(jordan);
		await maya.post(`/jobs/${id}/complete`);
		const delta = await live.log.next();
		expect(delta.workers.map((w: any) => [w.id, w.workload.openJobs]).sort()).toEqual([["jordan", 0], ["maya", 0]]);
		expect(delta.rooms[0].jobs.map((j: any) => [j.kind, j.state])).toEqual([["clean", "completed"], ["strip", "completed"]]);
		live.close();
	});
});

describe("live socket authentication", () => {
	it("closes a socket whose first message is not a valid sign-on", async () => {
		const jordan = await signOn("jordan");
		for (const first of ["hello", JSON.stringify({ type: "auth", token: "wrong", installation: jordan.installation }), JSON.stringify({ type: "subscribe" })]) {
			const socket = await openSocket(`/api/live/property/${P1}`);
			const log = record(socket);
			socket.send(first);
			expect((await log.closed).code).toBe(LIVE_CLOSE.UNAUTHENTICATED);
			expect(log.messages).toEqual([]);
		}
		expect(await propertyStub(P1).connectionCount()).toBe(0);
	});

	it("never sends changes to a socket that has not authenticated", async () => {
		await addJob("201");
		const jordan = await signOn("jordan");
		const socket = await openSocket(`/api/live/property/${P1}`);
		const log = record(socket);
		await jordan.assign("assign", "201", "maya", 1);
		expect(log.messages).toEqual([]);
		socket.close(1000);
	});

	it("closes a socket that says nothing for 10 seconds, and leaves authenticated ones alone", async () => {
		const jordan = await signOn("jordan");
		const authed = await listen(jordan);
		const silent = await openSocket(`/api/live/property/${P1}`);
		const silentLog = record(silent);

		// too early: nothing happens
		expect(await runDurableObjectAlarm(propertyStub(P1))).toBe(true);
		expect(await propertyStub(P1).connectionCount()).toBe(1);

		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.now() + 11_000);
		expect(await runDurableObjectAlarm(propertyStub(P1))).toBe(true);
		vi.useRealTimers();

		expect((await silentLog.closed).code).toBe(LIVE_CLOSE.UNAUTHENTICATED);
		expect(await propertyStub(P1).connectionCount()).toBe(1);
		// a late first message does not get in either
		const late = await openSocket(`/api/live/property/${P1}`);
		const lateLog = record(late);
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.now() + 11_000);
		late.send(JSON.stringify({ type: "auth", token: jordan.token, installation: jordan.installation }));
		expect((await lateLog.closed).code).toBe(LIVE_CLOSE.UNAUTHENTICATED);
		vi.useRealTimers();
		authed.close();
	});

	it("answers ping with pong", async () => {
		const jordan = await signOn("jordan");
		const live = await listen(jordan);
		live.socket.send("ping");
		expect(await live.log.next()).toBe("pong");
		live.close();
	});
});
