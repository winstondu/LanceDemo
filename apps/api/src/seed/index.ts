/**
 * Seed and reset. OWNER: seed stream. The signatures are fixed by seed/types.ts (SeedApi);
 * callers import the functions from here.
 *
 * The hotel itself is data in seed/hotel.ts (people, rooms, work) and seed/generated/floorplans.json
 * (geometry, written by floorplans/import.ts). This file only loads it.
 *
 * Every reset is ONE atomic D1 batch (see seed/sql.ts), so a reset either happens or does not, and
 * running one twice gives the same database. Phones are told afterwards, when the data is in place.
 */
import { DEMO_ADMIN, DEMO_DATE, FloorPlanImportSchema, defaultShiftBounds, type FloorPlanImport, type ResetResult, type ResetScope } from "@lance/shared";
import { adminProperties, admins, events, floorPlans, floors, jobs, notes, planSpaces, properties, rooms, shifts, staff, TABLES_DELETE_ORDER } from "../db/schema";
import { hashSecret } from "../lib/crypto";
import { d1 } from "../lib/db";
import { broadcastToAllProperties, cancelAccessRequest, endPropertySessions } from "../lib/live";
import plansJson from "./generated/floorplans.json";
import { HOTELS, SEED_STAFF, SEED_STAFF_IDS, buildSeed, type SeedData } from "./hotel";
import { batch, run, writeRows } from "./sql";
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
	const statement = d1().prepare(sql);
	const result = await (params.length ? statement.bind(...params) : statement).raw<[T]>();
	return result.map((row) => row[0]);
}

/** Current revision per hotel id (empty on a new database). */
async function revisions(): Promise<Map<string, number>> {
	const rows = await d1().prepare("SELECT id, revision FROM properties").all<{ id: string; revision: number }>();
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

/** PINs, hashed side by side: each derivation runs in one of a few Durable Objects (lib/crypto.ts), not in this request. */
async function hashPins(data: SeedData): Promise<Map<string, string | null>> {
	const hashes = await Promise.all(data.staff.map((person) => (person.pin === null ? null : hashSecret(person.pin))));
	return new Map(data.staff.map((person, index) => [person.id, hashes[index] ?? null]));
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

const count = (rows: Record<string, ReadonlyArray<unknown>>): Record<string, number> => Object.fromEntries(Object.entries(rows).map(([table, list]) => [table, list.length]));

// ───────────────────────────── the four resets ─────────────────────────────

export async function resetAll(): Promise<ResetResult> {
	const started = Date.now();
	const data = seedData(started);
	const [base, oldHotels] = await Promise.all([revisions(), column("SELECT id FROM properties")]);
	await cancelOpenRequests("The demo was reset.");
	const passwordHash = await hashSecret(DEMO_ADMIN.password);
	const pinHashes = await hashPins(data);
	const { rows: eventRows, revisionOf } = placeEvents(data, base);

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
	await batch([
		...TABLES_DELETE_ORDER.map((table) => run(`DELETE FROM ${table}`)),
		writeRows(properties, written.properties),
		writeRows(admins, written.admins),
		writeRows(adminProperties, written.admin_properties),
		writeRows(staff, written.staff),
		writeRows(floors, written.floors),
		writeRows(floorPlans, written.floor_plans),
		writeRows(planSpaces, written.plan_spaces),
		writeRows(rooms, written.rooms),
		writeRows(shifts, written.shifts),
		writeRows(jobs, written.jobs),
		writeRows(notes, written.notes),
		writeRows(events, written.events),
	]);
	await tellPhones("all", { propertyIds: [...oldHotels, ...data.properties.map((p) => p.id)] });
	return { scope: "all", counts: count(written), durationMs: Date.now() - started };
}

export async function resetWorkData(): Promise<ResetResult> {
	const started = Date.now();
	const data = seedData(started);
	if (!(await baseIsSeeded(data))) return { ...(await resetAll()), scope: "work" };

	const [base, people] = await Promise.all([revisions(), d1().prepare("SELECT id, property_id, seeded, status FROM staff").all<{ id: string; property_id: string; seeded: number; status: string }>()]);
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

	await batch([
		...["events", "notes", "jobs", "shifts", "plan_spaces", "floor_plans", "rooms", "floors"].map((table) => run(`DELETE FROM ${table}`)),
		writeRows(floors, written.floors),
		writeRows(floorPlans, written.floor_plans),
		writeRows(planSpaces, written.plan_spaces),
		writeRows(rooms, written.rooms),
		writeRows(shifts, written.shifts),
		writeRows(jobs, written.jobs),
		writeRows(notes, written.notes),
		writeRows(events, written.events),
		...data.properties.map((p) => run("UPDATE properties SET revision = max(revision, ?1) WHERE id = ?2", revisionOf.get(p.id) ?? 1, p.id)),
	]);
	await tellPhones("work", null);
	return { scope: "work", counts: count(written), durationMs: Date.now() - started };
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

	await batch([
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
		writeRows(staff, written.staff, { upsertOn: ["id"] }),
		writeRows(shifts, written.shifts, "replace"),
		run("UPDATE properties SET revision = revision + 1"),
	]);
	await tellPhones("staff", { propertyIds: hotels, staffIds: [...new Set([...everyone, ...SEED_STAFF_IDS])] });
	return { scope: "staff", counts: count(written), durationMs: Date.now() - started };
}

export async function clearAccessData(): Promise<ResetResult> {
	const started = Date.now();
	const hotels = await column("SELECT id FROM properties");
	await cancelOpenRequests("Access data was cleared.");
	const tables = ["staff_codes", "access_requests", "sessions", "installation_properties", "installations"] as const;
	const before = await Promise.all(tables.map((table) => column<number>(`SELECT count(*) FROM ${table}`)));
	await batch(tables.map((table) => run(`DELETE FROM ${table}`)));
	await tellPhones("access", { propertyIds: hotels });
	// nothing is written; the counts say how many rows went
	return { scope: "access", counts: Object.fromEntries(tables.map((table, i) => [table, 0 - (before[i]?.[0] ?? 0)])), durationMs: Date.now() - started };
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

