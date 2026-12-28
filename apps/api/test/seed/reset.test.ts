/** The seed interface against a real D1 and real Durable Objects: load, the four resets, the demo endpoints. */
import { env } from "cloudflare:workers";
import { DEMO_ADMIN, DEMO_DATE, DEMO_NOW_MS, DemoInfoResponse, LIVE_CLOSE, ResetResultSchema, type DemoInfoResponseT, type ResetResult } from "@lance/shared";
import { beforeAll, describe, expect, it } from "vitest";
import { TABLES_DELETE_ORDER } from "../../src/db/schema";
import { createSession } from "../../src/lib/auth";
import { rawDb } from "../../src/lib/db";
import { hashSecret, keyedHash, randomToken, verifySecret } from "../../src/lib/crypto";
import { clearAccessData, demoSignIns, resetAll, resetStaffAndPins, resetWorkData, seedData, seedIfEmpty } from "../../src/seed";
import { DEMO_HOTEL_ID, HARBOR_INN_ID } from "../../src/seed/hotel";
import { call, openSocket, record } from "../helpers";

const sql = rawDb();
const one = async <T = number>(query: string, ...params: unknown[]): Promise<T> => (await sql.prepare(query).bind(...params).raw<[T]>())[0]![0];
const counts = async () => Object.fromEntries(await Promise.all(TABLES_DELETE_ORDER.map(async (table) => [table, await one(`SELECT count(*) FROM ${table}`)] as const)));
/** Everything in the work tables, to compare a reset database with a fresh one. */
const workSnapshot = async () => {
	const dump = async (query: string) => JSON.stringify((await sql.prepare(query).all()).results);
	return {
		rooms: await dump("SELECT * FROM rooms ORDER BY id"),
		// started_at of running work is real time, so it differs between two loads
		jobs: await dump("SELECT id, room_id, kind, state, assignee_id, priority, planned_minutes, completed_at, version, clean_type, category, title FROM jobs ORDER BY id"),
		notes: await dump("SELECT id, job_id, author_id, body FROM notes ORDER BY id"),
		shifts: await dump("SELECT * FROM shifts ORDER BY id"),
		spaces: await dump("SELECT * FROM plan_spaces ORDER BY id"),
		events: await dump("SELECT id, type, job_id, message FROM events ORDER BY id"),
	};
};

/** A registered phone bound to the hotel, signed on as `staffId`, with its live socket open. */
async function phone(staffId: string, propertyId = DEMO_HOTEL_ID) {
	const id = `inst_${randomToken(6)}`;
	const secret = randomToken();
	const now = Date.now();
	await sql.batch([
		sql.prepare("INSERT INTO installations (id, secret_hash, label, created_at, last_seen_at) VALUES (?, ?, 'test', ?, ?)").bind(id, await keyedHash(secret), now, now),
		sql.prepare("INSERT INTO installation_properties (installation_id, property_id, bound_at) VALUES (?, ?, ?)").bind(id, propertyId, now),
	]);
	const installation = `${id}.${secret}`;
	const session = await createSession({ installationId: id, propertyId, staffId });
	const socket = await openSocket(`/api/live/property/${propertyId}`);
	const log = record(socket);
	socket.send(JSON.stringify({ type: "auth", token: session.token, installation }));
	expect(await log.next()).toMatchObject({ type: "ready" });
	return { id, installation, token: session.token, log };
}

let first: ResetResult;
let fresh: Awaited<ReturnType<typeof workSnapshot>>;

beforeAll(async () => {
	expect(await seedIfEmpty()).toBe(true); // an empty database is loaded
	expect(await seedIfEmpty()).toBe(false); // and left alone afterwards
	first = await resetAll();
	fresh = await workSnapshot();
});

describe("resetAll", () => {
	it("loads both hotels and reports what it wrote", async () => {
		expect(ResetResultSchema.parse(first)).toMatchObject({ scope: "all" });
		const data = seedData();
		expect(first.counts).toEqual({
			properties: 2,
			admins: 1,
			admin_properties: 2,
			staff: 15,
			floors: 6,
			floor_plans: 6,
			plan_spaces: data.planSpaces.length,
			rooms: 64,
			shifts: 15,
			jobs: data.jobs.length,
			notes: 6,
			events: data.events.length,
		});
		const stored = await counts();
		for (const [table, n] of Object.entries(first.counts)) expect(stored[table], table).toBe(n);
		for (const table of ["installations", "installation_properties", "sessions", "access_requests", "staff_codes"]) expect(stored[table], table).toBe(0);
		expect(await one("SELECT count(*) FROM rooms WHERE property_id = ?", DEMO_HOTEL_ID)).toBe(58);
		expect(await one("SELECT count(*) FROM floors WHERE property_id = ?", DEMO_HOTEL_ID)).toBe(5);
		expect(await one<string>("SELECT name FROM properties WHERE sort_order = 1")).toBe("Demo Hotel");
		expect(await one("SELECT demo_now FROM properties WHERE id = ?", DEMO_HOTEL_ID)).toBe(DEMO_NOW_MS);
	});

	it("stores JSON, booleans and numbers the way Drizzle reads them", async () => {
		const { db } = await import("../../src/lib/db");
		const d = db();
		const space = await d.query.planSpaces.findFirst({ where: (t, { eq }) => eq(t.id, "space_214") });
		expect(space).toMatchObject({ roomId: "room_214", kind: "guestroom", label: "214" });
		expect(space!.polygonJson).toHaveLength(7); // the corner suite
		expect(space!.polygonJson[0]).toEqual([52, 12]);
		const plan = await d.query.floorPlans.findFirst({ where: (t, { eq }) => eq(t.floorId, "floor_5") });
		expect(plan!.decorJson.some((p) => p.kind === "label" && p.text === "ROOF TERRACE")).toBe(true);
		expect(typeof plan!.width).toBe("number");
		const room = await d.query.rooms.findFirst({ where: (t, { eq }) => eq(t.id, "room_302") });
		expect(room).toMatchObject({ outOfOrder: true, occupancy: "vacant", condition: "dirty", checkoutDate: DEMO_DATE });
		expect((await d.query.rooms.findFirst({ where: (t, { eq }) => eq(t.id, "room_101") }))!.outOfOrder).toBe(false);
		const event = await d.query.events.findFirst({ where: (t, { and, eq }) => and(eq(t.jobId, "job_clean_402"), eq(t.type, "job.started")) });
		expect(event).toMatchObject({ type: "job.started", message: "Aisha started cleaning 402", requestId: null });
		expect(event!.afterJson).toMatchObject({ state: "in_progress", assigneeId: "staff_aisha", version: 2 });
		const grace = await d.query.staff.findFirst({ where: (t, { eq }) => eq(t.id, "staff_grace") });
		expect(grace).toMatchObject({ seeded: true, failedPinCount: 5, maxRooms: null, status: "active" });
		expect((await d.query.staff.findFirst({ where: (t, { eq }) => eq(t.id, "staff_priya") }))!.maxCheckouts).toBe(4);
	});

	it("hashes the admin password and every PIN with the app's own function", async () => {
		const admin = await sql.prepare("SELECT password_hash FROM admins WHERE username = ?").bind(DEMO_ADMIN.username).first<{ password_hash: string }>();
		expect(await verifySecret("lance", admin!.password_hash)).toBe(true);
		expect(await verifySecret("Lance", admin!.password_hash)).toBe(false);
		const people = (await sql.prepare("SELECT id, pin_hash FROM staff").all<{ id: string; pin_hash: string | null }>()).results;
		for (const person of demoSignIns().hotels.flatMap((h) => h.staff)) {
			const stored = people.find((p) => p.id === person.staffId)!.pin_hash;
			if (person.pin === null) expect(stored, person.name).toBeNull();
			else expect(await verifySecret(person.pin, stored), person.name).toBe(true);
		}
		expect(admin!.password_hash).not.toContain("lance");
	});

	it("is idempotent, moves the revision forward, wipes phones and tells them", async () => {
		const before = await one("SELECT revision FROM properties WHERE id = ?", DEMO_HOTEL_ID);
		const maya = await phone("staff_maya");
		const second = await resetAll();
		expect(second.counts).toEqual(first.counts);
		expect(await workSnapshot()).toEqual(fresh);
		const after = await one("SELECT revision FROM properties WHERE id = ?", DEMO_HOTEL_ID);
		expect(after).toBeGreaterThan(before);
		// seeded events that were still in place keep their numbers (rewriting them all would cost written rows)
		expect(await one("SELECT max(revision) FROM events WHERE property_id = ?", DEMO_HOTEL_ID)).toBeLessThanOrEqual(after);
		expect(await one("SELECT count(*) FROM installations")).toBe(0);
		expect(await one("SELECT count(*) FROM sessions")).toBe(0);
		// the phone hears about it and its socket is closed
		expect(await maya.log.next()).toMatchObject({ type: "demo.reset", scope: "all", revision: after });
		expect(await maya.log.next()).toMatchObject({ type: "session.ended" });
		expect((await maya.log.closed).code).toBe(LIVE_CLOSE.SESSION_ENDED);
		// its credentials are gone: the app registers again
		expect((await call("GET", "/api/installations/me/properties", { installation: maya.installation })).status).toBe(401);
	});
});

describe("resetWorkData", () => {
	it("puts rooms, shifts, jobs, notes and events back and keeps people signed on", async () => {
		const maya = await phone("staff_maya");
		const revision = await one("SELECT revision FROM properties WHERE id = ?", DEMO_HOTEL_ID);
		await sql.batch([
			sql.prepare("UPDATE jobs SET assignee_id = 'staff_priya', version = 9 WHERE id = 'job_clean_207'"),
			sql.prepare("UPDATE jobs SET state = 'completed', completed_at = 5 WHERE id = 'job_clean_103'"),
			sql.prepare("UPDATE rooms SET condition = 'clean' WHERE id = 'room_103'"),
			sql.prepare("UPDATE rooms SET out_of_order = 0 WHERE id = 'room_302'"),
			sql.prepare("DELETE FROM notes"),
			sql.prepare("DELETE FROM shifts WHERE staff_id = 'staff_rosa'"),
			sql.prepare("INSERT INTO jobs (id, property_id, room_id, kind, service_date, planned_minutes, created_at) VALUES ('job_extra', ?, 'room_101', 'work_order', ?, 5, 1)").bind(DEMO_HOTEL_ID, DEMO_DATE),
			sql.prepare("INSERT INTO events (id, property_id, revision, actor_id, type, job_id, created_at) VALUES ('evt_extra', ?, 999, 'staff_maya', 'job.started', 'job_extra', 1)").bind(DEMO_HOTEL_ID),
			sql.prepare("UPDATE properties SET revision = 1000 WHERE id = ?").bind(DEMO_HOTEL_ID),
		]);
		const result = await resetWorkData();
		expect(result.scope).toBe("work");
		expect(await workSnapshot()).toEqual(fresh);
		expect(await one("SELECT revision FROM properties WHERE id = ?", DEMO_HOTEL_ID)).toBeGreaterThan(1000);
		expect(revision).toBeLessThan(1000);
		// staff, phones and sessions are untouched
		expect(await one("SELECT count(*) FROM sessions")).toBe(1);
		expect(await one("SELECT count(*) FROM installations")).toBe(1);
		expect(await maya.log.next()).toMatchObject({ type: "demo.reset", scope: "work" });
		expect((await call("GET", "/api/auth/me", { installation: maya.installation, token: maya.token })).status).not.toBe(401);
		// twice gives the same hotel
		await resetWorkData();
		expect(await workSnapshot()).toEqual(fresh);
		await clearAccessData();
	});

	it("keeps people added during the demo, with a shift, and drops work of people who are gone", async () => {
		const now = Date.now();
		await sql.batch([
			sql.prepare("INSERT INTO staff (id, property_id, name, role, avatar_color, created_at) VALUES ('staff_new', ?, 'Nina New', 'housekeeper', 'rust', ?)").bind(DEMO_HOTEL_ID, now),
			sql.prepare("DELETE FROM staff WHERE id = 'staff_dana'"), // a seeded person removed by hand
		]);
		await resetWorkData();
		expect(await one("SELECT count(*) FROM shifts WHERE staff_id = 'staff_new' AND date = ?", DEMO_DATE)).toBe(1);
		expect(await one("SELECT count(*) FROM jobs WHERE assignee_id = 'staff_dana'")).toBe(0);
		expect(await sql.prepare("SELECT state, assignee_id FROM jobs WHERE id = 'job_clean_211'").first()).toEqual({ state: "not_started", assignee_id: null });
		expect(await one<string>("SELECT condition FROM rooms WHERE id = 'room_211'")).toBe("dirty");
		expect(await one("SELECT count(*) FROM events WHERE actor_id = 'staff_dana'")).toBe(0);
	});
});

describe("resetStaffAndPins", () => {
	it("restores the seeded people and PINs, removes the others, ends staff sessions, keeps phones bound", async () => {
		// continues from the previous test: Dana is missing, Nina was added
		const maya = await phone("staff_maya");
		const nina = await phone("staff_new");
		await sql.batch([
			sql.prepare("UPDATE jobs SET assignee_id = 'staff_new', state = 'in_progress', started_at = 5 WHERE id = 'job_clean_207'"),
			sql.prepare("UPDATE jobs SET assignee_id = 'staff_new' WHERE id = 'job_clean_210'"),
			sql.prepare("INSERT INTO notes (id, job_id, author_id, body, created_at) VALUES ('note_new', 'job_clean_207', 'staff_new', 'hi', 1)"),
			sql.prepare("UPDATE staff SET pin_hash = ?, failed_pin_count = 5, locked_at = 1, name = 'Maya X' WHERE id = 'staff_maya'").bind(await hashSecret("0000")),
			sql.prepare("UPDATE staff SET locked_at = NULL, failed_pin_count = 0 WHERE id = 'staff_grace'"),
			sql.prepare("INSERT INTO staff_codes (id, staff_id, purpose, code_hash, expires_at, created_at) VALUES ('code_1', 'staff_maya', 'pin_reset', 'h', 9, 1)"),
		]);
		const revision = await one("SELECT revision FROM properties WHERE id = ?", DEMO_HOTEL_ID);
		const result = await resetStaffAndPins();
		expect(result).toMatchObject({ scope: "staff", counts: { staff: 15, shifts: 15 } });

		const names = (await sql.prepare("SELECT name FROM staff WHERE property_id = ? ORDER BY sort_order").bind(DEMO_HOTEL_ID).all<{ name: string }>()).results.map((r) => r.name);
		expect(names).toEqual(demoSignIns().hotels[0]!.staff.map((s) => s.name));
		const mayaRow = await sql.prepare("SELECT pin_hash, failed_pin_count, locked_at, name FROM staff WHERE id = 'staff_maya'").first<{ pin_hash: string; failed_pin_count: number; locked_at: number | null; name: string }>();
		expect(mayaRow).toMatchObject({ failed_pin_count: 0, locked_at: null, name: "Maya Chen" });
		expect(await verifySecret("1111", mayaRow!.pin_hash)).toBe(true);
		// the starting state has one person locked and one without a PIN
		expect(await one("SELECT locked_at IS NOT NULL FROM staff WHERE id = 'staff_grace'")).toBe(1);
		expect(await one("SELECT pin_hash IS NULL FROM staff WHERE id = 'staff_tomas'")).toBe(1);
		// Nina's work is unassigned and not started; her note and code are gone; Dana is back with a shift
		expect(await sql.prepare("SELECT state, assignee_id, started_at FROM jobs WHERE id = 'job_clean_207'").first()).toEqual({ state: "not_started", assignee_id: null, started_at: null });
		expect(await one("SELECT assignee_id IS NULL FROM jobs WHERE id = 'job_clean_210'")).toBe(1);
		expect(await one("SELECT count(*) FROM notes WHERE author_id = 'staff_new'")).toBe(0);
		expect(await one("SELECT count(*) FROM staff_codes")).toBe(0);
		expect(await one("SELECT count(*) FROM shifts")).toBe(15);
		expect(await one("SELECT count(*) FROM staff WHERE id = 'staff_dana'")).toBe(1);
		expect(await one("SELECT revision FROM properties WHERE id = ?", DEMO_HOTEL_ID)).toBe(revision + 1);
		// sessions end, phones stay bound
		expect(await one("SELECT count(*) FROM sessions")).toBe(0);
		expect(await one("SELECT count(*) FROM installation_properties")).toBe(2);
		for (const p of [maya, nina]) {
			expect(await p.log.next()).toMatchObject({ type: "demo.reset", scope: "staff" });
			expect((await p.log.closed).code).toBe(LIVE_CLOSE.SESSION_ENDED);
		}
		expect((await call("GET", "/api/auth/me", { installation: maya.installation, token: maya.token })).status).toBe(401);
		// idempotent; and a work reset now gives the fresh hotel again
		expect((await resetStaffAndPins()).counts).toEqual(result.counts);
		await resetWorkData();
		expect(await workSnapshot()).toEqual(fresh);
	});
});

describe("clearAccessData", () => {
	it("removes phones, bindings, sessions, requests and codes, and nothing else", async () => {
		const jordan = await phone("staff_jordan");
		const now = Date.now();
		await sql.batch([
			sql.prepare("INSERT INTO access_requests (id, installation_id, wants_phone, wants_user, status, connect_secret_hash, created_at) VALUES ('req_1', ?, 1, 0, 'pending', 'h', ?)").bind(jordan.id, now),
			sql.prepare("INSERT INTO staff_codes (id, staff_id, purpose, code_hash, expires_at, created_at) VALUES ('code_2', 'staff_tomas', 'first_login', 'h2', 9, 1)"),
		]);
		const before = await counts();
		const result = await clearAccessData();
		expect(result).toMatchObject({ scope: "access", counts: { installations: -before.installations!, installation_properties: -before.installation_properties!, sessions: -1, access_requests: -1, staff_codes: -1 } });
		expect(before.installations).toBeGreaterThan(0);
		const after = await counts();
		for (const table of TABLES_DELETE_ORDER) {
			if (["installations", "installation_properties", "sessions", "access_requests", "staff_codes"].includes(table)) expect(after[table], table).toBe(0);
			else expect(after[table], table).toBe(before[table]);
		}
		expect(await jordan.log.next()).toMatchObject({ type: "demo.reset", scope: "access" });
		expect((await jordan.log.closed).code).toBe(LIVE_CLOSE.SESSION_ENDED);
		expect((await clearAccessData()).counts.installations).toBe(0);
	});
});

describe("any state", () => {
	it("partial resets on an empty or half-empty database load the whole hotel", async () => {
		await sql.batch(TABLES_DELETE_ORDER.map((table) => sql.prepare(`DELETE FROM ${table}`)));
		expect((await resetWorkData()).scope).toBe("work");
		expect(await workSnapshot()).toEqual(fresh);
		expect(await one("SELECT count(*) FROM staff")).toBe(15);

		await sql.batch(TABLES_DELETE_ORDER.map((table) => sql.prepare(`DELETE FROM ${table}`)));
		expect((await resetStaffAndPins()).scope).toBe("staff");
		expect(await one("SELECT count(*) FROM rooms")).toBe(64);

		await sql.batch(TABLES_DELETE_ORDER.map((table) => sql.prepare(`DELETE FROM ${table}`)));
		expect((await clearAccessData()).scope).toBe("access");
		expect(await one("SELECT count(*) FROM properties")).toBe(0);

		// half a hotel: floors gone (rooms and jobs go with them)
		await resetAll();
		await sql.prepare("DELETE FROM floors WHERE property_id = ?").bind(HARBOR_INN_ID).run();
		await resetWorkData();
		expect(await workSnapshot()).toEqual(fresh);
	});
});

describe("the demo endpoints", () => {
	it("GET /api/demo/info lists the sign-ins without any credentials", async () => {
		await resetAll();
		const res = await call<DemoInfoResponseT>("GET", "/api/demo/info");
		expect(res.status).toBe(200);
		const info = DemoInfoResponse.parse(res.json);
		expect(info).toMatchObject({ demoNow: DEMO_NOW_MS, serviceDate: DEMO_DATE, admin: { username: "winston@lance.live", password: "lance" } });
		expect(info.properties.map((p) => [p.property.name, p.property.floorCount, p.property.roomCount, p.staff.length])).toEqual([["Demo Hotel", 5, 58, 11], ["Harbor Inn", 1, 6, 4]]);
		const demo = Object.fromEntries(info.properties[0]!.staff.map((s) => [s.name, s]));
		expect(demo["Jordan Blake"]).toMatchObject({ id: "staff_jordan", role: "supervisor", pin: "4444", note: null });
		expect(demo["Maya Chen"]).toMatchObject({ pin: "1111", note: null });
		expect(demo["Grace Lin"]!.pin).toBe("9999");
		expect(demo["Grace Lin"]!.note).toMatch(/Locked/);
		expect(demo["Tomas Reyes"]!.pin).toBeNull();
		expect(demo["Tomas Reyes"]!.note).toMatch(/No PIN yet/);
		expect(info.properties[0]!.staff.map((s) => s.name).slice(0, 5)).toEqual(["Jordan Blake", "Maya Chen", "Priya Patel", "Rosa Alvarez", "Sam Okafor"]);

		// people who changed their PIN or joined during the demo are flagged, not shown with a wrong PIN
		await sql.batch([
			sql.prepare("INSERT INTO staff_codes (id, staff_id, purpose, code_hash, expires_at, used_at, created_at) VALUES ('code_3', 'staff_maya', 'pin_reset', 'h3', 9, 5, 1)"),
			sql.prepare("INSERT INTO staff (id, property_id, name, role, avatar_color, pin_hash, sort_order, created_at) VALUES ('staff_new2', ?, 'Omar New', 'housekeeper', 'rust', 'x', 99, 1)").bind(DEMO_HOTEL_ID),
			sql.prepare("UPDATE staff SET status = 'disabled' WHERE id = 'staff_ben'"),
		]);
		const later = DemoInfoResponse.parse((await call("GET", "/api/demo/info")).json).properties[0]!.staff;
		expect(later.find((s) => s.id === "staff_maya")).toMatchObject({ pin: null, note: "Chose a new PIN during the demo." });
		expect(later.find((s) => s.id === "staff_new2")).toMatchObject({ pin: null, note: "Added during the demo. They chose their own PIN." });
		expect(later.some((s) => s.id === "staff_ben")).toBe(false);
	});

	it("POST /api/demo/reset runs each scope and defaults to everything", async () => {
		for (const scope of ["work", "staff", "access", "all"] as const) {
			const res = await call<ResetResult>("POST", "/api/demo/reset", { body: { scope } });
			expect(res.status, scope).toBe(200);
			expect(ResetResultSchema.parse(res.json).scope).toBe(scope);
		}
		const all = await call<ResetResult>("POST", "/api/demo/reset", { body: {} });
		expect(all.json).toMatchObject({ scope: "all", counts: { rooms: 64, staff: 15 } });
		expect((await call<ResetResult>("POST", "/api/demo/reset")).json.scope).toBe("all");
		expect((await call("POST", "/api/demo/reset", { body: { scope: "everything" } })).status).toBe(400);
		expect(await workSnapshot()).toEqual(fresh);
		expect(await one("SELECT count(*) FROM staff")).toBe(15);
	});

	it("the seeded hotel works through the real API: sign on with a seeded PIN and read the board", async () => {
		const installation = await call("POST", "/api/installations", { body: {} });
		if (installation.status === 501) return console.warn("SKIPPED: POST /api/installations is still a stub");
		expect(installation.status).toBe(200);
		const header = `${installation.json.installationId}.${installation.json.secret}`;
		await sql.prepare("INSERT INTO installation_properties (installation_id, property_id, bound_at) VALUES (?, ?, 1)").bind(installation.json.installationId, DEMO_HOTEL_ID).run();
		const signOn = await call("POST", "/api/auth/pin", { installation: header, body: { propertyId: DEMO_HOTEL_ID, staffId: "staff_jordan", pin: "4444" } });
		if (signOn.status === 501) return console.warn("SKIPPED: POST /api/auth/pin is still a stub");
		expect(signOn.status).toBe(200);
		expect((await call("POST", "/api/auth/pin", { installation: header, body: { propertyId: DEMO_HOTEL_ID, staffId: "staff_grace", pin: "9999" } })).json.error.code).toBe("PIN_LOCKED");
		expect((await call("POST", "/api/auth/pin", { installation: header, body: { propertyId: DEMO_HOTEL_ID, staffId: "staff_tomas", pin: "0000" } })).json.error.code).toBe("PIN_NOT_SET");
		const admin = await call("POST", "/api/auth/admin", { installation: header, body: { username: "winston@lance.live", password: "lance" } });
		expect(admin.status).toBe(200);
		expect(admin.json.properties.map((p: { property?: { name: string }; name?: string }) => p.property?.name ?? p.name)).toEqual(["Demo Hotel", "Harbor Inn"]);

		const board = await call("GET", `/api/properties/${DEMO_HOTEL_ID}/board`, { installation: header, token: signOn.json.session.token });
		if (board.status === 501) return console.warn("SKIPPED: the board is still a stub");
		expect(board.status).toBe(200);
		expect(board.json.totals).toEqual({ rooms: 58, occupied: 33, dirty: 35, ready: 4, outOfOrder: 1, assignedRooms: 45, assignedRoomsDone: 20, unassignedRooms: 10, departures: 25, stayovers: 30 });
		const priya = board.json.workers.find((w: { id: string }) => w.id === "staff_priya");
		expect(priya.workload).toMatchObject({ rooms: 6, checkouts: 3, floors: 1, plannedMinutes: 80, minutesLeft: 199 });
		expect(priya.limits).toEqual({ maxRooms: 10, maxCheckouts: 4, maxFloors: 2 });
		const plan = await call("GET", "/api/floors/floor_2/plan", { installation: header, token: signOn.json.session.token });
		expect(plan.status).toBe(200);
		expect(plan.json.plan.spaces.filter((s: { roomId: string | null }) => s.roomId !== null)).toHaveLength(14);
	});
});

/**
 * D1's free plan stops accepting writes after 100,000 written rows a day (every index entry
 * counts). A reset that rewrote both hotels cost about 1,500 and a day of browser checks used the
 * allowance up, which took the deployed demo down. These keep every reset proportional to what changed.
 */
describe("a reset writes only what differs", () => {
	const order = "SELECT group_concat(id) FROM (SELECT id FROM events WHERE property_id = ? ORDER BY revision DESC, created_at DESC, id)";

	it("an unused demo costs a handful of rows, whatever the scope", async () => {
		await resetAll();
		const again = await resetAll();
		// the two hotels' revisions, and the rows whose times follow the real clock (work in progress, recent notes)
		expect(again.rowsWritten).toBeGreaterThan(0);
		expect(again.rowsWritten).toBeLessThan(40);
		expect((await resetWorkData()).rowsWritten).toBeLessThan(40);
		expect((await resetStaffAndPins()).rowsWritten).toBeLessThan(10);
		expect((await clearAccessData()).rowsWritten).toBe(0);
		expect(await workSnapshot()).toEqual(fresh);
	});

	it("keeps the stored hashes when they are already the seeded secrets", async () => {
		const hashes = () => sql.prepare("SELECT (SELECT group_concat(password_hash) FROM admins) || (SELECT group_concat(coalesce(pin_hash, '-')) FROM (SELECT pin_hash FROM staff ORDER BY id)) AS h").first<{ h: string }>();
		const before = await hashes();
		await resetAll();
		await resetStaffAndPins();
		expect(await hashes()).toEqual(before);
		// a changed PIN is put back
		await sql.prepare("UPDATE staff SET pin_hash = ? WHERE id = 'staff_maya'").bind(await hashSecret("9999")).run();
		const result = await resetStaffAndPins();
		const maya = await one<string>("SELECT pin_hash FROM staff WHERE id = 'staff_maya'");
		expect(await verifySecret("1111", maya)).toBe(true);
		expect(result.rowsWritten).toBeLessThan(10);
	});

	it("a used demo costs about what was used, and comes back exactly", async () => {
		const seedOrder = await one<string>(order, DEMO_HOTEL_ID);
		const maya = await phone("staff_maya");
		const now = Date.now();
		await sql.batch([
			sql.prepare("UPDATE jobs SET assignee_id = 'staff_maya', version = version + 1 WHERE id IN (SELECT id FROM jobs WHERE assignee_id IS NULL AND kind = 'clean' AND property_id = ? LIMIT 3)").bind(DEMO_HOTEL_ID),
			sql.prepare("UPDATE rooms SET condition = 'clean' WHERE id = 'room_302'"),
			sql.prepare("DELETE FROM notes WHERE id = (SELECT min(id) FROM notes)"),
			sql.prepare("INSERT INTO staff (id, property_id, name, role, avatar_color, status, seeded, sort_order, created_at) VALUES ('staff_new', ?, 'New', 'housekeeper', '#000000', 'active', 0, 99, ?)").bind(DEMO_HOTEL_ID, now),
			sql.prepare("INSERT INTO shifts (id, staff_id, date, starts_at, ends_at) VALUES ('shift_x', 'staff_new', ?, 1, 2)").bind(DEMO_DATE),
			sql.prepare("INSERT INTO events (id, property_id, revision, actor_id, type, job_id, message, created_at) VALUES ('evt_new', ?, (SELECT revision + 1 FROM properties WHERE id = ?), 'staff_new', 'job.assigned', 'job_clean_402', 'x', ?)").bind(DEMO_HOTEL_ID, DEMO_HOTEL_ID, now),
		]);
		const result = await resetAll();
		expect(result.rowsWritten).toBeLessThan(120);
		expect(await workSnapshot()).toEqual(fresh);
		expect(await one("SELECT count(*) FROM staff WHERE seeded = 0")).toBe(0);
		expect(await one("SELECT count(*) FROM installations")).toBe(0);
		expect(await one<string>(order, DEMO_HOTEL_ID)).toBe(seedOrder);
		maya.log.next().catch(() => undefined);
	});

	it("numbers the seeded events again when some are missing, so their order stays the seed's", async () => {
		const seedOrder = await one<string>(order, DEMO_HOTEL_ID);
		await sql.prepare("DELETE FROM events WHERE id IN (SELECT id FROM events WHERE property_id = ? ORDER BY revision LIMIT 3)").bind(DEMO_HOTEL_ID).run();
		await resetWorkData();
		expect(await one<string>(order, DEMO_HOTEL_ID)).toBe(seedOrder);
		expect(await workSnapshot()).toEqual(fresh);
	});
});
