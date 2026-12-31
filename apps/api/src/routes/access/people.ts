/**
 * OWNER: api-access. Helpers shared by the access routes and AccessRequestDO:
 * property lists, staff as the admin panel sees them, creating a person, one-time staff codes.
 */
import {
	AvatarColorSchema,
	defaultShiftBounds,
	serviceDateAt,
	STAFF_CODE_TTL_MS,
	type AdminProperty,
	type AdminStaff,
	type AvatarColor,
	type IssuedCode,
	type PropertySummary,
	type StaffCodePurpose,
	type StaffRole,
} from "@lance/shared";
import { and, asc, count, eq, gt, inArray, isNull } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { adminProperties, floors, installationProperties, properties, rooms, shifts, staff, staffCodes } from "../../db/schema";
import type { PropertyRow, ShiftRow, StaffCodeRow, StaffRow } from "../../db/schema";
import { codeHash, formatCode, randomCode, randomId } from "../../lib/crypto";
import { db } from "../../lib/db";
import { toPropertySummary, toStaffPublic } from "../../lib/mappers";

export type Statement = BatchItem<"sqlite">;

/** Run statements as one atomic batch. */
export async function runBatch(statements: Statement[]): Promise<void> {
	if (statements.length === 0) return;
	await db().batch(statements as [Statement, ...Statement[]]);
}

// ───────────── hotels ─────────────

/** Summaries (with floor and room counts) for hotel rows, in the order given. */
export async function summarize(rows: PropertyRow[]): Promise<PropertySummary[]> {
	if (rows.length === 0) return [];
	const ids = rows.map((row) => row.id);
	const [floorCounts, roomCounts] = await db().batch([
		db().select({ id: floors.propertyId, n: count() }).from(floors).where(inArray(floors.propertyId, ids)).groupBy(floors.propertyId),
		db().select({ id: rooms.propertyId, n: count() }).from(rooms).where(inArray(rooms.propertyId, ids)).groupBy(rooms.propertyId),
	]);
	const floorsOf = new Map(floorCounts.map((row) => [row.id, row.n]));
	const roomsOf = new Map(roomCounts.map((row) => [row.id, row.n]));
	return rows.map((row) => toPropertySummary(row, { floorCount: floorsOf.get(row.id) ?? 0, roomCount: roomsOf.get(row.id) ?? 0 }));
}

/** Hotels this phone is bound to (not revoked), in display order. */
export async function boundProperties(installationId: string): Promise<PropertySummary[]> {
	const rows = await db()
		.select({ property: properties })
		.from(installationProperties)
		.innerJoin(properties, eq(properties.id, installationProperties.propertyId))
		.where(and(eq(installationProperties.installationId, installationId), isNull(installationProperties.revokedAt)))
		.orderBy(asc(properties.sortOrder), asc(properties.name));
	return summarize(rows.map((row) => row.property));
}

/** Hotels the admin manages, each marked with whether this phone is bound to it. */
export async function adminPropertyList(adminId: string, installationId: string): Promise<AdminProperty[]> {
	const [managed, bound] = await Promise.all([
		db()
			.select({ property: properties })
			.from(adminProperties)
			.innerJoin(properties, eq(properties.id, adminProperties.propertyId))
			.where(eq(adminProperties.adminId, adminId))
			.orderBy(asc(properties.sortOrder), asc(properties.name)),
		db()
			.select({ propertyId: installationProperties.propertyId })
			.from(installationProperties)
			.where(and(eq(installationProperties.installationId, installationId), isNull(installationProperties.revokedAt))),
	]);
	const boundIds = new Set(bound.map((row) => row.propertyId));
	const summaries = await summarize(managed.map((row) => row.property));
	return summaries.map((summary) => ({ ...summary, boundToThisPhone: boundIds.has(summary.id) }));
}

/**
 * Statement that binds a phone to a hotel (or lifts an earlier revocation). `byCodeOfStaffId` is
 * set when a one-time staff code did it without an approval, which is what admins are notified of.
 */
export function bindStatement(installationId: string, propertyId: string, adminId: string | null, now: number, byCodeOfStaffId: string | null = null): Statement {
	return db()
		.insert(installationProperties)
		.values({ installationId, propertyId, boundByAdminId: adminId, boundByCodeStaffId: byCodeOfStaffId, boundAt: now, revokedAt: null })
		.onConflictDoUpdate({
			target: [installationProperties.installationId, installationProperties.propertyId],
			// a new binding is a new notification (or none): an earlier "Ok" does not carry over
			set: { boundByAdminId: adminId, boundByCodeStaffId: byCodeOfStaffId, boundAt: now, revokedAt: null, acknowledgedAt: null, acknowledgedByAdminId: null },
		});
}

// ───────────── staff ─────────────

/** Each staff member's shift on the hotel's service date. */
export async function shiftsByStaff(staffIds: string[], serviceDate: string): Promise<Map<string, ShiftRow>> {
	const out = new Map<string, ShiftRow>();
	// At most 100 bound parameters per statement.
	for (let i = 0; i < staffIds.length; i += 90) {
		const rows = await db()
			.select()
			.from(shifts)
			.where(and(eq(shifts.date, serviceDate), inArray(shifts.staffId, staffIds.slice(i, i + 90))));
		for (const row of rows) out.set(row.staffId, row);
	}
	return out;
}

export function toAdminStaff(row: StaffRow, shift: ShiftRow | null | undefined, demoNow: number, code: Pick<StaffCodeRow, "purpose" | "expiresAt"> | null | undefined): AdminStaff {
	return {
		...toStaffPublic(row, shift, demoNow),
		status: row.status,
		failedPinCount: row.failedPinCount,
		lockedAt: row.lockedAt,
		activeCode: code ? { purpose: code.purpose, expiresAt: code.expiresAt } : null,
		limitOverrides: { maxRooms: row.maxRooms, maxCheckouts: row.maxCheckouts, maxFloors: row.maxFloors },
	};
}

/** The newest unused, unexpired one-time code of each given staff member. */
export async function activeCodesByStaff(staffIds: string[]): Promise<Map<string, StaffCodeRow>> {
	const out = new Map<string, StaffCodeRow>();
	const now = Date.now();
	for (let i = 0; i < staffIds.length; i += 90) {
		const rows = await db()
			.select()
			.from(staffCodes)
			.where(and(inArray(staffCodes.staffId, staffIds.slice(i, i + 90)), isNull(staffCodes.usedAt), isNull(staffCodes.revokedAt), gt(staffCodes.expiresAt, now)))
			.orderBy(asc(staffCodes.createdAt));
		for (const row of rows) out.set(row.staffId, row);
	}
	return out;
}

export async function loadAdminStaff(property: PropertyRow, staffId: string): Promise<AdminStaff | null> {
	const row = await db().query.staff.findFirst({ where: and(eq(staff.id, staffId), eq(staff.propertyId, property.id)) });
	if (!row) return null;
	const [shiftMap, codeMap] = await Promise.all([shiftsByStaff([row.id], serviceDateAt(property.demoNow)), activeCodesByStaff([row.id])]);
	return toAdminStaff(row, shiftMap.get(row.id), property.demoNow, codeMap.get(row.id));
}

/** The first avatar colour nobody in the hotel uses; when all are taken, the least used one. */
export function nextAvatarColor(used: readonly AvatarColor[]): AvatarColor {
	const counts = new Map<AvatarColor, number>(AvatarColorSchema.options.map((color) => [color, 0]));
	for (const color of used) counts.set(color, (counts.get(color) ?? 0) + 1);
	let best: AvatarColor = AvatarColorSchema.options[0]!;
	for (const color of AvatarColorSchema.options) {
		if ((counts.get(color) ?? 0) < (counts.get(best) ?? 0)) best = color;
	}
	return best;
}

export interface PlannedCode {
	row: typeof staffCodes.$inferInsert;
	issued: IssuedCode;
}

/** A fresh one-time code for a person: the row to insert (hash only) and the text to show once. */
export async function planStaffCode(staffId: string, purpose: StaffCodePurpose, now: number = Date.now(), issuedByAdminId: string | null = null): Promise<PlannedCode> {
	const plain = randomCode();
	const expiresAt = now + STAFF_CODE_TTL_MS;
	return {
		row: { id: randomId("code"), staffId, purpose, codeHash: await codeHash(plain), expiresAt, usedAt: null, issuedByAdminId, revokedAt: null, revokedByAdminId: null, boundInstallationId: null, setPinHash: null, createdAt: now },
		issued: { code: formatCode(plain), purpose, expiresAt },
	};
}

export interface PlannedPerson {
	staff: StaffRow;
	shift: ShiftRow;
	code: PlannedCode;
	/** Insert the person, their shift for the service date and their first-login code. Run in one batch. */
	statements: Statement[];
}

/**
 * A new staff account without a PIN: the next free avatar colour, today's default shift
 * (5 AM – 1 PM on the hotel's service date) so the person can be given work, and a one-time
 * first-login code. Nothing is written until the statements run.
 */
export async function planNewPerson(property: PropertyRow, input: { name: string; role: StaffRole }, now: number = Date.now(), byAdminId: string | null = null): Promise<PlannedPerson> {
	const existing = await db()
		.select({ avatarColor: staff.avatarColor, sortOrder: staff.sortOrder, status: staff.status })
		.from(staff)
		.where(eq(staff.propertyId, property.id));
	const id = randomId("staff");
	const person: StaffRow = {
		id,
		propertyId: property.id,
		name: input.name.trim(),
		role: input.role,
		avatarColor: nextAvatarColor(existing.filter((row) => row.status === "active").map((row) => row.avatarColor)),
		status: "active",
		pinHash: null,
		failedPinCount: 0,
		lockedAt: null,
		maxRooms: null,
		maxCheckouts: null,
		maxFloors: null,
		seeded: false,
		sortOrder: existing.reduce((max, row) => Math.max(max, row.sortOrder), 0) + 1,
		createdAt: now,
	};
	const date = serviceDateAt(property.demoNow);
	const shift: ShiftRow = { id: randomId("shift"), staffId: id, date, ...defaultShiftBounds(date) };
	const code = await planStaffCode(id, "first_login", now, byAdminId);
	return {
		staff: person,
		shift,
		code,
		statements: [db().insert(staff).values(person), db().insert(shifts).values(shift), db().insert(staffCodes).values(code.row)],
	};
}
