/**
 * A small hotel for the api-work tests (the real mock hotel belongs to the seed stream).
 *
 *   p1 "Test Hotel": limits 3 rooms / 2 checkouts / 2 floors; floors 1-3; rooms 101-104, 201-204, 301-302
 *   staff: Jordan + Alex (supervisors), Maya + Priya (housekeepers, on shift), Sam (maintenance),
 *          Omar (housekeeper, shift ended), Nina (housekeeper, no shift)
 *   p2 "Other Hotel": one floor, one room, one housekeeper
 *
 * Jobs are added by each test with `addJob`.
 */
import { DEMO_DATE, DEMO_NOW_MS, defaultShiftBounds, demoLocalTime, type Job } from "@lance/shared";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { floors, installations, jobs, properties, rooms, shifts, staff, TABLES_DELETE_ORDER } from "../../src/db/schema";
import { createSession } from "../../src/lib/auth";
import { keyedHash, randomId, randomToken } from "../../src/lib/crypto";
import { db, rawDb } from "../../src/lib/db";
import { call, openSocket, record, type CallResult } from "../helpers";

export const P1 = "p1";
export const P2 = "p2";
export const ROOM_NUMBERS = ["101", "102", "103", "104", "201", "202", "203", "204", "301", "302"];
export const roomId = (number: string) => `room_${number}`;
export const floorId = (number: string | number) => `floor_${String(number)[0]}`;

export async function wipe(): Promise<void> {
	await rawDb().batch(TABLES_DELETE_ORDER.map((table) => rawDb().prepare(`DELETE FROM ${table}`)));
}

export async function seedHotel(): Promise<void> {
	await wipe();
	const now = Date.now();
	const d = db();
	await d.insert(properties).values([
		{ id: P1, name: "Test Hotel", timezone: "America/New_York", demoNow: DEMO_NOW_MS, maxRooms: 3, maxCheckouts: 2, maxFloors: 2, revision: 10 },
		{ id: P2, name: "Other Hotel", timezone: "America/New_York", demoNow: DEMO_NOW_MS, maxRooms: 3, maxCheckouts: 2, maxFloors: 2, sortOrder: 1 },
	]);
	await d.insert(floors).values([
		{ id: "floor_1", propertyId: P1, number: 1, name: "Floor 1" },
		{ id: "floor_2", propertyId: P1, number: 2, name: "Floor 2" },
		{ id: "floor_3", propertyId: P1, number: 3, name: "Floor 3" },
		{ id: "p2_floor_1", propertyId: P2, number: 1, name: "Floor 1" },
	]);
	await d.insert(rooms).values([
		...ROOM_NUMBERS.map((number) => ({
			id: roomId(number),
			propertyId: P1,
			floorId: floorId(number),
			number,
			roomType: "KING",
			occupancy: "vacant" as const,
			condition: "dirty" as const,
		})),
		{ id: "p2_room_101", propertyId: P2, floorId: "p2_floor_1", number: "101", roomType: "KING", occupancy: "vacant" as const, condition: "dirty" as const },
	]);
	const person = (id: string, name: string, role: "supervisor" | "housekeeper" | "maintenance", sortOrder: number, propertyId = P1) => ({
		id,
		propertyId,
		name,
		role,
		avatarColor: (["sage", "mauve", "slate", "clay", "teal", "gold", "rose", "indigo"] as const)[sortOrder % 8]!,
		sortOrder,
		createdAt: now,
		seeded: true,
	});
	await d.insert(staff).values([
		person("jordan", "Jordan Blake", "supervisor", 0),
		person("alex", "Alex Kim", "supervisor", 1),
		person("maya", "Maya Chen", "housekeeper", 2),
		person("priya", "Priya Patel", "housekeeper", 3),
		person("sam", "Sam Okafor", "maintenance", 4),
		person("omar", "Omar Haddad", "housekeeper", 5),
		person("nina", "Nina Rossi", "housekeeper", 6),
		person("p2_hk", "Lena Fox", "housekeeper", 0, P2),
	]);
	const day = defaultShiftBounds(DEMO_DATE);
	await d.insert(shifts).values([
		...["jordan", "alex", "maya", "priya", "sam", "p2_hk"].map((id) => ({ id: `shift_${id}`, staffId: id, date: DEMO_DATE, ...day })),
		// Omar worked the night: 0:00 – 8:00, over by the demo clock (9:41).
		{ id: "shift_omar", staffId: "omar", date: DEMO_DATE, startsAt: demoLocalTime(DEMO_DATE, 0), endsAt: demoLocalTime(DEMO_DATE, 8) },
	]);
}

let jobSeq = 0;
/** Add a job (a 30-minute unassigned stayover clean unless told otherwise). Returns its id. */
export async function addJob(room: string, partial: Partial<typeof jobs.$inferInsert> = {}): Promise<string> {
	const id = partial.id ?? `job_${++jobSeq}`;
	const kind = partial.kind ?? "clean";
	await db()
		.insert(jobs)
		.values({
			id,
			propertyId: P1,
			roomId: roomId(room),
			kind,
			serviceDate: DEMO_DATE,
			plannedMinutes: 30,
			cleanType: kind === "clean" ? "full_service" : null,
			category: kind === "clean" ? "stayover" : null,
			title: kind === "work_order" ? "AC not cooling" : null,
			source: kind === "work_order" ? "guest" : null,
			createdAt: Date.now(),
			...partial,
		});
	return id;
}

export async function jobRow(id: string) {
	const row = await db().query.jobs.findFirst({ where: eq(jobs.id, id) });
	if (!row) throw new Error(`No job ${id}`);
	return row;
}
export async function revisionOf(propertyId = P1): Promise<number> {
	return (await db().query.properties.findFirst({ where: eq(properties.id, propertyId) }))!.revision;
}

export interface Phone {
	staffId: string;
	installation: string;
	token: string;
	get: <T = any>(path: string) => Promise<CallResult<T>>;
	post: <T = any>(path: string, body?: unknown) => Promise<CallResult<T>>;
	/** POST /properties/p1/assignments with a fresh requestId unless one is given. */
	assign: (action: "assign" | "unassign", room: string, workerId: string, version: number, requestId?: string) => Promise<CallResult>;
}

/** A separate phone (its own installation) signed on as a staff member. */
export async function signOn(staffId: string, propertyId = P1): Promise<Phone> {
	const now = Date.now();
	const secret = randomToken();
	const installationId = randomId("inst");
	await db().insert(installations).values({ id: installationId, secretHash: await keyedHash(secret), label: staffId, createdAt: now, lastSeenAt: now });
	const session = await createSession({ installationId, propertyId, staffId });
	const installation = `${installationId}.${secret}`;
	const options = { installation, token: session.token };
	const phone: Phone = {
		staffId,
		installation,
		token: session.token,
		get: (path) => call("GET", `/api${path}`, options),
		post: (path, body = {}) => call("POST", `/api${path}`, { ...options, body }),
		assign: (action, room, workerId, version, requestId = requestIdFor()) =>
			phone.post(`/properties/${propertyId}/assignments`, { action, roomId: roomId(room), workerId, version, requestId }),
	};
	return phone;
}

export const requestIdFor = () => crypto.randomUUID();

/** Open the hotel's live socket for a phone and wait for "ready". */
export async function listen(phone: Phone, propertyId = P1) {
	const socket = await openSocket(`/api/live/property/${propertyId}`);
	const log = record(socket);
	socket.send(JSON.stringify({ type: "auth", token: phone.token, installation: phone.installation }));
	const ready = await log.next();
	if (ready?.type !== "ready") throw new Error(`Expected "ready", got ${JSON.stringify(ready)}`);
	return { socket, log, ready, close: () => socket.close(1000) };
}

export type { Job };
