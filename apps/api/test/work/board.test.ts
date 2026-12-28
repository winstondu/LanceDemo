import { DEMO_DATE, DEMO_NOW_MS, endpoints } from "@lance/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { floorPlans, planSpaces, rooms } from "../../src/db/schema";
import { db } from "../../src/lib/db";
import { eq } from "drizzle-orm";
import { addJob, P1, P2, roomId, seedHotel, signOn } from "./fixtures";

beforeEach(seedHotel);

describe("floors and floor plans", () => {
	it("lists the hotel's floors by number with room counts", async () => {
		const maya = await signOn("maya");
		const res = await maya.get(`/properties/${P1}/floors`);
		expect(res.status).toBe(200);
		expect(res.json.floors.map((f: any) => [f.number, f.roomCount])).toEqual([[1, 4], [2, 4], [3, 2]]);
		expect(endpoints.floors.response.safeParse(res.json).success).toBe(true);
	});

	it("returns a floor's plan: geometry only, each room its own shape", async () => {
		await db().insert(floorPlans).values({ id: "plan_2", floorId: "floor_2", width: 1000, height: 600, decorJson: [{ kind: "wall", d: "M0 0H1000" }] });
		await db().insert(planSpaces).values([
			{ id: "sp_201", planId: "plan_2", roomId: roomId("201"), kind: "guestroom", label: "201", polygonJson: [[0, 0], [100, 0], [100, 80], [0, 80]], labelX: 50, labelY: 40 },
			{ id: "sp_cor", planId: "plan_2", roomId: null, kind: "corridor", label: "Corridor", polygonJson: [[0, 80], [1000, 80], [1000, 120], [0, 120]], labelX: 500, labelY: 100 },
		]);
		const maya = await signOn("maya");
		const res = await maya.get("/floors/floor_2/plan");
		expect(res.status).toBe(200);
		expect(endpoints.floorPlan.response.safeParse(res.json).success).toBe(true);
		expect(res.json.floor).toMatchObject({ id: "floor_2", number: 2, roomCount: 4 });
		expect(res.json.plan).toMatchObject({ width: 1000, height: 600, decor: [{ kind: "wall" }] });
		expect(res.json.plan.spaces.map((s: any) => [s.label, s.roomId, s.kind])).toEqual([
			["201", "room_201", "guestroom"],
			["Corridor", null, "corridor"],
		]);
		expect(JSON.stringify(res.json)).not.toContain("condition");
	});

	it("refuses another hotel's floors and unknown ones", async () => {
		const maya = await signOn("maya");
		expect((await maya.get(`/properties/${P2}/floors`)).json.error.code).toBe("WRONG_PROPERTY");
		expect((await maya.get("/floors/p2_floor_1/plan")).json.error.code).toBe("WRONG_PROPERTY");
		expect((await maya.get("/floors/nope/plan")).status).toBe(404);
		expect((await maya.get("/floors/floor_1/plan")).status).toBe(404); // no plan drawn
	});
});

describe("board", () => {
	it("shows rooms with their jobs, derived 'in cleaning', and status codes", async () => {
		await db().update(rooms).set({ occupancy: "occupied" }).where(eq(rooms.id, roomId("102")));
		await db().update(rooms).set({ outOfOrder: true }).where(eq(rooms.id, roomId("104")));
		await db().update(rooms).set({ condition: "ready" }).where(eq(rooms.id, roomId("302")));
		const cleaning = await addJob("101", { assigneeId: "maya", state: "in_progress", startedAt: Date.now() - 60_000 });
		await addJob("101", { kind: "strip", assigneeId: "jordan", plannedMinutes: 5 });
		await addJob("101", { kind: "work_order", priority: "high" });
		await addJob("102");
		const maya = await signOn("maya");

		const res = await maya.get(`/properties/${P1}/board`);
		expect(res.status).toBe(200);
		expect(endpoints.board.response.safeParse(res.json).success).toBe(true);
		expect(res.json).toMatchObject({ revision: 10, demoNow: DEMO_NOW_MS, serviceDate: DEMO_DATE, property: { id: P1, floorCount: 3, roomCount: 10, limits: { maxRooms: 3 } } });
		const room = (number: string) => res.json.rooms.find((r: any) => r.number === number);
		expect(res.json.rooms.map((r: any) => r.number)).toEqual(["101", "102", "103", "104", "201", "202", "203", "204", "301", "302"]);
		// "in cleaning" is derived from the in-progress clean; the stored condition stays dirty
		expect(room("101")).toMatchObject({ inCleaning: true, condition: "dirty", statusCode: "VD", floorNumber: 1 });
		expect(room("101").jobs.map((j: any) => j.kind)).toEqual(["clean", "strip", "work_order"]);
		expect(room("101").jobs[0]).toMatchObject({ id: cleaning, state: "in_progress", assigneeId: "maya" });
		expect(room("102")).toMatchObject({ inCleaning: false, statusCode: "OD" });
		expect(room("104").statusCode).toBe("OOO");
		expect(room("302")).toMatchObject({ statusCode: "VR", jobs: [] });
	});

	it("shows every worker's workload against each limit", async () => {
		await addJob("101", { assigneeId: "maya", category: "checkout", plannedMinutes: 45 });
		await addJob("201", { assigneeId: "maya", state: "completed", completedAt: Date.now() });
		await addJob("202", { assigneeId: "maya", state: "in_progress", startedAt: Date.now(), id: "job_running" });
		await addJob("301", { kind: "work_order", assigneeId: "sam", plannedMinutes: 20 });
		const jordan = await signOn("jordan");

		const { json } = await jordan.get(`/properties/${P1}/board`);
		const worker = (id: string) => json.workers.find((w: any) => w.id === id);
		expect(json.workers.map((w: any) => w.id)).toEqual(["jordan", "alex", "maya", "priya", "sam", "omar", "nina"]);
		expect(worker("maya")).toMatchObject({
			name: "Maya Chen",
			initials: "MC",
			role: "housekeeper",
			shiftState: "on",
			limits: { maxRooms: 3, maxCheckouts: 2, maxFloors: 2 },
			// 5 AM – 1 PM shift at 9:41: 199 minutes left; the completed clean no longer counts as planned time
			workload: { plannedMinutes: 75, minutesLeft: 199, rooms: 3, checkouts: 1, floors: 2, floorIds: ["floor_1", "floor_2"], roomsDone: 1, openJobs: 2 },
			currentJobId: "job_running",
		});
		expect(worker("sam")).toMatchObject({ role: "maintenance", workload: { plannedMinutes: 20, rooms: 0, openJobs: 1 }, currentJobId: null });
		expect(worker("omar")).toMatchObject({ shiftState: "ended", workload: { minutesLeft: 0 } });
		expect(worker("nina")).toMatchObject({ shiftState: "none", shift: null });
		expect(worker("jordan")).toMatchObject({ role: "supervisor", shiftState: "on" });
	});

	it("applies a worker's own limits over the hotel's", async () => {
		const { staff } = await import("../../src/db/schema");
		await db().update(staff).set({ maxRooms: 8, maxFloors: 1 }).where(eq(staff.id, "priya"));
		const jordan = await signOn("jordan");
		const { json } = await jordan.get(`/properties/${P1}/board`);
		expect(json.workers.find((w: any) => w.id === "priya").limits).toEqual({ maxRooms: 8, maxCheckouts: 2, maxFloors: 1 });
	});

	it("states unassigned rooms separately in the hotel totals", async () => {
		await db().update(rooms).set({ occupancy: "occupied" }).where(eq(rooms.id, roomId("102")));
		await db().update(rooms).set({ outOfOrder: true }).where(eq(rooms.id, roomId("104")));
		await db().update(rooms).set({ condition: "ready" }).where(eq(rooms.id, roomId("302")));
		await addJob("101", { assigneeId: "maya", category: "checkout" });
		await addJob("102", { assigneeId: "maya", state: "completed" });
		await addJob("103"); // unassigned
		await addJob("201", { category: "checkout" }); // unassigned
		await addJob("202", { assigneeId: "priya" });
		const jordan = await signOn("jordan");

		const { json } = await jordan.get(`/properties/${P1}/board`);
		expect(json.totals).toEqual({
			rooms: 10,
			occupied: 1,
			dirty: 9,
			ready: 1,
			outOfOrder: 1,
			assignedRooms: 3,
			assignedRoomsDone: 1,
			unassignedRooms: 2,
			departures: 2,
			stayovers: 1,
		});
	});

	it("is readable by any staff role of the hotel and nobody else", async () => {
		const [sam, lena] = await Promise.all([signOn("sam"), signOn("p2_hk", P2)]);
		expect((await sam.get(`/properties/${P1}/board`)).status).toBe(200);
		expect((await lena.get(`/properties/${P1}/board`)).json.error.code).toBe("WRONG_PROPERTY");
		expect((await lena.get(`/properties/${P2}/board`)).json.rooms).toHaveLength(1);
		expect((await sam.get(`/properties/${P1}/activity`)).status).toBe(200);
		expect((await lena.get(`/properties/${P1}/activity`)).json.error.code).toBe("WRONG_PROPERTY");
	});

	it("only counts jobs of the service date", async () => {
		await addJob("101", { assigneeId: "maya", serviceDate: "2026-10-21", state: "completed" });
		const jordan = await signOn("jordan");
		const { json } = await jordan.get(`/properties/${P1}/board`);
		expect(json.rooms[0].jobs).toEqual([]);
		expect(json.workers.find((w: any) => w.id === "maya").workload.rooms).toBe(0);
	});
});
