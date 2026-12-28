/**
 * The mock hotels, as data. OWNER: seed stream.
 *
 * Pure: no database and no Workers imports, so tests and scripts can build and check the seed
 * without a runtime. seed/index.ts turns `buildSeed()` into rows; docs/DEMO_DATA.md describes it
 * for people. `checkSeed()` holds the consistency rules of PROPOSED.md ("How demo inconsistencies
 * are handled") and of docs/CONTRACT.md §9; test/seed runs it.
 *
 * Times: the demo clock is frozen at 9:41 AM on DEMO_DATE. Finished work carries demo-date times
 * (the morning before 9:41). Work in progress is the exception: timers run on REAL time, so
 * `startedAt` of an in-progress job is `realNow - elapsed`.
 */
import {
	DEMO_ADMIN,
	DEMO_DATE,
	DEMO_HOTEL_NAME,
	DEMO_NOW_MS,
	DEMO_TIMEZONE,
	computeWorkload,
	demoLocalTime,
	resolveLimits,
	shiftStateAt,
	type AvatarColor,
	type CleanType,
	type FloorPlanImport,
	type Job,
	type JobSnapshot,
	type Priority,
	type StaffRole,
	type WorkOrderSource,
} from "@lance/shared";
import type { adminProperties, admins, events, floorPlans, floors, jobs, notes, planSpaces, properties, rooms, shifts, staff } from "../db/schema";

// ───────────────────────────── ids ─────────────────────────────

export const DEMO_HOTEL_ID = "prop_demo_hotel";
export const HARBOR_INN_ID = "prop_harbor_inn";
export const HARBOR_INN_NAME = "Harbor Inn";
export const DEMO_ADMIN_ID = "admin_winston";

// ───────────────────────────── people ─────────────────────────────

export interface SeedPerson {
	id: string;
	propertyId: string;
	name: string;
	role: StaffRole;
	avatarColor: AvatarColor;
	/** The seeded 4-digit PIN, or null for someone who has not created one yet. */
	pin: string | null;
	/** Hotel-local [hour, minute] on the demo date. */
	shift: { from: [number, number]; to: [number, number] };
	/** Seeded already locked out (five wrong PINs). */
	locked?: boolean;
	limits?: { maxRooms?: number; maxCheckouts?: number; maxFloors?: number };
	/** One line for docs/DEMO_DATA.md and the demo menu. */
	about: string;
}

const DAY: SeedPerson["shift"] = { from: [5, 0], to: [13, 0] };

/** Sign-on order: the five people from the video first, as on its "Who are you?" screen. */
export const DEMO_HOTEL_STAFF: readonly SeedPerson[] = [
	{ id: "staff_jordan", propertyId: DEMO_HOTEL_ID, name: "Jordan Blake", role: "supervisor", avatarColor: "teal", pin: "4444", shift: DAY, about: "Supervisor. Opens the map; owns the strips." },
	{ id: "staff_maya", propertyId: DEMO_HOTEL_ID, name: "Maya Chen", role: "housekeeper", avatarColor: "sage", pin: "1111", shift: DAY, about: "Floor 1. Nothing in progress: start and complete 103 as in the video. One floor short of the floors limit." },
	{ id: "staff_priya", propertyId: DEMO_HOTEL_ID, name: "Priya Patel", role: "housekeeper", avatarColor: "mauve", pin: "2222", shift: DAY, limits: { maxCheckouts: 4 }, about: "Floor 2. One checkout short of her own limit of 4: 207 fills it." },
	{ id: "staff_rosa", propertyId: DEMO_HOTEL_ID, name: "Rosa Alvarez", role: "housekeeper", avatarColor: "slate", pin: "3333", shift: { from: [5, 0], to: [9, 30] }, about: "Half shift, ended at 9:30 AM. Her unfinished floor 3 rooms are unassigned." },
	{ id: "staff_sam", propertyId: DEMO_HOTEL_ID, name: "Sam Okafor", role: "maintenance", avatarColor: "clay", pin: "5555", shift: DAY, about: "Maintenance. Working on the AC in 305; 175 of 199 minutes planned." },
	{ id: "staff_dana", propertyId: DEMO_HOTEL_ID, name: "Dana Kim", role: "housekeeper", avatarColor: "rose", pin: "6666", shift: DAY, about: "Floor 2. Plenty of room: the easy person to assign to." },
	{ id: "staff_luis", propertyId: DEMO_HOTEL_ID, name: "Luis Ortega", role: "housekeeper", avatarColor: "indigo", pin: "7777", shift: DAY, about: "Floor 5 suites. 185 of 199 minutes planned: at the time limit." },
	{ id: "staff_aisha", propertyId: DEMO_HOTEL_ID, name: "Aisha Bello", role: "housekeeper", avatarColor: "gold", pin: "8888", shift: DAY, about: "Floors 4 and 5: at the floors limit. Cleaning 402 right now (timer running)." },
	{ id: "staff_grace", propertyId: DEMO_HOTEL_ID, name: "Grace Lin", role: "housekeeper", avatarColor: "olive", pin: "9999", shift: DAY, locked: true, about: "Floors 3 and 4: at 10 of 10 rooms. Locked out after five wrong PINs." },
	{ id: "staff_ben", propertyId: DEMO_HOTEL_ID, name: "Ben Carter", role: "maintenance", avatarColor: "sky", pin: "1212", shift: DAY, about: "Maintenance with a light day: takes any open work order." },
	{ id: "staff_tomas", propertyId: DEMO_HOTEL_ID, name: "Tomas Reyes", role: "housekeeper", avatarColor: "plum", pin: null, shift: { from: [13, 0], to: [21, 0] }, about: "New hire on the 1 PM shift. Account created by the admin, no PIN yet." },
];

export const HARBOR_INN_STAFF: readonly SeedPerson[] = [
	{ id: "staff_hi_casey", propertyId: HARBOR_INN_ID, name: "Casey Morgan", role: "supervisor", avatarColor: "teal", pin: "1010", shift: DAY, about: "Supervisor." },
	{ id: "staff_hi_lena", propertyId: HARBOR_INN_ID, name: "Lena Fischer", role: "housekeeper", avatarColor: "rose", pin: "2020", shift: DAY, about: "Housekeeper." },
	{ id: "staff_hi_marco", propertyId: HARBOR_INN_ID, name: "Marco Silva", role: "housekeeper", avatarColor: "indigo", pin: "3030", shift: DAY, about: "Housekeeper." },
	{ id: "staff_hi_pat", propertyId: HARBOR_INN_ID, name: "Pat Nguyen", role: "maintenance", avatarColor: "clay", pin: "4040", shift: DAY, about: "Maintenance." },
];

export const SEED_STAFF: readonly SeedPerson[] = [...DEMO_HOTEL_STAFF, ...HARBOR_INN_STAFF];
export const SEED_STAFF_IDS: readonly string[] = SEED_STAFF.map((p) => p.id);

// ───────────────────────────── rooms and work ─────────────────────────────

type Status = "VR" | "VC" | "VD" | "OC" | "OD";
type WorkState = "todo" | "doing" | "done";
/** [clean type, planned minutes, who (staff id suffix) or null, state] */
type CleanSpec = [CleanType, number, string | null, WorkState];
interface RoomSpec {
	number: string;
	type: string;
	status: Status;
	/** The guest checks out today: the clean is a checkout. */
	co?: boolean;
	ooo?: boolean;
	clean?: CleanSpec;
	strip?: "todo" | "done";
}
const room = (number: string, type: string, status: Status, rest: Omit<RoomSpec, "number" | "type" | "status"> = {}): RoomSpec => ({ number, type, status, ...rest });

/**
 * Planned minutes: checkout full service 30 (suite 45, penthouse 60); stayover full service 25
 * (suite 35, penthouse 45); refresh 15 (suite 20).
 *
 * Rooms 101–107, 201–207 and 301–306 exist in the video; their numbers, room types (103, 104,
 * 105, 106, 207, 306 are legible there) and clean types are kept. Their statuses are the video's
 * starting state (103 still dirty, 207 and 306 unassigned) except where the proposal's examples
 * need something else: 302 is out of order and Rosa's shift has ended.
 */
const DEMO_HOTEL_ROOMS: readonly RoomSpec[] = [
	// ── Floor 1: Maya ──
	room("101", "KING", "VR"), // ready since yesterday: "101 doesn't need a clean"
	room("102", "KING", "VC", { co: true, clean: ["full_service", 30, "maya", "done"], strip: "done" }),
	room("103", "KING", "VD", { co: true, clean: ["full_service", 30, "maya", "todo"], strip: "todo" }),
	room("104", "QNQN", "OD", { clean: ["refresh", 15, "maya", "todo"] }),
	room("105", "KING", "OD", { clean: ["refresh", 15, "maya", "todo"] }),
	room("106", "SUITE", "VD", { co: true, clean: ["full_service", 45, "maya", "todo"], strip: "done" }),
	room("107", "QNQN", "OC", { clean: ["refresh", 15, "maya", "done"] }),
	room("108", "KING", "OC", { clean: ["refresh", 15, "maya", "done"] }),
	// ── Floor 2: Priya (north side), Dana (south and west) ──
	room("201", "KING", "VR", { co: true, clean: ["full_service", 30, "priya", "done"], strip: "done" }),
	room("202", "QNQN", "OC", { clean: ["refresh", 15, "priya", "done"] }),
	room("203", "KING", "VC", { co: true, clean: ["full_service", 30, "priya", "done"], strip: "done" }),
	room("204", "QNQN", "OD", { clean: ["refresh", 15, "priya", "todo"] }),
	room("205", "KING", "VD", { co: true, clean: ["full_service", 30, "priya", "todo"], strip: "todo" }),
	room("206", "SUITE", "OD", { clean: ["full_service", 35, "priya", "todo"] }),
	room("207", "KING", "VD", { co: true, clean: ["refresh", 20, null, "todo"], strip: "todo" }), // the room Jordan gives to Priya
	room("208", "KING", "OD", { clean: ["refresh", 15, "dana", "todo"] }),
	room("209", "QNQN", "OD", { clean: ["refresh", 15, "dana", "todo"] }),
	room("210", "SUITE", "VD", { co: true, clean: ["full_service", 45, null, "todo"], strip: "todo" }),
	room("211", "KING", "OC", { clean: ["refresh", 15, "dana", "done"] }),
	room("212", "QNQN", "OD", { clean: ["full_service", 25, "dana", "todo"] }),
	room("213", "KING", "VC", { co: true, clean: ["full_service", 30, "dana", "done"], strip: "done" }),
	room("214", "SUITE", "OC"), // guest declined service today
	// ── Floor 3: Rosa (gone home), Grace ──
	room("301", "KING", "VR", { co: true, clean: ["full_service", 30, "rosa", "done"], strip: "done" }),
	room("302", "QNQN", "VD", { co: true, ooo: true, clean: ["full_service", 30, null, "todo"], strip: "todo" }), // out of order: ceiling leak
	room("303", "KING", "OD", { clean: ["refresh", 15, null, "todo"] }),
	room("304", "KING", "VD", { co: true, clean: ["full_service", 30, null, "todo"], strip: "done" }),
	room("305", "QNQN", "OD", { clean: ["refresh", 15, null, "todo"] }), // the AC work order from the video
	room("306", "SUITE", "VD", { co: true, clean: ["refresh", 20, null, "todo"], strip: "todo" }),
	room("307", "KING", "OC", { clean: ["refresh", 15, "grace", "done"] }),
	room("308", "SUITE", "OD", { clean: ["full_service", 35, "grace", "todo"] }),
	room("309", "STUD", "OC", { clean: ["refresh", 15, "grace", "done"] }),
	room("310", "STUD", "VD", { co: true, clean: ["full_service", 30, "grace", "todo"], strip: "done" }),
	room("311", "KING", "OD", { clean: ["refresh", 15, "grace", "todo"] }),
	room("312", "KING", "OC", { clean: ["refresh", 15, "grace", "done"] }),
	room("313", "QNQN", "VC", { co: true, clean: ["full_service", 30, "grace", "done"], strip: "done" }),
	room("314", "SUITE", "OC", { clean: ["full_service", 35, "rosa", "done"] }),
	// ── Floor 4: Aisha, Grace (the two due-outs) ──
	room("401", "KNGA", "OD", { clean: ["refresh", 15, "aisha", "todo"] }),
	room("402", "KNGA", "VD", { co: true, clean: ["full_service", 30, "aisha", "doing"], strip: "done" }), // in cleaning, timer running
	room("403", "QNQC", "OC", { clean: ["refresh", 15, "aisha", "done"] }),
	room("404", "QNQC", "OC", { clean: ["refresh", 15, "aisha", "done"] }),
	room("405", "KING", "VC", { co: true, clean: ["full_service", 30, "aisha", "done"], strip: "done" }),
	room("406", "KING", "OD", { clean: ["refresh", 15, "aisha", "todo"] }),
	room("407", "KING", "VD", { co: true, clean: ["full_service", 30, null, "todo"], strip: "todo" }),
	room("408", "QNQC", "OD", { co: true, clean: ["full_service", 30, "grace", "todo"] }), // due out: still occupied
	room("409", "QNQC", "OD", { co: true, clean: ["full_service", 30, "grace", "todo"] }), // due out: still occupied
	room("410", "SUITE", "VR"), // ready since yesterday
	room("411", "QNQC", "OD", { clean: ["refresh", 15, "grace", "todo"] }),
	room("412", "QNQC", "OC", { clean: ["refresh", 15, "aisha", "done"] }),
	room("413", "KING", "VD", { co: true, clean: ["full_service", 30, null, "todo"], strip: "todo" }),
	room("414", "SUITE", "OD", { clean: ["full_service", 35, "aisha", "todo"] }),
	// ── Floor 5: Luis, one suite for Aisha ──
	room("501", "SUITE", "OD", { clean: ["full_service", 35, "luis", "todo"] }),
	room("502", "SUITE", "VD", { co: true, clean: ["full_service", 45, "luis", "todo"], strip: "done" }),
	room("503", "PENT", "VD", { co: true, clean: ["full_service", 60, "luis", "todo"], strip: "todo" }),
	room("504", "SUITE", "OC", { clean: ["refresh", 20, "luis", "done"] }),
	room("505", "STUD", "VD", { co: true, clean: ["full_service", 30, null, "todo"], strip: "todo" }),
	room("506", "PENT", "OD", { clean: ["full_service", 45, "luis", "todo"] }),
	room("507", "SUITE", "OC", { clean: ["refresh", 20, "luis", "done"] }),
	room("508", "SUITE", "VD", { co: true, clean: ["full_service", 45, "aisha", "todo"], strip: "done" }),
];

const HARBOR_INN_ROOMS: readonly RoomSpec[] = [
	room("101", "KING", "VD", { co: true, clean: ["full_service", 30, "hi_lena", "todo"], strip: "todo" }),
	room("102", "QNQN", "OD", { clean: ["refresh", 15, "hi_lena", "todo"] }),
	room("103", "KING", "OC", { clean: ["refresh", 15, "hi_lena", "done"] }),
	room("104", "KING", "VC", { co: true, clean: ["full_service", 30, "hi_marco", "done"], strip: "done" }),
	room("105", "QNQN", "OD", { clean: ["refresh", 15, "hi_marco", "todo"] }),
	room("106", "KING", "VD", { co: true, clean: ["full_service", 30, null, "todo"], strip: "todo" }),
];

interface WorkOrderSpec {
	key: string;
	room: string;
	title: string;
	description: string;
	priority: Priority;
	source: WorkOrderSource;
	minutes: number;
	by: string | null;
	state: WorkState;
	/** Hotel-local time it was reported, on the demo date. */
	created: [number, number];
	/** done: [start, end] on the demo date. doing: minutes it has been running (real time). */
	started?: [number, number];
	completed?: [number, number];
	runningMinutes?: number;
}

/** Every work order has planned minutes, which the time limit needs (PROPOSED.md). */
const DEMO_HOTEL_WORK_ORDERS: readonly WorkOrderSpec[] = [
	{ key: "305_ac", room: "305", title: "AC not cooling", description: "Guest says the room is warm and the unit only blows room-temperature air.", priority: "high", source: "guest", minutes: 45, by: "sam", state: "doing", created: [7, 20], runningMinutes: 113 },
	{ key: "302_leak", room: "302", title: "Water leak from ceiling", description: "Water is dripping from the bathroom ceiling. The room is out of order until this is fixed.", priority: "high", source: "staff", minutes: 60, by: null, state: "todo", created: [6, 40] },
	{ key: "106_fan", room: "106", title: "Bathroom fan rattles", description: "The extractor fan rattles when it starts. Found at yesterday's inspection.", priority: "standard", source: "inspection", minutes: 30, by: "sam", state: "todo", created: [5, 30] },
	{ key: "204_remote", room: "204", title: "TV remote not working", description: "Guest tried new batteries. The remote still does nothing.", priority: "low", source: "guest", minutes: 15, by: "sam", state: "todo", created: [8, 5] },
	{ key: "402_latch", room: "402", title: "Window latch broken", description: "The window does not lock. Fix before the next arrival.", priority: "standard", source: "staff", minutes: 45, by: "sam", state: "todo", created: [8, 50] },
	{ key: "312_shower", room: "312", title: "Low shower pressure", description: "Guest reports weak water pressure in the shower.", priority: "standard", source: "guest", minutes: 40, by: "sam", state: "todo", created: [9, 5] },
	{ key: "108_rail", room: "108", title: "Loose towel rail", description: "The towel rail by the basin has come away from the wall.", priority: "low", source: "staff", minutes: 20, by: "sam", state: "done", created: [6, 10], started: [7, 5], completed: [7, 28] },
	{ key: "503_door", room: "503", title: "Balcony door sticks", description: "The terrace door is hard to slide. A VIP arrives at 3 PM.", priority: "standard", source: "inspection", minutes: 30, by: "ben", state: "todo", created: [5, 30] },
	{ key: "211_lamp", room: "211", title: "Bedside lamp out", description: "The left bedside lamp needs a new bulb.", priority: "low", source: "guest", minutes: 15, by: "ben", state: "done", created: [7, 40], started: [7, 55], completed: [8, 8] },
	{ key: "409_sink", room: "409", title: "Sink drains slowly", description: "The bathroom sink takes minutes to empty.", priority: "standard", source: "staff", minutes: 30, by: null, state: "todo", created: [8, 30] },
	{ key: "501_minibar", room: "501", title: "Minibar not cold", description: "Guest says drinks in the minibar are warm.", priority: "standard", source: "guest", minutes: 30, by: null, state: "todo", created: [9, 10] },
	{ key: "413_closer", room: "413", title: "Squeaky door closer", description: "The entry door squeaks when it closes. Needs oil.", priority: "low", source: "inspection", minutes: 15, by: null, state: "todo", created: [5, 30] },
];

const HARBOR_INN_WORK_ORDERS: readonly WorkOrderSpec[] = [
	{ key: "105_tap", room: "105", title: "Dripping tap", description: "The basin tap drips all night.", priority: "standard", source: "guest", minutes: 30, by: "hi_pat", state: "todo", created: [8, 15] },
];

interface NoteSpec {
	/** "clean:104" or "wo:305_ac" */
	on: string;
	by: string;
	/** Hotel-local time on the demo date; or, for work that is running on real time, minutes before now. */
	at: [number, number] | { minutesAgo: number };
	body: string;
}
const DEMO_HOTEL_NOTES: readonly NoteSpec[] = [
	{ on: "clean:104", by: "jordan", at: [6, 15], body: "Guest asked for extra towels. No vacuuming before 10." },
	{ on: "clean:206", by: "jordan", at: [6, 20], body: "Late riser. Knock after 10:30." },
	{ on: "clean:302", by: "jordan", at: [6, 45], body: "Out of order until maintenance clears the leak. Do not clean yet." },
	{ on: "wo:305_ac", by: "sam", at: { minutesAgo: 61 }, body: "Filter was clogged. Cleaning the coil, then testing." },
	{ on: "clean:402", by: "aisha", at: { minutesAgo: 5 }, body: "Found a phone charger. Handed it to the front desk." },
	{ on: "clean:503", by: "jordan", at: [7, 0], body: "VIP arrival at 3 PM. Call me to inspect when it is done." },
];

/** How long the seeded in-progress clean has been running (the proposal's example panel shows 12:40). */
export const RUNNING_CLEAN_SECONDS = 12 * 60 + 40;

// ───────────────────────────── rows ─────────────────────────────

export type PropertyInsert = typeof properties.$inferInsert;
export type AdminSeed = Omit<typeof admins.$inferInsert, "passwordHash"> & { password: string };
export type StaffSeed = Omit<typeof staff.$inferInsert, "pinHash"> & { pin: string | null };

export interface SeedData {
	properties: PropertyInsert[];
	admins: AdminSeed[];
	adminProperties: Array<typeof adminProperties.$inferInsert>;
	staff: StaffSeed[];
	floors: Array<typeof floors.$inferInsert>;
	floorPlans: Array<typeof floorPlans.$inferInsert>;
	planSpaces: Array<typeof planSpaces.$inferInsert>;
	rooms: Array<typeof rooms.$inferInsert>;
	shifts: Array<typeof shifts.$inferInsert>;
	jobs: Array<typeof jobs.$inferInsert>;
	notes: Array<typeof notes.$inferInsert>;
	/** Per hotel, oldest first. `revision` here is the 1-based position; the loader adds the hotel's base revision. */
	events: Array<typeof events.$inferInsert>;
}

interface HotelSpec {
	id: string;
	name: string;
	planKey: string;
	sortOrder: number;
	limits: { maxRooms: number; maxCheckouts: number; maxFloors: number };
	/** Prefix inside ids: "" for the demo hotel (room_207), "hi_" for Harbor Inn (room_hi_101). */
	prefix: string;
	rooms: readonly RoomSpec[];
	workOrders: readonly WorkOrderSpec[];
	notes: readonly NoteSpec[];
	staff: readonly SeedPerson[];
}

export const HOTELS: readonly HotelSpec[] = [
	{ id: DEMO_HOTEL_ID, name: DEMO_HOTEL_NAME, planKey: "demo-hotel", sortOrder: 1, limits: { maxRooms: 10, maxCheckouts: 6, maxFloors: 2 }, prefix: "", rooms: DEMO_HOTEL_ROOMS, workOrders: DEMO_HOTEL_WORK_ORDERS, notes: DEMO_HOTEL_NOTES, staff: DEMO_HOTEL_STAFF },
	{ id: HARBOR_INN_ID, name: HARBOR_INN_NAME, planKey: "harbor-inn", sortOrder: 2, limits: { maxRooms: 8, maxCheckouts: 5, maxFloors: 1 }, prefix: "hi_", rooms: HARBOR_INN_ROOMS, workOrders: HARBOR_INN_WORK_ORDERS, notes: [], staff: HARBOR_INN_STAFF },
];

const at = (time: [number, number]) => demoLocalTime(DEMO_DATE, time[0], time[1]);
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;
const MIN = 60_000;
/** Accounts existed well before the demo day. */
const STAFF_CREATED_AT = demoLocalTime("2026-09-01", 9);
/** Cleans and strips are generated by the night audit. */
const HOUSEKEEPING_CREATED_AT = demoLocalTime(DEMO_DATE, 4, 30);

export function roomId(hotel: { prefix: string }, number: string): string {
	return `room_${hotel.prefix}${number}`;
}
export function floorId(hotel: { prefix: string }, number: number): string {
	return `floor_${hotel.prefix}${number}`;
}

/**
 * Every row of the mock hotels. `realNow` only affects work in progress (its timer runs on real time).
 * Deterministic otherwise, so every reset gives the same hotel.
 */
export function buildSeed(plans: FloorPlanImport, realNow: number): SeedData {
	const data: SeedData = { properties: [], admins: [], adminProperties: [], staff: [], floors: [], floorPlans: [], planSpaces: [], rooms: [], shifts: [], jobs: [], notes: [], events: [] };

	data.admins.push({ id: DEMO_ADMIN_ID, username: DEMO_ADMIN.username, name: DEMO_ADMIN.name, password: DEMO_ADMIN.password });

	for (const hotel of HOTELS) {
		data.properties.push({ id: hotel.id, name: hotel.name, timezone: DEMO_TIMEZONE, revision: 0, demoNow: DEMO_NOW_MS, ...hotel.limits, sortOrder: hotel.sortOrder });
		data.adminProperties.push({ adminId: DEMO_ADMIN_ID, propertyId: hotel.id });

		hotel.staff.forEach((person, index) => {
			data.staff.push({
				id: person.id,
				propertyId: hotel.id,
				name: person.name,
				role: person.role,
				avatarColor: person.avatarColor,
				status: "active",
				pin: person.pin,
				failedPinCount: person.locked ? 5 : 0,
				lockedAt: person.locked ? at([4, 58]) : null,
				maxRooms: person.limits?.maxRooms ?? null,
				maxCheckouts: person.limits?.maxCheckouts ?? null,
				maxFloors: person.limits?.maxFloors ?? null,
				seeded: true,
				sortOrder: index + 1,
				createdAt: STAFF_CREATED_AT,
			});
			data.shifts.push({ id: `shift_${person.id.slice("staff_".length)}`, staffId: person.id, date: DEMO_DATE, startsAt: at(person.shift.from), endsAt: at(person.shift.to) });
		});

		// building
		const plan = plans.properties.find((p) => p.key === hotel.planKey);
		if (!plan) throw new Error(`No floor plans for "${hotel.planKey}". Run: npx tsx floorplans/import.ts`);
		const floorOfRoomNumber = new Map<string, number>();
		for (const floor of plan.floors) {
			const fid = floorId(hotel, floor.number);
			const planId = `plan_${hotel.prefix}${floor.number}`;
			data.floors.push({ id: fid, propertyId: hotel.id, number: floor.number, name: floor.name });
			data.floorPlans.push({ id: planId, floorId: fid, width: floor.width, height: floor.height, decorJson: floor.decor });
			floor.spaces.forEach((space, index) => {
				if (space.roomNumber) floorOfRoomNumber.set(space.roomNumber, floor.number);
				data.planSpaces.push({
					id: space.roomNumber ? `space_${hotel.prefix}${space.roomNumber}` : `space_${hotel.prefix}${floor.number}_${index + 1}`,
					planId,
					roomId: space.roomNumber ? roomId(hotel, space.roomNumber) : null,
					kind: space.kind,
					label: space.label,
					polygonJson: space.polygon,
					labelX: space.labelX,
					labelY: space.labelY,
				});
			});
		}

		const supervisor = hotel.staff.find((p) => p.role === "supervisor")!;
		const staffId = (key: string | null) => (key === null ? null : `staff_${key}`);
		const nameOf = (id: string) => firstName(hotel.staff.find((p) => p.id === id)?.name ?? "Someone");
		const jobIdOf = new Map<string, string>();
		const hotelJobs: SeedData["jobs"] = [];
		/** Events before they get their revision: sorted by time at the end. */
		const happened: Array<{ at: number; actorId: string; type: "job.started" | "job.completed" | "job.note_added"; jobId: string; message: string }> = [];

		// rooms, cleans, strips
		const cursor = new Map<string, number>(); // next free minute per housekeeper
		let stripCursor = at([8, 30]);
		for (const spec of hotel.rooms) {
			const floorNumber = floorOfRoomNumber.get(spec.number);
			if (floorNumber === undefined) throw new Error(`Room ${spec.number} of ${hotel.name} is not on any floor plan`);
			const rid = roomId(hotel, spec.number);
			data.rooms.push({
				id: rid,
				propertyId: hotel.id,
				floorId: floorId(hotel, floorNumber),
				number: spec.number,
				roomType: spec.type,
				occupancy: spec.status[0] === "O" ? "occupied" : "vacant",
				condition: spec.status[1] === "D" ? "dirty" : spec.status[1] === "C" ? "clean" : "ready",
				outOfOrder: spec.ooo === true,
				checkoutDate: spec.co ? DEMO_DATE : null,
			});

			let cleanStartedAt: number | null = null;
			if (spec.clean) {
				const [cleanType, minutes, who, state] = spec.clean;
				const assigneeId = staffId(who);
				let startedAt: number | null = null;
				let completedAt: number | null = null;
				if (state === "done" && assigneeId) {
					startedAt = cursor.get(assigneeId) ?? at([5, 12]);
					completedAt = startedAt + (minutes - 2) * MIN;
					cursor.set(assigneeId, completedAt + 6 * MIN);
				} else if (state === "doing") {
					startedAt = realNow - RUNNING_CLEAN_SECONDS * 1000;
				}
				cleanStartedAt = startedAt;
				const id = `job_${hotel.prefix}clean_${spec.number}`;
				jobIdOf.set(`clean:${spec.number}`, id);
				hotelJobs.push({
					id,
					propertyId: hotel.id,
					roomId: rid,
					kind: "clean",
					serviceDate: DEMO_DATE,
					state: state === "done" ? "completed" : state === "doing" ? "in_progress" : "not_started",
					assigneeId,
					priority: spec.type === "PENT" ? "high" : "standard",
					plannedMinutes: minutes,
					startedAt,
					completedAt,
					version: 1,
					cleanType,
					category: spec.co ? "checkout" : "stayover",
					title: null,
					description: null,
					source: null,
					createdAt: HOUSEKEEPING_CREATED_AT,
				});
				if (assigneeId && startedAt !== null) happened.push({ at: startedAt, actorId: assigneeId, type: "job.started", jobId: id, message: `${nameOf(assigneeId)} started cleaning ${spec.number}` });
				if (assigneeId && completedAt !== null) happened.push({ at: completedAt, actorId: assigneeId, type: "job.completed", jobId: id, message: `${nameOf(assigneeId)} finished cleaning ${spec.number}` });
			}

			if (spec.strip) {
				let startedAt: number | null = null;
				let completedAt: number | null = null;
				if (spec.strip === "done") {
					// linen comes off before the clean starts; rooms not yet cleaned were stripped later in the morning
					const cleanOnDemoDay = cleanStartedAt !== null && cleanStartedAt < DEMO_NOW_MS;
					startedAt = cleanOnDemoDay ? cleanStartedAt! - 12 * MIN : stripCursor;
					completedAt = startedAt + 7 * MIN;
					if (!cleanOnDemoDay) stripCursor += 10 * MIN;
				}
				hotelJobs.push({
					id: `job_${hotel.prefix}strip_${spec.number}`,
					propertyId: hotel.id,
					roomId: rid,
					kind: "strip",
					serviceDate: DEMO_DATE,
					state: spec.strip === "done" ? "completed" : "not_started",
					assigneeId: supervisor.id,
					priority: "standard",
					plannedMinutes: 10,
					startedAt,
					completedAt,
					version: 1,
					cleanType: null,
					category: null,
					title: null,
					description: null,
					source: null,
					createdAt: HOUSEKEEPING_CREATED_AT,
				});
			}
		}

		// work orders
		for (const spec of hotel.workOrders) {
			const assigneeId = staffId(spec.by);
			const id = `job_${hotel.prefix}wo_${spec.key}`;
			jobIdOf.set(`wo:${spec.key}`, id);
			const startedAt = spec.state === "doing" ? realNow - (spec.runningMinutes ?? 0) * MIN : spec.started ? at(spec.started) : null;
			const completedAt = spec.completed ? at(spec.completed) : null;
			hotelJobs.push({
				id,
				propertyId: hotel.id,
				roomId: roomId(hotel, spec.room),
				kind: "work_order",
				serviceDate: DEMO_DATE,
				state: spec.state === "done" ? "completed" : spec.state === "doing" ? "in_progress" : "not_started",
				assigneeId,
				priority: spec.priority,
				plannedMinutes: spec.minutes,
				startedAt,
				completedAt,
				version: 1,
				cleanType: null,
				category: null,
				title: spec.title,
				description: spec.description,
				source: spec.source,
				createdAt: at(spec.created),
			});
			if (assigneeId && startedAt !== null) happened.push({ at: startedAt, actorId: assigneeId, type: "job.started", jobId: id, message: `${nameOf(assigneeId)} started "${spec.title}" in ${spec.room}` });
			if (assigneeId && completedAt !== null) happened.push({ at: completedAt, actorId: assigneeId, type: "job.completed", jobId: id, message: `${nameOf(assigneeId)} finished "${spec.title}" in ${spec.room}` });
		}

		// notes
		hotel.notes.forEach((spec, index) => {
			const jobId = jobIdOf.get(spec.on);
			if (!jobId) throw new Error(`Note ${index + 1} of ${hotel.name} names unknown work "${spec.on}"`);
			const authorId = staffId(spec.by)!;
			const roomNumber = spec.on.split(":")[1]!.split("_")[0]!;
			const createdAt = Array.isArray(spec.at) ? at(spec.at) : realNow - spec.at.minutesAgo * MIN;
			data.notes.push({ id: `note_${hotel.prefix}${index + 1}`, jobId, authorId, body: spec.body, createdAt });
			happened.push({ at: createdAt, actorId: authorId, type: "job.note_added", jobId, message: `${nameOf(authorId)} added a note on ${roomNumber}` });
		});

		// events: replay what happened, oldest first, keeping each job's version in step
		happened.sort((a, b) => a.at - b.at || a.jobId.localeCompare(b.jobId));
		const replay = new Map<string, JobSnapshot>();
		const jobById = new Map(hotelJobs.map((j) => [j.id, j]));
		happened.forEach((event, index) => {
			const job = jobById.get(event.jobId)!;
			const before: JobSnapshot = replay.get(job.id) ?? { state: "not_started", assigneeId: job.assigneeId ?? null, version: 1, startedAt: null, completedAt: null };
			const after: JobSnapshot = { ...before, version: before.version + 1 };
			if (event.type === "job.started") {
				after.state = "in_progress";
				after.startedAt = event.at;
			} else if (event.type === "job.completed") {
				after.state = "completed";
				after.completedAt = event.at;
			}
			replay.set(job.id, after);
			job.version = after.version;
			data.events.push({
				id: `evt_${hotel.prefix}seed_${index + 1}`,
				propertyId: hotel.id,
				revision: index + 1,
				actorId: event.actorId,
				type: event.type,
				jobId: job.id,
				beforeJson: before,
				afterJson: after,
				message: event.message,
				requestId: null,
				responseJson: null,
				undoneByEventId: null,
				createdAt: event.at,
			});
		});
		data.jobs.push(...hotelJobs);
	}
	return data;
}

// ───────────────────────────── the demo's "Can't assign" cases ─────────────────────────────

/**
 * One tap per reason: select `worker` in the Assign tool and tap `room` on a freshly reset hotel.
 * `message` is the exact sentence. test/seed checks every case against the shared rules;
 * docs/DEMO_DATA.md lists them.
 */
export const CANT_ASSIGN_CASES: ReadonlyArray<{ worker: string; room: string; code: string; message: string; note?: string }> = [
	{ worker: "staff_grace", room: "407", code: "LIMIT_ROOMS", message: "Can't assign: Grace is at 10 of 10 rooms." },
	{ worker: "staff_priya", room: "210", code: "LIMIT_CHECKOUTS", message: "Can't assign: Priya is at 4 of 4 checkouts.", note: "after 207 has been assigned to Priya (her fourth checkout, which is allowed)" },
	{ worker: "staff_aisha", room: "303", code: "LIMIT_FLOORS", message: "Can't assign: Aisha is at 2 of 2 floors." },
	{ worker: "staff_luis", room: "505", code: "LIMIT_TIME", message: "Can't assign: Luis has 185 of 199 minutes planned, and this needs 30." },
	{ worker: "staff_sam", room: "302", code: "LIMIT_TIME", message: "Can't assign: Sam has 175 of 199 minutes planned, and this needs 60." },
	{ worker: "staff_dana", room: "101", code: "NO_MATCHING_WORK", message: "Can't assign: 101 doesn't need a clean." },
	{ worker: "staff_ben", room: "207", code: "NO_MATCHING_WORK", message: "Can't assign: 207 has no open work order." },
	{ worker: "staff_dana", room: "402", code: "WORK_IN_PROGRESS", message: "Can't assign: Aisha is already cleaning 402." },
	{ worker: "staff_ben", room: "305", code: "WORK_IN_PROGRESS", message: "Can't assign: Sam is already working on 305." },
	{ worker: "staff_dana", room: "102", code: "WORK_DONE", message: "Can't assign: 102 is already cleaned." },
	{ worker: "staff_ben", room: "211", code: "WORK_DONE", message: "Can't assign: the work order in 211 is done." },
	{ worker: "staff_dana", room: "302", code: "ROOM_OUT_OF_ORDER", message: "Can't assign: 302 is out of order." },
	{ worker: "staff_rosa", room: "303", code: "WORKER_OFF_SHIFT", message: "Can't assign: Rosa's shift has ended." },
	{ worker: "staff_tomas", room: "303", code: "WORKER_OFF_SHIFT", message: "Can't assign: Tomas's shift hasn't started." },
];

/** Taps that must succeed on a freshly reset hotel (the main story and its variations). */
export const CAN_ASSIGN_CASES: ReadonlyArray<{ worker: string; room: string; result: "assigned" | "moved"; why: string }> = [
	{ worker: "staff_priya", room: "207", result: "assigned", why: "the main story: Priya reaches 4 of 4 checkouts exactly" },
	{ worker: "staff_dana", room: "210", result: "assigned", why: "Dana has room for anything on floor 2" },
	{ worker: "staff_maya", room: "303", result: "assigned", why: "Maya reaches 2 of 2 floors exactly" },
	{ worker: "staff_dana", room: "204", result: "moved", why: "moves 204 from Priya to Dana" },
	{ worker: "staff_ben", room: "302", result: "assigned", why: "maintenance may take a work order in an out-of-order room" },
	{ worker: "staff_ben", room: "409", result: "assigned", why: "the work order is assigned, the clean stays with Grace" },
	{ worker: "staff_sam", room: "413", result: "assigned", why: "15 minutes still fit: Sam reaches 190 of 199" },
];

// ───────────────────────────── consistency ─────────────────────────────

/** Workload of everyone in a hotel, from seed rows. Used by checkSeed, the tests and DEMO_DATA.md. */
export function seedWorkloads(data: SeedData, propertyId: string) {
	const property = data.properties.find((p) => p.id === propertyId)!;
	const jobsOfHotel = data.jobs.filter((j) => j.propertyId === propertyId).map(toJobShape);
	const floorOfRoom = Object.fromEntries(data.rooms.filter((r) => r.propertyId === propertyId).map((r) => [r.id, r.floorId]));
	return data.staff
		.filter((s) => s.propertyId === propertyId)
		.map((person) => {
			const shift = data.shifts.find((s) => s.staffId === person.id) ?? null;
			const workload = computeWorkload({ workerId: person.id, shift, demoNow: property.demoNow, jobs: jobsOfHotel, floorOfRoom });
			const limits = resolveLimits({ maxRooms: property.maxRooms, maxCheckouts: property.maxCheckouts, maxFloors: property.maxFloors }, person);
			return { person, shift, shiftState: shiftStateAt(shift, property.demoNow), workload, limits };
		});
}

export function toJobShape(row: SeedData["jobs"][number]): Job {
	return {
		id: row.id,
		propertyId: row.propertyId,
		roomId: row.roomId,
		kind: row.kind,
		serviceDate: row.serviceDate,
		state: row.state ?? "not_started",
		assigneeId: row.assigneeId ?? null,
		priority: row.priority ?? "standard",
		plannedMinutes: row.plannedMinutes,
		startedAt: row.startedAt ?? null,
		completedAt: row.completedAt ?? null,
		version: row.version ?? 1,
		cleanType: row.cleanType ?? null,
		category: row.category ?? null,
		title: row.title ?? null,
		description: row.description ?? null,
		source: row.source ?? null,
		createdAt: row.createdAt,
		notes: [],
	};
}

/**
 * The rules the mock data must keep. Returns one sentence per violation (empty = consistent).
 *  - a room has at most one clean and one strip; a dirty room always has a clean; a room whose
 *    clean is unfinished is dirty, a room whose clean is finished is not;
 *  - checkout date = service date ⇔ the clean is a checkout; stayover cleans only in occupied rooms;
 *  - strips only for vacant checkouts, owned by the supervisor, closed no later than the clean;
 *  - out-of-order rooms are vacant;
 *  - cleans belong to housekeepers, work orders to maintenance; nobody works on two things at once;
 *  - nobody on shift is over a limit; started / completed times agree with the state;
 *  - every room is drawn on exactly one floor plan and every drawn room exists;
 *  - one colour per person per hotel; PINs are four digits and unique per hotel.
 */
export function checkSeed(data: SeedData): string[] {
	const problems: string[] = [];
	const say = (text: string) => problems.push(text);
	const staffById = new Map(data.staff.map((s) => [s.id, s]));
	const roomById = new Map(data.rooms.map((r) => [r.id, r]));

	for (const property of data.properties) {
		const hotelRooms = data.rooms.filter((r) => r.propertyId === property.id);
		const hotelJobs = data.jobs.filter((j) => j.propertyId === property.id);
		const hotelStaff = data.staff.filter((s) => s.propertyId === property.id);
		const supervisors = hotelStaff.filter((s) => s.role === "supervisor");
		if (supervisors.length !== 1) say(`${property.name}: expected exactly one supervisor`);

		for (const r of hotelRooms) {
			const mine = hotelJobs.filter((j) => j.roomId === r.id);
			const cleans = mine.filter((j) => j.kind === "clean");
			const strips = mine.filter((j) => j.kind === "strip");
			const clean = cleans[0];
			const strip = strips[0];
			const where = `${property.name} ${r.number}`;
			if (cleans.length > 1) say(`${where}: more than one clean`);
			if (strips.length > 1) say(`${where}: more than one strip`);
			if (r.outOfOrder && r.occupancy !== "vacant") say(`${where}: out of order but occupied`);
			if (r.condition === "ready" && r.occupancy !== "vacant") say(`${where}: only vacant rooms are ready`);
			if (!clean) {
				if (r.condition === "dirty") say(`${where}: dirty but has no clean`);
			} else {
				if ((r.checkoutDate === DEMO_DATE) !== (clean.category === "checkout")) say(`${where}: checkout date and clean category disagree`);
				if (clean.category === "stayover" && r.occupancy !== "occupied") say(`${where}: a stayover clean in a vacant room`);
				if (clean.state === "completed" && r.condition === "dirty") say(`${where}: clean finished but the room is dirty`);
				if (clean.state !== "completed" && r.condition !== "dirty") say(`${where}: clean not finished but the room is not dirty`);
				if (clean.state !== "not_started" && !clean.assigneeId) say(`${where}: work started by nobody`);
				if (r.outOfOrder && clean.state !== "not_started") say(`${where}: cleaning an out-of-order room`);
			}
			if (!clean && r.checkoutDate === DEMO_DATE) say(`${where}: checks out today but has no clean`);
			if (strip) {
				if (!clean || clean.category !== "checkout") say(`${where}: a strip without a checkout clean`);
				if (r.occupancy !== "vacant") say(`${where}: a strip in an occupied room`);
				if (strip.assigneeId !== supervisors[0]?.id) say(`${where}: the strip is not with the supervisor`);
				if (clean && clean.state !== "not_started" && strip.state !== "completed") say(`${where}: the clean started before the strip closed`);
				if (clean?.completedAt && strip.completedAt && strip.completedAt > clean.completedAt) say(`${where}: the strip closed after the clean`);
				if (clean?.startedAt && strip.completedAt && strip.completedAt > clean.startedAt) say(`${where}: the strip closed after the clean started`);
			} else if (clean?.category === "checkout" && r.occupancy === "vacant") {
				say(`${where}: a vacant checkout without a strip`);
			}
		}

		for (const j of hotelJobs) {
			const r = roomById.get(j.roomId);
			const where = `${property.name} ${j.id}`;
			if (!r || r.propertyId !== property.id) say(`${where}: room of another hotel`);
			if (j.serviceDate !== DEMO_DATE) say(`${where}: wrong service date`);
			if (!(j.plannedMinutes > 0)) say(`${where}: no planned minutes`);
			const who = j.assigneeId ? staffById.get(j.assigneeId) : null;
			if (j.assigneeId && (!who || who.propertyId !== property.id)) say(`${where}: assignee is not staff of this hotel`);
			if (who) {
				const wanted = j.kind === "clean" ? "housekeeper" : j.kind === "work_order" ? "maintenance" : "supervisor";
				if (who.role !== wanted) say(`${where}: a ${j.kind} assigned to a ${who.role}`);
			}
			if (j.state === "not_started" && (j.startedAt || j.completedAt)) say(`${where}: not started but has times`);
			if (j.state === "in_progress" && (!j.startedAt || j.completedAt)) say(`${where}: in progress needs a start and no end`);
			if (j.state === "completed" && (!j.startedAt || !j.completedAt || j.completedAt < j.startedAt)) say(`${where}: completed needs start ≤ end`);
			if (j.state === "completed" && j.completedAt && j.completedAt > property.demoNow) say(`${where}: completed after the demo clock`);
			if (j.kind === "clean" && (!j.cleanType || !j.category)) say(`${where}: a clean needs a type and a category`);
			if (j.kind === "work_order" && (!j.title || !j.source)) say(`${where}: a work order needs a title and a source`);
			const eventCount = data.events.filter((e) => e.jobId === j.id).length;
			if ((j.version ?? 1) !== 1 + eventCount) say(`${where}: version ${j.version} does not match its ${eventCount} events`);
		}

		for (const { person, shiftState, workload, limits } of seedWorkloads(data, property.id)) {
			const where = `${property.name} ${person.name}`;
			if (hotelJobs.filter((j) => j.assigneeId === person.id && j.state === "in_progress").length > 1) say(`${where}: working on two things at once`);
			if (person.role === "housekeeper") {
				if (workload.rooms > limits.maxRooms) say(`${where}: ${workload.rooms} rooms, limit ${limits.maxRooms}`);
				if (workload.checkouts > limits.maxCheckouts) say(`${where}: ${workload.checkouts} checkouts, limit ${limits.maxCheckouts}`);
				if (workload.floors > limits.maxFloors) say(`${where}: ${workload.floors} floors, limit ${limits.maxFloors}`);
			}
			if (person.role !== "supervisor" && workload.plannedMinutes > workload.minutesLeft) say(`${where}: ${workload.plannedMinutes} minutes planned, ${workload.minutesLeft} left`);
			if (shiftState !== "on" && workload.openJobs > 0) say(`${where}: off shift with unfinished work`);
			if (person.pin !== null && !/^\d{4}$/.test(person.pin)) say(`${where}: the PIN is not four digits`);
		}
		const colours = hotelStaff.map((s) => s.avatarColor);
		if (new Set(colours).size !== colours.length) say(`${property.name}: two people share an avatar colour`);
		const pins = hotelStaff.map((s) => s.pin).filter((p): p is string => p !== null);
		if (new Set(pins).size !== pins.length) say(`${property.name}: two people share a PIN`);

		// plans ⇄ rooms
		const hotelFloors = data.floors.filter((f) => f.propertyId === property.id);
		const planIds = new Set(data.floorPlans.filter((p) => hotelFloors.some((f) => f.id === p.floorId)).map((p) => p.id));
		const drawn = data.planSpaces.filter((s) => planIds.has(s.planId) && s.roomId !== null);
		for (const r of hotelRooms) {
			const spaces = drawn.filter((s) => s.roomId === r.id);
			if (spaces.length !== 1) say(`${property.name} ${r.number}: drawn ${spaces.length} times`);
			const planOfSpace = data.floorPlans.find((p) => p.id === spaces[0]?.planId);
			if (planOfSpace && planOfSpace.floorId !== r.floorId) say(`${property.name} ${r.number}: drawn on another floor`);
		}
		for (const s of drawn) if (!roomById.has(s.roomId!)) say(`${property.name}: plan space ${s.id} points at a room that does not exist`);
		for (const f of hotelFloors) if (!data.floorPlans.some((p) => p.floorId === f.id)) say(`${property.name} floor ${f.number}: no plan`);
	}
	for (const n of data.notes) {
		if (!data.jobs.some((j) => j.id === n.jobId)) say(`note ${n.id}: unknown job`);
		if (!staffById.has(n.authorId)) say(`note ${n.id}: unknown author`);
	}
	return problems;
}
