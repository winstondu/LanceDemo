/** The mock hotel as data: consistency rules, totals, and one tap per "Can't assign" reason. */
import { DEMO_NOW_MS, computeTotals, evaluateAssignment, resolveLimits, statusCodeOf, toBoardRoom, type Job, type Room } from "@lance/shared";
import { describe, expect, it } from "vitest";
import { seedData } from "../../src/seed";
import { CAN_ASSIGN_CASES, CANT_ASSIGN_CASES, DEMO_HOTEL_ID, HARBOR_INN_ID, checkSeed, seedWorkloads, toJobShape, type SeedData } from "../../src/seed/hotel";

const data = seedData(Date.UTC(2026, 11, 28, 12));

function hotelView(seed: SeedData, propertyId: string) {
	const property = seed.properties.find((p) => p.id === propertyId)!;
	const rooms = seed.rooms.filter((r) => r.propertyId === propertyId);
	const jobs = seed.jobs.filter((j) => j.propertyId === propertyId).map(toJobShape);
	const floorNumber = new Map(seed.floors.map((f) => [f.id, f.number]));
	const boardRooms = rooms.map((r) => {
		const room: Room = { id: r.id, propertyId: r.propertyId, floorId: r.floorId, number: r.number, roomType: r.roomType, occupancy: r.occupancy, condition: r.condition, outOfOrder: r.outOfOrder ?? false, checkoutDate: r.checkoutDate ?? null };
		return toBoardRoom(room, floorNumber.get(r.floorId)!, jobs.filter((j) => j.roomId === r.id));
	});
	return { property, rooms, jobs, boardRooms, totals: computeTotals(boardRooms) };
}

/** Tap `roomNumber` with `workerId` selected, as the server would evaluate it. */
function tap(seed: SeedData, jobs: Job[], workerId: string, roomNumber: string) {
	const person = seed.staff.find((s) => s.id === workerId)!;
	const property = seed.properties.find((p) => p.id === person.propertyId)!;
	const room = seed.rooms.find((r) => r.propertyId === property.id && r.number === roomNumber)!;
	return evaluateAssignment({
		action: "assign",
		room: { id: room.id, number: room.number, floorId: room.floorId, outOfOrder: room.outOfOrder ?? false },
		worker: { id: person.id, name: person.name, role: person.role, shift: seed.shifts.find((s) => s.staffId === person.id) ?? null, limits: resolveLimits(property, person) },
		jobs,
		floorOfRoom: Object.fromEntries(seed.rooms.map((r) => [r.id, r.floorId])),
		staffNames: Object.fromEntries(seed.staff.map((s) => [s.id, s.name])),
		demoNow: property.demoNow,
	});
}
const give = (jobs: Job[], jobId: string, workerId: string) => jobs.map((j) => (j.id === jobId ? { ...j, assigneeId: workerId } : j));

describe("the mock hotels", () => {
	it("keep every consistency rule", () => {
		expect(checkSeed(data)).toEqual([]);
	});

	it("catch a broken seed (the rules are not vacuous)", () => {
		const broken: SeedData = structuredClone(data);
		broken.rooms.find((r) => r.id === "room_104")!.occupancy = "vacant"; // a stayover in a vacant room
		broken.jobs.find((j) => j.id === "job_strip_103")!.assigneeId = "staff_maya"; // a strip not with the supervisor
		broken.jobs.find((j) => j.id === "job_clean_505")!.assigneeId = "staff_luis"; // pushes Luis over the time limit
		const problems = checkSeed(broken).join("\n");
		expect(problems).toContain("104: a stayover clean in a vacant room");
		expect(problems).toContain("103: the strip is not with the supervisor");
		expect(problems).toContain("Luis Ortega: 215 minutes planned, 199 left");
	});

	it("Demo Hotel has 5 floors and 58 rooms: 8, 14, 14, 14, 8", () => {
		const floors = data.floors.filter((f) => f.propertyId === DEMO_HOTEL_ID).sort((a, b) => a.number - b.number);
		expect(floors.map((f) => data.rooms.filter((r) => r.floorId === f.id).length)).toEqual([8, 14, 14, 14, 8]);
		expect(data.rooms.filter((r) => r.propertyId === DEMO_HOTEL_ID)).toHaveLength(58);
		expect(data.floors.filter((f) => f.propertyId === HARBOR_INN_ID)).toHaveLength(1);
		expect(data.properties.find((p) => p.id === DEMO_HOTEL_ID)).toMatchObject({ name: "Demo Hotel", demoNow: DEMO_NOW_MS, maxRooms: 10, maxCheckouts: 6, maxFloors: 2 });
	});

	it("keeps the rooms of the video: numbers, room types, clean types and starting statuses", () => {
		const of = (n: string) => {
			const room = data.rooms.find((r) => r.id === `room_${n}`)!;
			const clean = data.jobs.find((j) => j.id === `job_clean_${n}`);
			return `${room.roomType} ${statusCodeOf({ ...room, outOfOrder: room.outOfOrder ?? false })} ${clean?.cleanType ?? "-"} ${clean?.assigneeId ?? "-"}`;
		};
		expect(of("103")).toBe("KING VD full_service staff_maya");
		expect(of("104")).toBe("QNQN OD refresh staff_maya");
		expect(of("105")).toBe("KING OD refresh staff_maya");
		expect(of("106")).toBe("SUITE VD full_service staff_maya");
		expect(of("207")).toBe("KING VD refresh -");
		expect(of("306")).toBe("SUITE VD refresh -");
		// the property board of the video, before Maya cleans 103
		const codes = Object.fromEntries(["101", "102", "107", "201", "202", "203", "204", "205", "206", "301", "303", "304", "305"].map((n) => [n, of(n).split(" ")[1]]));
		expect(codes).toEqual({ "101": "VR", "102": "VC", "107": "OC", "201": "VR", "202": "OC", "203": "VC", "204": "OD", "205": "VD", "206": "OD", "301": "VR", "303": "OD", "304": "VD", "305": "OD" });
		expect(data.jobs.find((j) => j.id === "job_clean_103")).toMatchObject({ plannedMinutes: 30, priority: "standard", category: "checkout" });
		expect(data.jobs.find((j) => j.id === "job_wo_305_ac")).toMatchObject({ title: "AC not cooling", priority: "high", state: "in_progress", assigneeId: "staff_sam" });
	});

	it("has self-consistent totals", () => {
		const { totals, jobs, boardRooms } = hotelView(data, DEMO_HOTEL_ID);
		expect(totals).toEqual({ rooms: 58, occupied: 33, dirty: 35, ready: 4, outOfOrder: 1, assignedRooms: 45, assignedRoomsDone: 20, unassignedRooms: 10, departures: 25, stayovers: 30 });
		// every clean is a departure or a stayover, and assigned + unassigned covers every clean
		const cleans = jobs.filter((j) => j.kind === "clean");
		expect(cleans).toHaveLength(55);
		expect(totals.departures + totals.stayovers).toBe(cleans.length);
		expect(totals.assignedRooms + totals.unassignedRooms).toBe(cleans.length);
		// the crew's rooms add up to the hotel's assigned rooms
		const crew = seedWorkloads(data, DEMO_HOTEL_ID).filter((w) => w.person.role === "housekeeper");
		expect(crew.reduce((sum, w) => sum + w.workload.rooms, 0)).toBe(totals.assignedRooms);
		expect(crew.reduce((sum, w) => sum + w.workload.roomsDone, 0)).toBe(totals.assignedRoomsDone);
		// unassigned dirty rooms on several floors
		const unassigned = boardRooms.filter((r) => r.jobs.some((j) => j.kind === "clean" && j.assigneeId === null));
		expect(unassigned.map((r) => r.number)).toEqual(["207", "210", "302", "303", "304", "305", "306", "407", "413", "505"]);
		expect(new Set(unassigned.map((r) => r.floorNumber)).size).toBe(4);
		// work in every state, for every kind
		for (const kind of ["clean", "strip", "work_order"] as const) {
			const states = new Set(jobs.filter((j) => j.kind === kind).map((j) => j.state));
			expect([...states].sort()).toEqual(kind === "strip" ? ["completed", "not_started"] : ["completed", "in_progress", "not_started"]);
		}
		expect(jobs.every((j) => j.plannedMinutes > 0)).toBe(true);
	});

	it("puts each person where the demo needs them", () => {
		const by = Object.fromEntries(seedWorkloads(data, DEMO_HOTEL_ID).map((w) => [w.person.id.replace("staff_", ""), w]));
		const bars = (key: string) => {
			const w = by[key]!;
			return `${w.workload.plannedMinutes}/${w.workload.minutesLeft} min, ${w.workload.rooms}/${w.limits.maxRooms} rooms, ${w.workload.checkouts}/${w.limits.maxCheckouts} checkouts, ${w.workload.floors}/${w.limits.maxFloors} floors, ${w.workload.roomsDone} done`;
		};
		expect(bars("maya")).toBe("105/199 min, 7/10 rooms, 3/6 checkouts, 1/2 floors, 3 done"); // 4 rooms left, 3 done today, as in the video
		expect(bars("priya")).toBe("80/199 min, 6/10 rooms, 3/4 checkouts, 1/2 floors, 3 done"); // one checkout short (own limit)
		expect(bars("grace")).toBe("155/199 min, 10/10 rooms, 4/6 checkouts, 2/2 floors, 4 done"); // at the rooms limit
		expect(bars("aisha")).toBe("140/199 min, 9/10 rooms, 3/6 checkouts, 2/2 floors, 4 done"); // at the floors limit
		expect(bars("luis")).toBe("185/199 min, 6/10 rooms, 2/6 checkouts, 1/2 floors, 2 done"); // at the time limit
		expect(bars("dana")).toBe("55/199 min, 5/10 rooms, 1/6 checkouts, 1/2 floors, 2 done"); // free
		expect(bars("rosa")).toBe("0/0 min, 2/10 rooms, 1/6 checkouts, 1/2 floors, 2 done"); // shift ended
		expect(by.sam!.workload).toMatchObject({ plannedMinutes: 175, minutesLeft: 199, openJobs: 5 });
		expect(by.ben!.workload).toMatchObject({ plannedMinutes: 30, openJobs: 1 });
		expect(by.jordan!.workload).toMatchObject({ openJobs: 10 }); // the open strips
		expect(by.rosa!.shiftState).toBe("ended");
		expect(by.tomas!.shiftState).toBe("not_started");
		expect(Object.values(by).filter((w) => w.shiftState !== "on").map((w) => w.person.name)).toEqual(["Rosa Alvarez", "Tomas Reyes"]);
		// access states
		const person = (id: string) => data.staff.find((s) => s.id === id)!;
		expect(person("staff_tomas")).toMatchObject({ pin: null, lockedAt: null });
		expect(person("staff_grace")).toMatchObject({ pin: "9999", failedPinCount: 5 });
		expect(person("staff_grace").lockedAt).not.toBeNull();
		expect(data.staff.filter((s) => s.lockedAt != null || s.pin === null).map((s) => s.name)).toEqual(["Grace Lin", "Tomas Reyes"]);
		// exactly one clean has a running timer, and it runs on real time
		const running = data.jobs.filter((j) => j.kind === "clean" && j.state === "in_progress");
		expect(running.map((j) => j.id)).toEqual(["job_clean_402"]);
		expect(Date.UTC(2026, 11, 28, 12) - running[0]!.startedAt!).toBe((12 * 60 + 40) * 1000);
		// Maya and Priya have nothing in progress, so the video's flows can start a clean
		expect(data.jobs.filter((j) => j.state === "in_progress").map((j) => j.assigneeId).sort()).toEqual(["staff_aisha", "staff_sam"]);
	});

	it("shows every Can't assign reason with one tap", () => {
		const base = hotelView(data, DEMO_HOTEL_ID).jobs;
		const afterMainStory = give(base, "job_clean_207", "staff_priya");
		for (const c of CANT_ASSIGN_CASES) {
			const result = tap(data, c.note ? afterMainStory : base, c.worker, c.room);
			expect(result, `${c.worker} taps ${c.room}`).toMatchObject({ ok: false, code: c.code, message: c.message });
		}
		const codes = new Set(CANT_ASSIGN_CASES.map((c) => c.code));
		for (const code of ["LIMIT_TIME", "LIMIT_ROOMS", "LIMIT_CHECKOUTS", "LIMIT_FLOORS", "NO_MATCHING_WORK", "WORK_IN_PROGRESS", "WORK_DONE", "ROOM_OUT_OF_ORDER", "WORKER_OFF_SHIFT"]) expect(codes.has(code), code).toBe(true);
		expect(tap(data, base, "staff_jordan", "207")).toMatchObject({ ok: false, code: "WORKER_NOT_ASSIGNABLE" });
	});

	it("lets the main story and its variations through", () => {
		const base = hotelView(data, DEMO_HOTEL_ID).jobs;
		for (const c of CAN_ASSIGN_CASES) expect(tap(data, base, c.worker, c.room), `${c.worker} taps ${c.room}`).toMatchObject({ ok: true, result: c.result });
		expect(tap(data, base, "staff_priya", "207")).toMatchObject({ message: "207 assigned to Priya" });
		expect(tap(data, base, "staff_dana", "204")).toMatchObject({ message: "204 moved from Priya to Dana" });
		// reaching a limit exactly is allowed, the next one is refused
		const mayaOnTwoFloors = give(base, "job_clean_303", "staff_maya");
		expect(tap(data, mayaOnTwoFloors, "staff_maya", "407")).toMatchObject({ ok: false, code: "LIMIT_FLOORS" });
		const samFull = give(base, "job_wo_413_closer", "staff_sam");
		expect(tap(data, samFull, "staff_sam", "501")).toMatchObject({ ok: false, code: "LIMIT_TIME", message: "Can't assign: Sam has 190 of 199 minutes planned, and this needs 30." });
		// every unassigned room that can be cleaned has at least one housekeeper who may take it
		const { boardRooms } = hotelView(data, DEMO_HOTEL_ID);
		const housekeepers = data.staff.filter((s) => s.propertyId === DEMO_HOTEL_ID && s.role === "housekeeper");
		for (const room of boardRooms.filter((r) => !r.outOfOrder && r.jobs.some((j) => j.kind === "clean" && j.assigneeId === null))) {
			expect(housekeepers.some((h) => tap(data, base, h.id, room.number).ok), `someone can take ${room.number}`).toBe(true);
		}
	});

	it("Harbor Inn is a small second hotel with its own people", () => {
		const { totals } = hotelView(data, HARBOR_INN_ID);
		expect(totals).toMatchObject({ rooms: 6, assignedRooms: 5, assignedRoomsDone: 2, unassignedRooms: 1 });
		expect(data.staff.filter((s) => s.propertyId === HARBOR_INN_ID).map((s) => s.name)).toEqual(["Casey Morgan", "Lena Fischer", "Marco Silva", "Pat Nguyen"]);
		expect(data.staff.filter((s) => s.propertyId === DEMO_HOTEL_ID).map((s) => s.name).slice(0, 5)).toEqual(["Jordan Blake", "Maya Chen", "Priya Patel", "Rosa Alvarez", "Sam Okafor"]);
	});
});
