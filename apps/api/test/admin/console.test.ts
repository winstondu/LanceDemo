import { LIVE_CLOSE } from "@lance/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accessRequests, installationProperties, jobs, properties, shifts, staff, staffCodes, TABLES_DELETE_ORDER } from "../../src/db/schema";
import { rawDb, db } from "../../src/lib/db";
import { hashSecret, verifySecret } from "../../src/lib/crypto";
import { VIEW_NAMES } from "../../src/admin/views";
import { demoSignIns, seed } from "../../src/seed/index";
import { ADMIN_ORIGIN, call, openSocket, record } from "../helpers";
import { addPhone, addRequest, allSessions, loadFixture, signOn } from "./fixture";

const admin = (method: "GET" | "POST", path: string, body?: unknown) =>
	call(method, path, { origin: ADMIN_ORIGIN, headers: { "X-Admin-Password": "winstonlance" }, body });

/** The seed's sign-ins for the fixture's people, so these tests do not depend on the mock hotel. */
const fixtureSignIns = () => ({
	admin: { username: "winston@lance.live", password: "lance", name: "Winston" },
	hotels: [{ propertyId: "p1", name: "Demo Hotel", staff: [{ staffId: "s_maya", name: "Maya Chen", role: "housekeeper" as const, pin: "1234" }] }],
});

beforeEach(async () => {
	await loadFixture();
});
afterEach(() => {
	vi.restoreAllMocks();
});

const READS = ["/api/status", "/api/signins", "/api/signins/check", "/api/floors", ...VIEW_NAMES.map((n) => `/api/tables/${n}`)];
const WRITES = [
	...["all", "work", "staff", "access"].map((s) => `/api/reset/${s}`),
	"/api/staff/clear-added",
	"/api/staff/s_maya/unlock",
	"/api/staff/s_maya/reset-pin",
	"/api/staff/s_new/remove",
	"/api/installations/x/revoke",
	"/api/requests/x/cancel",
	"/api/sessions/x/end",
];

describe("the password gate", () => {
	it("refuses every read and write without the right password, and changes nothing", async () => {
		const resetAll = vi.spyOn(seed, "resetAll");
		for (const [method, paths] of [["GET", READS], ["POST", WRITES]] as const) {
			for (const path of paths) {
				for (const headers of [{}, { "X-Admin-Password": "" }, { "X-Admin-Password": "winstonlanc" }, { "X-Admin-Password": "WINSTONLANCE" }]) {
					const res = await call(method, path, { origin: ADMIN_ORIGIN, headers: headers as Record<string, string> });
					expect(res.status, `${method} ${path}`).toBe(401);
					expect(res.json.error.code).toBe("ADMIN_CONSOLE_PASSWORD");
				}
			}
		}
		expect(resetAll).not.toHaveBeenCalled();
		expect(await db().select().from(staff)).toHaveLength(2);
	});
	it("serves the page without any credentials in it, and sets no cookie", async () => {
		for (const path of ["/", "/console.css", "/console.js"]) {
			const res = await call("GET", path, { origin: ADMIN_ORIGIN });
			expect(res.status).toBe(200);
			expect(String(res.json)).not.toMatch(/winstonlance|winston@lance\.live/);
			expect(String(res.json)).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/);
			expect(res.response.headers.get("set-cookie")).toBeNull();
			expect(res.response.headers.get("cache-control")).toBe("no-store");
		}
	});
	it("does not expose the console on the app hostname", async () => {
		expect((await call("GET", "/api/status", { headers: { "X-Admin-Password": "winstonlance" } })).status).toBe(404);
	});
});

describe("status and views", () => {
	it("reports D1, the Durable Object, hotels, live phones and row counts", async () => {
		const phone = await addPhone("Maya", ["p1"]);
		const { token } = await signOn(phone.id, "p1", "s_maya");
		const socket = await openSocket("/api/live/property/p1");
		const log = record(socket);
		socket.send(JSON.stringify({ type: "auth", token, installation: phone.header }));
		await log.next();
		await addRequest(phone.id);

		const { status, json } = await admin("GET", "/api/status");
		expect(status).toBe(200);
		expect(json).toMatchObject({
			ok: true,
			database: { ok: true },
			durableObject: { ok: true },
			appUrl: "https://lance.winstondu.com",
			requests: { open: 1, connected: 0 },
			counts: { staff: 2, rooms: 2, sessions: 1 },
			hotels: [
				{ id: "p1", revision: 7, demoClock: "9:41 AM, 2026-10-22", livePhones: 1 },
				{ id: "p2", revision: 3, livePhones: 0 },
			],
		});
		expect(Object.keys(json.counts).sort()).toEqual([...TABLES_DELETE_ORDER].sort());
		socket.close();
	});

	it("links to the app of its own stack: a local console never points at production", async () => {
		const appUrl = async (origin: string, headers: Record<string, string> = {}) =>
			(await call("GET", "/api/status", { origin, headers: { "X-Admin-Password": "winstonlance", ...headers } })).json.appUrl;
		expect(await appUrl("http://lance-admin.localhost:8925")).toBe("http://127.0.0.1:8925");
		expect(await appUrl("http://127.0.0.1:8787", { "X-Lance-Host": "admin" })).toBe("http://127.0.0.1:8787");
		expect(await appUrl("http://localhost:8787", { "X-Lance-Host": "admin" })).toBe("http://127.0.0.1:8787");
		expect(await appUrl("https://lance-admin.winstondu.com")).toBe("https://lance.winstondu.com");
	});
	it("shows the credentials and notices when they no longer match", async () => {
		vi.spyOn(seed, "demoSignIns").mockImplementation(fixtureSignIns);
		const signIns = (await admin("GET", "/api/signins")).json;
		expect(signIns.admin).toMatchObject({ username: "winston@lance.live", password: "lance" });
		expect(signIns.hotels[0].staff).toMatchObject([
			{ name: "Maya Chen", role: "Housekeeper", pin: "1234", state: "active", seeded: true },
			{ name: "Nora Added", pin: null, seeded: false },
		]);
		expect((await admin("GET", "/api/signins/check")).json).toEqual({ adminMatches: true, pinMatches: { s_maya: true } });
		await db().update(staff).set({ pinHash: await hashSecret("9999") }).where(eq(staff.id, "s_maya"));
		expect((await admin("GET", "/api/signins/check")).json.pinMatches).toEqual({ s_maya: false });
	});
	it("lists every entity with names and hotels, and never a full hash", async () => {
		const phone = await addPhone("Maya", ["p1"]);
		await signOn(phone.id, "p1", "s_maya");
		await addRequest(phone.id);
		const hashes = new Set<string>();
		for (const [table, column] of [["admins", "password_hash"], ["staff", "pin_hash"], ["installations", "secret_hash"], ["sessions", "token_hash"], ["access_requests", "code_hash"], ["access_requests", "connect_secret_hash"], ["staff_codes", "code_hash"]]) {
			const { results } = await rawDb().prepare(`SELECT ${column} AS h FROM ${table}`).all<{ h: string }>();
			expect(results.length, `${table}.${column}`).toBeGreaterThan(0);
			for (const { h } of results) hashes.add(h);
		}
		for (const name of VIEW_NAMES) {
			const { status, json } = await admin("GET", `/api/tables/${name}`);
			expect(status, name).toBe(200);
			expect(json.rows.length, name).toBeGreaterThan(0);
			expect(json.total, name).toBe(json.rows.length);
			for (const row of json.rows) expect(Object.keys(row.cells).sort(), name).toEqual(json.columns.map((c: any) => c.key).sort());
			for (const h of hashes) expect(JSON.stringify(json), name).not.toContain(h);
		}
		expect((await admin("GET", "/api/tables/toString")).status).toBe(404);
		const job = (await admin("GET", "/api/tables/jobs")).json.rows.find((r: any) => r.cells.id === "j1");
		expect(job).toMatchObject({ hotels: ["p1"], cells: { room: "101", assignee: { person: "Nora Added" }, state: "In progress" } });
	});
	it("draws floors from their polygons with room statuses", async () => {
		const { floors } = (await admin("GET", "/api/floors")).json;
		expect(floors).toHaveLength(1);
		expect(floors[0]).toMatchObject({ roomCount: 2, plan: { width: 300, spaces: [{ label: "101", status: { code: "VD" } }, { label: "Corridor", status: null, orphan: false }] } });
	});
	it("still answers when the database is empty", async () => {
		await rawDb().batch(TABLES_DELETE_ORDER.map((t) => rawDb().prepare(`DELETE FROM ${t}`)));
		for (const path of READS) expect((await admin("GET", path)).status, path).toBe(200);
		expect((await admin("GET", "/api/status")).json).toMatchObject({ ok: true, seeded: false, hotels: [] });
	});
});

describe("resets through the seed", () => {
	it.each([
		["all", "resetAll"],
		["work", "resetWorkData"],
		["staff", "resetStaffAndPins"],
		["access", "clearAccessData"],
	] as const)("%s calls seed.%s and returns its counts", async (scope, method) => {
		const spies = (["resetAll", "resetWorkData", "resetStaffAndPins", "clearAccessData"] as const).map((m) => vi.spyOn(seed, m).mockResolvedValue({ scope, counts: { rooms: 58 }, durationMs: 12 }));
		const res = await admin("POST", `/api/reset/${scope}`);
		expect(res.json).toMatchObject({ counts: { rooms: 58 }, durationMs: 12 });
		expect(seed[method]).toHaveBeenCalledTimes(1);
		expect(spies.reduce((n, s) => n + s.mock.calls.length, 0)).toBe(1);
	});
	it("refuses an unknown reset", async () => {
		expect((await admin("POST", "/api/reset/constructor")).status).toBe(404);
	});

	// Runs once the seed stream's mock hotels exist.
	it.skipIf(demoSignIns().hotels.length === 0)("works end to end with the real seed", async () => {
		expect((await admin("POST", "/api/reset/all")).status).toBe(200);
		const check = (await admin("GET", "/api/signins/check")).json;
		expect(check.adminMatches).toBe(true);
		expect(Object.values(check.pinMatches)).not.toContain(false);
		const hotel = demoSignIns().hotels[0]!;
		const person = hotel.staff.find((s) => s.pin !== null)!;

		await db().insert(staff).values({ id: "s_extra", propertyId: hotel.propertyId, name: "Extra", role: "housekeeper", avatarColor: "sage", createdAt: 1 });
		await db().update(staff).set({ lockedAt: 1, failedPinCount: 5, pinHash: null }).where(eq(staff.id, person.staffId));
		expect((await admin("POST", "/api/reset/staff")).status).toBe(200);
		expect(await db().query.staff.findFirst({ where: eq(staff.id, "s_extra") })).toBeUndefined();
		expect(await db().query.staff.findFirst({ where: eq(staff.id, person.staffId) })).toMatchObject({ lockedAt: null, failedPinCount: 0 });

		await db().update(jobs).set({ assigneeId: null });
		expect((await admin("POST", "/api/reset/work")).status).toBe(200);
		expect((await db().select().from(jobs)).some((j) => j.assigneeId !== null)).toBe(true);

		await addPhone("x", [hotel.propertyId]);
		expect((await admin("POST", "/api/reset/access")).status).toBe(200);
		expect((await admin("GET", "/api/status")).json.counts).toMatchObject({ installations: 0, installation_properties: 0, sessions: 0, access_requests: 0, staff_codes: 0 });
	}, 60_000);
});

describe("people", () => {
	it("clear users removes only the added people, frees their work and ends their sessions", async () => {
		const phone = await addPhone("Nora", ["p1"]);
		const nora = await signOn(phone.id, "p1", "s_new");
		await signOn(phone.id, "p1", "s_maya");
		const socket = await openSocket("/api/live/property/p1");
		const log = record(socket);
		socket.send(JSON.stringify({ type: "auth", token: nora.token, installation: phone.header }));
		await log.next();

		const res = await admin("POST", "/api/staff/clear-added");
		expect(res.json).toMatchObject({ message: "Removed Nora Added.", counts: { staff: 1, sessions: 1, codes: 1, shifts: 1, "jobs unassigned": 2 } });
		expect((await db().select().from(staff)).map((s) => s.id)).toEqual(["s_maya"]);
		expect(await db().select().from(staffCodes)).toHaveLength(0);
		expect((await db().select().from(shifts)).map((s) => s.id)).toEqual(["sh1"]);
		expect((await allSessions()).map((s) => s.staffId)).toEqual(["s_maya"]);
		const byId = Object.fromEntries((await db().select().from(jobs)).map((j) => [j.id, j]));
		expect(byId.j1).toMatchObject({ assigneeId: null, state: "not_started", startedAt: null, version: 2 });
		expect(byId.j2).toMatchObject({ assigneeId: null, state: "completed", version: 2 });
		expect(byId.j3).toMatchObject({ assigneeId: "s_maya", state: "in_progress", version: 1 });
		expect((await db().select().from(properties)).map((p) => p.revision).sort()).toEqual([3, 8]);
		expect((await log.closed).code).toBe(LIVE_CLOSE.SESSION_ENDED);

		// a second run finds nobody; the removed author still reads sensibly
		expect((await admin("POST", "/api/staff/clear-added")).json.counts).toEqual({});
		expect((await admin("GET", "/api/tables/notes")).json.rows[0].cells.author).toBe("s_new (removed)");
	});
	it("removes one added person but never a seeded one", async () => {
		expect((await admin("POST", "/api/staff/s_maya/remove")).status).toBe(404);
		expect((await admin("POST", "/api/staff/s_new/remove")).status).toBe(200);
		expect((await db().select().from(staff)).map((s) => s.id)).toEqual(["s_maya"]);
	});
	it("unlocks a person without touching the PIN", async () => {
		await db().update(staff).set({ lockedAt: Date.now(), failedPinCount: 5 }).where(eq(staff.id, "s_maya"));
		expect((await admin("POST", "/api/staff/s_maya/unlock")).json.message).toContain("unlocked");
		const row = await db().query.staff.findFirst({ where: eq(staff.id, "s_maya") });
		expect(row).toMatchObject({ lockedAt: null, failedPinCount: 0 });
		expect(await verifySecret("1234", row!.pinHash)).toBe(true);
		expect((await admin("POST", "/api/staff/nobody/unlock")).status).toBe(404);
	});
	it("resets one PIN to the seeded one, and refuses for an added person", async () => {
		vi.spyOn(seed, "demoSignIns").mockImplementation(fixtureSignIns);
		await db().update(staff).set({ lockedAt: 1, failedPinCount: 5, pinHash: await hashSecret("9999") }).where(eq(staff.id, "s_maya"));
		expect((await admin("POST", "/api/staff/s_maya/reset-pin")).json.message).toBe("Maya Chen's PIN is 1234 again.");
		const row = await db().query.staff.findFirst({ where: eq(staff.id, "s_maya") });
		expect(row).toMatchObject({ lockedAt: null, failedPinCount: 0 });
		expect(await verifySecret("1234", row!.pinHash)).toBe(true);
		expect((await admin("POST", "/api/staff/s_new/reset-pin")).status).toBe(404);
	});
});

describe("phones, sessions and requests", () => {
	it("revokes a whole phone: bindings, sessions, live socket and open request", async () => {
		const phone = await addPhone("Lost phone", ["p1", "p2"]);
		const other = await addPhone("Other", ["p1"]);
		const { token } = await signOn(phone.id, "p1", "s_maya");
		await signOn(other.id, "p1", "s_maya");
		const requestId = await addRequest(phone.id);
		const socket = await openSocket("/api/live/property/p1");
		const log = record(socket);
		socket.send(JSON.stringify({ type: "auth", token, installation: phone.header }));
		await log.next();

		const res = await admin("POST", `/api/installations/${phone.id}/revoke`);
		expect(res.json.counts).toEqual({ "bindings revoked": 2, sessions: 1, "requests cancelled": 1 });
		expect((await log.closed).code).toBe(LIVE_CLOSE.SESSION_ENDED);
		const active = (await db().select().from(installationProperties)).filter((b) => b.revokedAt === null);
		expect(active.map((b) => b.installationId)).toEqual([other.id]);
		expect((await allSessions()).map((s) => s.installationId)).toEqual([other.id]);
		expect((await db().query.accessRequests.findFirst({ where: eq(accessRequests.id, requestId) }))?.status).toBe("cancelled");
		expect((await admin("POST", "/api/installations/nope/revoke")).status).toBe(404);
	});
	it("unbinds a phone from one hotel only", async () => {
		const phone = await addPhone("Shared", ["p1", "p2"]);
		await signOn(phone.id, "p1", "s_maya");
		await admin("POST", `/api/installations/${phone.id}/revoke`, { propertyId: "p2" });
		const active = (await db().select().from(installationProperties)).filter((b) => b.revokedAt === null);
		expect(active.map((b) => b.propertyId)).toEqual(["p1"]);
		expect(await allSessions()).toHaveLength(1);
	});
	it("ends exactly the chosen session", async () => {
		const phone = await addPhone("Maya", ["p1"]);
		const first = await signOn(phone.id, "p1", "s_maya");
		const second = await signOn(phone.id, "p1", "s_maya");
		const rows = (await admin("GET", "/api/tables/sessions")).json.rows;
		const path = rows.flatMap((r: any) => r.actions).find((a: any) => a.path.includes(first.tokenHash.slice(0, 12))).path;
		expect((await admin("POST", path)).status).toBe(200);
		expect((await allSessions()).map((s) => s.tokenHash)).toEqual([second.tokenHash]);
		expect((await admin("POST", path)).status).toBe(404);
	});
	it("cancels an open request once", async () => {
		const phone = await addPhone("Visitor");
		const id = await addRequest(phone.id);
		expect((await admin("POST", `/api/requests/${id}/cancel`)).status).toBe(200);
		expect(await db().query.accessRequests.findFirst({ where: eq(accessRequests.id, id) })).toMatchObject({ status: "cancelled", codeHash: null });
		const again = await admin("POST", `/api/requests/${id}/cancel`);
		expect(again.status).toBe(409);
		expect(again.json.error.code).toBe("REQUEST_CLOSED");
		expect((await admin("POST", "/api/requests/nope/cancel")).status).toBe(404);
	});
});
