/** Test data for the access tests: two hotels, two admins, a few staff. OWNER: api-access. */
import { exports } from "cloudflare:workers";
import { DEMO_NOW_MS, defaultShiftBounds, serviceDateAt } from "@lance/shared";
import { eq } from "drizzle-orm";
import { accessRequests, adminProperties, admins, floors, properties, rooms, shifts, staff } from "../../src/db/schema";
import { hashSecret } from "../../src/lib/crypto";
import { db } from "../../src/lib/db";
import { call, openSocket, record } from "../helpers";

export const ADMIN = { username: "winston@lance.live", password: "lance" };
export const OTHER_ADMIN = { username: "other@lance.live", password: "second" };
export const PINS = { s_sup: "1111", s_maya: "2222", s_sam: "3333", s2_lee: "4444" } as const;

let loaded = false;
/** Hotel p1 (Demo Hotel: Jordan, Maya, Sam, and Nia without a PIN) and p2 (Annex: Lee). ADMIN manages both, OTHER_ADMIN only p2. */
export async function loadFixture(): Promise<void> {
	if (loaded) return;
	loaded = true;
	const now = Date.now();
	const hotel = { timezone: "America/New_York", demoNow: DEMO_NOW_MS, maxRooms: 10, maxCheckouts: 6, maxFloors: 2 };
	await db().insert(properties).values([
		{ id: "p1", name: "Demo Hotel", sortOrder: 1, ...hotel },
		{ id: "p2", name: "Annex", sortOrder: 2, ...hotel },
	]);
	await db().insert(floors).values([
		{ id: "f1", propertyId: "p1", number: 1, name: "Floor 1" },
		{ id: "f2", propertyId: "p1", number: 2, name: "Floor 2" },
	]);
	await db().insert(rooms).values([
		{ id: "r101", propertyId: "p1", floorId: "f1", number: "101", roomType: "King", occupancy: "vacant", condition: "dirty" },
		{ id: "r201", propertyId: "p1", floorId: "f2", number: "201", roomType: "King", occupancy: "vacant", condition: "dirty" },
		{ id: "r202", propertyId: "p1", floorId: "f2", number: "202", roomType: "King", occupancy: "vacant", condition: "dirty" },
	]);
	await db().insert(admins).values([
		{ id: "a1", username: ADMIN.username, passwordHash: await hashSecret(ADMIN.password), name: "Winston" },
		{ id: "a2", username: OTHER_ADMIN.username, passwordHash: await hashSecret(OTHER_ADMIN.password), name: "Other" },
	]);
	await db().insert(adminProperties).values([
		{ adminId: "a1", propertyId: "p1" },
		{ adminId: "a1", propertyId: "p2" },
		{ adminId: "a2", propertyId: "p2" },
	]);
	await db().insert(staff).values([
		{ id: "s_sup", propertyId: "p1", name: "Jordan Blake", role: "supervisor", avatarColor: "sage", pinHash: await hashSecret(PINS.s_sup), seeded: true, sortOrder: 1, createdAt: now },
		{ id: "s_maya", propertyId: "p1", name: "Maya Chen", role: "housekeeper", avatarColor: "mauve", pinHash: await hashSecret(PINS.s_maya), seeded: true, sortOrder: 2, createdAt: now },
		{ id: "s_sam", propertyId: "p1", name: "Sam Okafor", role: "maintenance", avatarColor: "slate", pinHash: await hashSecret(PINS.s_sam), seeded: true, sortOrder: 3, createdAt: now },
		{ id: "s_nia", propertyId: "p1", name: "Nia Brooks", role: "housekeeper", avatarColor: "clay", pinHash: null, seeded: true, sortOrder: 4, createdAt: now },
		{ id: "s_gone", propertyId: "p1", name: "Former Person", role: "housekeeper", avatarColor: "teal", status: "disabled", pinHash: null, seeded: true, sortOrder: 5, createdAt: now },
		{ id: "s2_lee", propertyId: "p2", name: "Lee Wong", role: "housekeeper", avatarColor: "sage", pinHash: await hashSecret(PINS.s2_lee), seeded: true, sortOrder: 1, createdAt: now },
	]);
	const date = serviceDateAt(DEMO_NOW_MS);
	await db().insert(shifts).values([
		{ id: "sh_sup", staffId: "s_sup", date, ...defaultShiftBounds(date) },
		{ id: "sh_maya", staffId: "s_maya", date, ...defaultShiftBounds(date) },
	]);
}

export interface Phone {
	installationId: string;
	/** "<installationId>.<secret>" */
	installation: string;
}
export async function newPhone(label = "test phone"): Promise<Phone> {
	const res = await call("POST", "/api/installations", { body: { label } });
	if (res.status !== 200) throw new Error(`installation failed: ${JSON.stringify(res.json)}`);
	return { installationId: res.json.installationId, installation: `${res.json.installationId}.${res.json.secret}` };
}

/** Admin login on a phone; with `bind`, the phone is bound to that hotel and the hotel selected. */
export async function adminOn(phone: Phone, options: { bind?: string; admin?: { username: string; password: string } } = {}): Promise<string> {
	const res = await call("POST", "/api/auth/admin", { installation: phone.installation, body: options.admin ?? ADMIN });
	if (res.status !== 200) throw new Error(`admin login failed: ${JSON.stringify(res.json)}`);
	const token: string = res.json.session.token;
	if (options.bind) {
		const bound = await call("POST", `/api/admin/properties/${options.bind}/bind`, { installation: phone.installation, token });
		if (bound.status !== 200) throw new Error(`bind failed: ${JSON.stringify(bound.json)}`);
	}
	return token;
}

/** A phone bound to a hotel (by an admin who logged in on it and out again). */
export async function boundPhone(propertyId = "p1"): Promise<Phone> {
	const phone = await newPhone();
	const token = await adminOn(phone, { bind: propertyId });
	await call("POST", "/api/auth/logout", { installation: phone.installation, token });
	return phone;
}

export interface OpenRequest {
	requestId: string;
	connectSecret: string;
	state: any;
	socket: WebSocket;
	log: ReturnType<typeof record>;
}
/** Create an access request and connect its live socket; resolves after the first state arrived. */
export async function openRequest(phone: Phone, body: { wantsPhone: boolean; wantsUser: boolean; name?: string; role?: string }): Promise<OpenRequest> {
	const res = await call("POST", "/api/access-requests", { installation: phone.installation, body });
	if (res.status !== 200) throw new Error(`request failed: ${JSON.stringify(res.json)}`);
	const { connectSecret, state } = res.json;
	const { socket, log } = await connect(phone, state.requestId, connectSecret);
	const first = await log.next();
	return { requestId: state.requestId, connectSecret, state: first.state, socket, log };
}
export async function connect(phone: Phone, requestId: string, connectSecret: string) {
	const socket = await openSocket(`/api/live/request/${requestId}`);
	const log = record(socket);
	socket.send(JSON.stringify({ type: "auth", installation: phone.installation, connectSecret }));
	return { socket, log };
}

export function requestStub(requestId: string) {
	return exports.AccessRequestDO.getByName(requestId);
}
export async function requestRow(requestId: string) {
	return db().query.accessRequests.findFirst({ where: eq(accessRequests.id, requestId) });
}
/** Poll until `check` returns something truthy (the Durable Object handles socket events asynchronously). */
export async function until<T>(check: () => Promise<T | null | undefined | false>, what = "condition"): Promise<T> {
	for (let i = 0; i < 200; i++) {
		const value = await check();
		if (value) return value;
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	throw new Error(`Timed out waiting for ${what}`);
}
export async function untilStatus(requestId: string, status: string) {
	return until(async () => ((await requestRow(requestId))?.status === status ? requestRow(requestId) : null), `request ${status}`);
}
