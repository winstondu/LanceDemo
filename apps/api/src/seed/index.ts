/**
 * Seed and reset. OWNER: seed stream. The signatures are fixed by seed/types.ts (SeedApi);
 * callers import the functions from here.
 *
 * The hotel itself is data in seed/hotel.ts (people, rooms, work) and seed/generated/floorplans.json
 * (geometry, written by floorplans/import.ts). This file only loads it.
 *
 * Every reset is one atomic batch (see seed/sql.ts), so a reset either happens or does not, and
 * running one twice gives the same database. Phones are told afterwards, when the data is in place.
 *
 * A reset writes only what differs from the seed (seed/sql.ts says why: storage limits written rows per
 * day). Three things would otherwise change on every reset and are therefore kept when they are
 * already right: the password and PIN hashes (a new salt each time), the revisions of the seeded
 * events, and every row nobody touched.
 */
import { DEMO_ADMIN, DEMO_DATE, FloorPlanImportSchema, defaultShiftBounds, type FloorPlanImport, type ResetResult, type ResetScope } from "@lance/shared";
import { adminProperties, admins, events, floorPlans, floors, jobs, notes, planSpaces, properties, rooms, shifts, staff } from "../db/schema";
import { PBKDF2, hashSecret, verifySecret } from "../lib/crypto";
import { rawDb } from "../lib/db";
import { broadcastToAllProperties, cancelAccessRequest, endPropertySessions } from "../lib/live";
import plansJson from "./generated/floorplans.json";
import { HOTELS, SEED_STAFF, SEED_STAFF_IDS, buildSeed, type SeedData } from "./hotel";
import { batch, deleteOthers, run, writeRows } from "./sql";
import type { DemoSignIns, SeedApi } from "./types";

/** The imported floor plans, checked once per isolate. */
let plans: FloorPlanImport | undefined;
export function floorPlanImport(): FloorPlanImport {
	plans ??= FloorPlanImportSchema.parse(plansJson);
	return plans;
}

/** The mock hotels as rows (no hashes). Exported for the tests and the admin console. */
export function seedData(realNow: number = Date.now()): SeedData {
	return buildSeed(floorPlanImport(), realNow);
}

// ───────────────────────────── helpers ─────────────────────────────

async function column<T = string>(sql: string, ...params: unknown[]): Promise<T[]> {
	const statement = rawDb().prepare(sql);
	const result = await (params.length ? statement.bind(...params) : statement).raw<[T]>();
	return result.map((row) => row[0]);
}

/** Current revision per hotel id (empty on a new database). */
async function revisions(): Promise<Map<string, number>> {
	const rows = await rawDb().prepare("SELECT id, revision FROM properties").all<{ id: string; revision: number }>();
	return new Map(rows.results.map((r) => [r.id, r.revision]));
}

/** Is the mock hotel's skeleton (hotels, floors, rooms) in place? Partial resets need it. */
async function baseIsSeeded(data: SeedData): Promise<boolean> {
	const [hotelIds, floorCount, roomCount] = await Promise.all([
		column("SELECT id FROM properties"),
		column<number>("SELECT count(*) FROM floors"),
		column<number>("SELECT count(*) FROM rooms"),
	]);
	return data.properties.every((p) => hotelIds.includes(p.id)) && floorCount[0] === data.floors.length && roomCount[0] === data.rooms.length;
}

/**
 * The hash to store for a seeded secret: the stored one when it already is a hash of that secret
 * (so the row need not be written), otherwise a new one. Either way it is one derivation.
 */
async function hashFor(plain: string, stored: string | null | undefined): Promise<string> {
	if (stored?.startsWith(`pbkdf2$${PBKDF2.iterations}$`) && (await verifySecret(plain, stored))) return stored;
	return hashSecret(plain);
}

/** PINs, hashed side by side: each derivation runs in one of a few Durable Objects (lib/crypto.ts), not in this request. */
async function hashPins(data: SeedData): Promise<Map<string, string | null>> {
	const stored = await rawDb().prepare("SELECT id, pin_hash FROM staff").all<{ id: string; pin_hash: string | null }>();
	const current = new Map(stored.results.map((row) => [row.id, row.pin_hash]));
	const hashes = await Promise.all(data.staff.map((person) => (person.pin === null ? null : hashFor(person.pin, current.get(person.id)))));
	return new Map(data.staff.map((person, index) => [person.id, hashes[index] ?? null]));
}

/** Seeded rows are put back by id: missing ones inserted, changed ones corrected, the rest left alone. */
const BY_ID = { upsertOn: ["id"] };

/**
 * How to put the seeded events back. They keep the revisions they have while all of them are
 * still there (their order is what matters, and renumbering would rewrite every one of them on
 * every reset); when some are missing, all are numbered again so the order stays the seed's.
 */
async function eventMode(rows: SeedData["events"]): Promise<{ upsertOn: string[]; keep?: string[] }> {
	const found = await column<number>("SELECT count(*) FROM events WHERE id IN (SELECT value FROM json_each(?1))", JSON.stringify(rows.map((e) => e.id)));
	return found[0] === rows.length ? { ...BY_ID, keep: ["revision"] } : BY_ID;
}
function staffRows(data: SeedData, hashes: Map<string, string | null>): Array<typeof staff.$inferInsert> {
	return data.staff.map(({ pin: _pin, ...row }) => ({ ...row, pinHash: hashes.get(row.id) ?? null }));
}

/** Events get the hotel's next revisions; returns the rows and each hotel's new revision. */
function placeEvents(data: SeedData, base: Map<string, number>): { rows: SeedData["events"]; revisionOf: Map<string, number> } {
	const revisionOf = new Map<string, number>();
	const rows = data.events.map((event) => {
		const revision = (base.get(event.propertyId) ?? 0) + event.revision;
		revisionOf.set(event.propertyId, Math.max(revisionOf.get(event.propertyId) ?? 0, revision));
		return { ...event, revision };
	});
	// a reset always moves the revision forward, even for a hotel without seeded events
	for (const p of data.properties) revisionOf.set(p.id, Math.max(revisionOf.get(p.id) ?? 0, (base.get(p.id) ?? 0) + 1));
	return { rows, revisionOf };
}

/** Best effort: phones are told after the data changed; a hotel nobody is connected to costs nothing. */
async function tellPhones(scope: ResetScope, end: { propertyIds: Iterable<string>; staffIds?: string[] } | null): Promise<void> {
	await broadcastToAllProperties({ type: "demo.reset", scope }).catch((error) => console.error("demo.reset broadcast failed", error));
	if (!end) return;
	const filter = end.staffIds ? { staffIds: end.staffIds } : ({ all: true } as const);
	await Promise.all([...new Set(end.propertyIds)].map((id) => endPropertySessions(id, filter, `demo reset: ${scope}`).catch(() => 0)));
}

/** Cancel the access requests that are still open, so the requester's screen ends cleanly. */
async function cancelOpenRequests(reason: string): Promise<void> {
	const open = await column("SELECT id FROM access_requests WHERE status IN ('pending', 'reviewing')");
	await Promise.all(open.map((id) => cancelAccessRequest(id, reason).catch(() => undefined)));
}

/** The tables only a phone's use fills. A full reset and "clear access" empty them. */
const ACCESS_TABLES = ["staff_codes", "access_requests", "sessions", "installation_properties", "installations"] as const;

const count = (rows: Record<string, ReadonlyArray<unknown>>): Record<string, number> => Object.fromEntries(Object.entries(rows).map(([table, list]) => [table, list.length]));

// ───────────────────────────── the four resets ─────────────────────────────

export async function resetAll(): Promise<ResetResult> {
	const started = Date.now();
	const data = seedData(started);
	const [base, oldHotels] = await Promise.all([revisions(), column("SELECT id FROM properties")]);
	await cancelOpenRequests("The demo was reset.");
	const storedPassword = await column<string>("SELECT password_hash FROM admins WHERE id = ?1", data.admins[0]?.id ?? "");
	const passwordHash = await hashFor(DEMO_ADMIN.password, storedPassword[0]);
	const pinHashes = await hashPins(data);
	const { rows: eventRows, revisionOf } = placeEvents(data, base);
	const events_ = await eventMode(eventRows);

	const written = {
		properties: data.properties.map((p) => ({ ...p, revision: revisionOf.get(p.id) ?? 1 })),
		admins: data.admins.map(({ password: _password, ...row }) => ({ ...row, passwordHash })),
		admin_properties: data.adminProperties,
		staff: staffRows(data, pinHashes),
		floors: data.floors,
		floor_plans: data.floorPlans,
		plan_spaces: data.planSpaces,
		rooms: data.rooms,
		shifts: data.shifts,
		jobs: data.jobs,
		notes: data.notes,
		events: eventRows,
	};
	const rowsWritten = await batch([
		// 1. everything phones created
		...ACCESS_TABLES.map((table) => run(`DELETE FROM ${table}`)),
		// 2. what was added to the hotels since the seed, children first
		deleteOthers(events, written.events),
		deleteOthers(notes, written.notes),
		deleteOthers(jobs, written.jobs),
		deleteOthers(shifts, written.shifts),
		deleteOthers(planSpaces, written.plan_spaces),
		deleteOthers(floorPlans, written.floor_plans),
		deleteOthers(rooms, written.rooms),
		deleteOthers(floors, written.floors),
		deleteOthers(staff, written.staff),
		deleteOthers(adminProperties, written.admin_properties, ["admin_id", "property_id"]),
		deleteOthers(admins, written.admins),
		deleteOthers(properties, written.properties),
		// 3. the seed, parents first; only rows that are missing or differ are written
		writeRows(properties, written.properties, BY_ID),
		writeRows(admins, written.admins, BY_ID),
		writeRows(adminProperties, written.admin_properties, { upsertOn: ["admin_id", "property_id"] }),
		writeRows(staff, written.staff, BY_ID),
		writeRows(floors, written.floors, BY_ID),
		writeRows(floorPlans, written.floor_plans, BY_ID),
		writeRows(planSpaces, written.plan_spaces, BY_ID),
		writeRows(rooms, written.rooms, BY_ID),
		writeRows(shifts, written.shifts, BY_ID),
		writeRows(jobs, written.jobs, BY_ID),
		writeRows(notes, written.notes, BY_ID),
		writeRows(events, written.events, events_),
	]);
	await tellPhones("all", { propertyIds: [...oldHotels, ...data.properties.map((p) => p.id)] });
	return { scope: "all", counts: count(written), rowsWritten, durationMs: Date.now() - started };
}

export async function resetWorkData(): Promise<ResetResult> {
	const started = Date.now();
	const data = seedData(started);
	if (!(await baseIsSeeded(data))) return { ...(await resetAll()), scope: "work" };

	const [base, people] = await Promise.all([revisions(), rawDb().prepare("SELECT id, property_id, seeded, status FROM staff").all<{ id: string; property_id: string; seeded: number; status: string }>()]);
	const present = new Set(people.results.map((p) => p.id));
	const { rows: allEvents, revisionOf } = placeEvents(data, base);
	const { startsAt, endsAt } = defaultShiftBounds(DEMO_DATE);

	const written = {
		floors: data.floors,
		floor_plans: data.floorPlans,
		plan_spaces: data.planSpaces,
		rooms: data.rooms,
		shifts: [
			...data.shifts.filter((s) => present.has(s.staffId)),
			// people added during the demo keep their account and get today's default shift again
			...people.results.filter((p) => !SEED_STAFF_IDS.includes(p.id)).map((p) => ({ id: `shift_${p.id}`, staffId: p.id, date: DEMO_DATE, startsAt, endsAt })),
		],
		// a seeded person who was removed leaves their seeded work unassigned and not started
		jobs: data.jobs.map((job) => (job.assigneeId && !present.has(job.assigneeId) ? { ...job, assigneeId: null, state: "not_started" as const, startedAt: null, completedAt: null } : job)),
		notes: data.notes.filter((n) => present.has(n.authorId)),
		events: allEvents.filter((e) => present.has(e.actorId)),
	};
	// rooms whose seeded clean lost its (removed) cleaner are dirty again
	const reopened = new Set(written.jobs.filter((j, i) => j !== data.jobs[i] && j.kind === "clean").map((j) => j.roomId));
	written.rooms = written.rooms.map((room) => (reopened.has(room.id) ? { ...room, condition: "dirty" as const } : room));

	const events_ = await eventMode(written.events);
	const rowsWritten = await batch([
		deleteOthers(events, written.events),
		deleteOthers(notes, written.notes),
		deleteOthers(jobs, written.jobs),
		deleteOthers(shifts, written.shifts),
		deleteOthers(planSpaces, written.plan_spaces),
		deleteOthers(floorPlans, written.floor_plans),
		deleteOthers(rooms, written.rooms),
		deleteOthers(floors, written.floors),
		writeRows(floors, written.floors, BY_ID),
		writeRows(floorPlans, written.floor_plans, BY_ID),
		writeRows(planSpaces, written.plan_spaces, BY_ID),
		writeRows(rooms, written.rooms, BY_ID),
		writeRows(shifts, written.shifts, BY_ID),
		writeRows(jobs, written.jobs, BY_ID),
		writeRows(notes, written.notes, BY_ID),
		writeRows(events, written.events, events_),
		...data.properties.map((p) => run("UPDATE properties SET revision = max(revision, ?1) WHERE id = ?2", revisionOf.get(p.id) ?? 1, p.id)),
	]);
	await tellPhones("work", null);
	return { scope: "work", counts: count(written), rowsWritten, durationMs: Date.now() - started };
}

export async function resetStaffAndPins(): Promise<ResetResult> {
	const started = Date.now();
	const data = seedData(started);
	if (!(await baseIsSeeded(data))) return { ...(await resetAll()), scope: "staff" };

	const [everyone, hotels] = await Promise.all([column("SELECT id FROM staff"), column("SELECT id FROM properties")]);
	const pinHashes = await hashPins(data);
	const seededIds = JSON.stringify(SEED_STAFF_IDS);
	const notSeeded = "NOT IN (SELECT value FROM json_each(?1))";
	const written = { staff: staffRows(data, pinHashes), shifts: data.shifts };

	const rowsWritten = await batch([
		// work of people who are removed: unassigned, and back to not started if they were in the middle of it
		run(
			`UPDATE jobs SET state = CASE WHEN state = 'in_progress' THEN 'not_started' ELSE state END,
			                 started_at = CASE WHEN state = 'in_progress' THEN NULL ELSE started_at END,
			                 assignee_id = NULL, version = version + 1
			 WHERE assignee_id IS NOT NULL AND assignee_id ${notSeeded}`,
			seededIds,
		),
		run(`DELETE FROM notes WHERE author_id ${notSeeded}`, seededIds),
		run(`DELETE FROM events WHERE actor_id ${notSeeded}`, seededIds),
		run(`UPDATE access_requests SET created_staff_id = NULL WHERE created_staff_id IS NOT NULL AND created_staff_id ${notSeeded}`, seededIds),
		run("DELETE FROM sessions WHERE staff_id IS NOT NULL"),
		run("DELETE FROM staff_codes"),
		run(`DELETE FROM staff WHERE id ${notSeeded}`, seededIds), // their shifts go with them
		writeRows(staff, written.staff, BY_ID),
		// a seeded person has the seeded shift and no other for that day
		run(`DELETE FROM shifts WHERE staff_id IN (SELECT value FROM json_each(?1)) AND id NOT IN (SELECT value FROM json_each(?2))`, seededIds, JSON.stringify(written.shifts.map((s) => s.id))),
		writeRows(shifts, written.shifts, BY_ID),
		run("UPDATE properties SET revision = revision + 1"),
	]);
	await tellPhones("staff", { propertyIds: hotels, staffIds: [...new Set([...everyone, ...SEED_STAFF_IDS])] });
	return { scope: "staff", counts: count(written), rowsWritten, durationMs: Date.now() - started };
}

export async function clearAccessData(): Promise<ResetResult> {
	const started = Date.now();
	const hotels = await column("SELECT id FROM properties");
	await cancelOpenRequests("Access data was cleared.");
	const tables = ACCESS_TABLES;
	const before = await Promise.all(tables.map((table) => column<number>(`SELECT count(*) FROM ${table}`)));
	const rowsWritten = await batch(tables.map((table) => run(`DELETE FROM ${table}`)));
	await tellPhones("access", { propertyIds: hotels });
	// nothing is written; the counts say how many rows went
	return { scope: "access", counts: Object.fromEntries(tables.map((table, i) => [table, 0 - (before[i]?.[0] ?? 0)])), rowsWritten, durationMs: Date.now() - started };
}

export async function seedIfEmpty(): Promise<boolean> {
	const found = await column<number>("SELECT count(*) FROM properties");
	if ((found[0] ?? 0) > 0) return false;
	await resetAll();
	return true;
}

export function demoSignIns(): DemoSignIns {
	return {
		admin: { ...DEMO_ADMIN },
		hotels: HOTELS.map((hotel) => ({
			propertyId: hotel.id,
			name: hotel.name,
			staff: hotel.staff.map((person) => ({ staffId: person.id, name: person.name, role: person.role, pin: person.pin })),
		})),
	};
}

/** Seeded people by id, with the one-line description used by the demo menu. */
export const seededPeople = new Map(SEED_STAFF.map((person) => [person.id, person]));

export const seed: SeedApi = { resetAll, resetWorkData, resetStaffAndPins, clearAccessData, seedIfEmpty, demoSignIns };

