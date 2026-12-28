/** A small hotel (plus an empty second one) with one of everything the console shows. */
import { DEMO_DATE, DEMO_NOW_MS, defaultShiftBounds } from "@lance/shared";
import {
	accessRequests, adminProperties, admins, events, floorPlans, floors, installationProperties, installations, jobs, notes,
	planSpaces, properties, rooms, sessions, shifts, staff, staffCodes, TABLES_DELETE_ORDER,
} from "../../src/db/schema";
import { createSession } from "../../src/lib/auth";
import { codeHash, hashSecret, keyedHash, randomId, randomToken } from "../../src/lib/crypto";
import { rawDb, db } from "../../src/lib/db";

export async function loadFixture() {
	await rawDb().batch(TABLES_DELETE_ORDER.map((t) => rawDb().prepare(`DELETE FROM ${t}`)));
	const now = Date.now();
	const hotel = { timezone: "America/New_York", demoNow: DEMO_NOW_MS, maxRooms: 10, maxCheckouts: 6, maxFloors: 2 };
	await db().insert(properties).values([
		{ id: "p1", name: "Demo Hotel", revision: 7, sortOrder: 0, ...hotel },
		{ id: "p2", name: "Second Hotel", revision: 3, sortOrder: 1, ...hotel },
	]);
	const pin = await hashSecret("1234");
	await db().insert(admins).values({ id: "a1", username: "winston@lance.live", passwordHash: await hashSecret("lance"), name: "Winston" });
	await db().insert(adminProperties).values([{ adminId: "a1", propertyId: "p1" }, { adminId: "a1", propertyId: "p2" }]);
	await db().insert(staff).values({ id: "s_maya", propertyId: "p1", name: "Maya Chen", role: "housekeeper", avatarColor: "mauve", pinHash: pin, seeded: true, createdAt: now });
	await db().insert(staff).values({ id: "s_new", propertyId: "p1", name: "Nora Added", role: "housekeeper", avatarColor: "teal", pinHash: pin, seeded: false, sortOrder: 9, createdAt: now });
	const shift = defaultShiftBounds();
	await db().insert(shifts).values([{ id: "sh1", staffId: "s_maya", date: DEMO_DATE, ...shift }, { id: "sh2", staffId: "s_new", date: DEMO_DATE, ...shift }]);
	await db().insert(floors).values({ id: "f1", propertyId: "p1", number: 1, name: "Floor 1" });
	await db().insert(floorPlans).values({ id: "fp1", floorId: "f1", width: 300, height: 100, decorJson: [{ kind: "wall", d: "M0 0 H300" }] });
	await db().insert(rooms).values([
		{ id: "r101", propertyId: "p1", floorId: "f1", number: "101", roomType: "KING", occupancy: "vacant", condition: "dirty", checkoutDate: DEMO_DATE },
		{ id: "r102", propertyId: "p1", floorId: "f1", number: "102", roomType: "KING", occupancy: "occupied", condition: "clean" },
	]);
	await db().insert(planSpaces).values([
		{ id: "sp1", planId: "fp1", roomId: "r101", kind: "guestroom", label: "101", polygonJson: [[0, 0], [100, 0], [100, 100], [0, 100]], labelX: 50, labelY: 50 },
		{ id: "sp2", planId: "fp1", roomId: null, kind: "corridor", label: "Corridor", polygonJson: [[100, 0], [200, 0], [200, 100], [100, 100]], labelX: 150, labelY: 50 },
	]);
	const clean = { propertyId: "p1", kind: "clean", serviceDate: DEMO_DATE, plannedMinutes: 30, cleanType: "full_service", category: "checkout", createdAt: now } as const;
	await db().insert(jobs).values({ id: "j1", roomId: "r101", assigneeId: "s_new", state: "in_progress", startedAt: now, completedAt: null, ...clean });
	await db().insert(jobs).values({ id: "j2", roomId: "r102", assigneeId: "s_new", state: "completed", startedAt: now, completedAt: now, ...clean });
	await db().insert(jobs).values({ id: "j3", roomId: "r102", assigneeId: "s_maya", state: "in_progress", startedAt: now, completedAt: null, ...clean });
	await db().insert(notes).values({ id: "n1", jobId: "j1", authorId: "s_new", body: "Extra towels", createdAt: now });
	await db().insert(events).values({ id: "e1", propertyId: "p1", revision: 7, actorId: "s_maya", type: "job.assigned", jobId: "j1", message: "101 assigned to Nora", createdAt: now });
	await db().insert(staffCodes).values({ id: "c1", staffId: "s_new", purpose: "first_login", codeHash: await codeHash("ABCD2345"), expiresAt: now + 60_000, createdAt: now });
	return now;
}

export async function addPhone(label: string, propertyIds: string[] = []) {
	const now = Date.now();
	const id = randomId("inst");
	const secret = randomToken();
	await db().insert(installations).values({ id, secretHash: await keyedHash(secret), label, createdAt: now, lastSeenAt: now });
	for (const propertyId of propertyIds) await db().insert(installationProperties).values({ installationId: id, propertyId, boundByAdminId: "a1", boundAt: now });
	return { id, header: `${id}.${secret}` };
}

export const signOn = (installationId: string, propertyId: string, staffId: string) => createSession({ installationId, propertyId, staffId });

export async function addRequest(installationId: string, status: "pending" | "decided" = "pending") {
	const id = randomId("req");
	await db().insert(accessRequests).values({
		id, installationId, wantsPhone: true, wantsUser: true, name: "Pat Doe", role: "housekeeper", status,
		codeHash: await codeHash(id), codeExpiresAt: Date.now() + 60_000, connectSecretHash: "secret-connect-hash", createdAt: Date.now(),
	});
	return id;
}

export const allSessions = () => db().select().from(sessions);
