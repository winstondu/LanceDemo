/** Row → contract shape. Use these so every route returns the same thing for the same entity. */
import {
	initialsOf,
	resolveLimits,
	serviceDateAt,
	shiftStateAt,
	type Floor,
	type Job,
	type Limits,
	type Note,
	type Property,
	type PropertySummary,
	type Room,
	type Shift,
	type StaffPublic,
	type StaffSelf,
} from "@lance/shared";
import { and, count, eq } from "drizzle-orm";
import { floors, properties, rooms, shifts } from "../db/schema";
import type { FloorRow, JobRow, NoteRow, PropertyRow, RoomRow, ShiftRow, StaffRow } from "../db/schema";
import { db } from "./db";
import { fail } from "./errors";

export function propertyLimits(row: PropertyRow): Limits {
	return { maxRooms: row.maxRooms, maxCheckouts: row.maxCheckouts, maxFloors: row.maxFloors };
}
export function staffLimits(property: PropertyRow, person: StaffRow): Limits {
	return resolveLimits(propertyLimits(property), person);
}

export function toPropertySummary(row: PropertyRow, counts: { floorCount: number; roomCount: number }): PropertySummary {
	return { id: row.id, name: row.name, timezone: row.timezone, ...counts };
}
export function toProperty(row: PropertyRow, counts: { floorCount: number; roomCount: number }): Property {
	return {
		...toPropertySummary(row, counts),
		revision: row.revision,
		demoNow: row.demoNow,
		serviceDate: serviceDateAt(row.demoNow),
		limits: propertyLimits(row),
	};
}

export async function propertyCounts(propertyId: string): Promise<{ floorCount: number; roomCount: number }> {
	const [f, r] = await db().batch([
		db().select({ n: count() }).from(floors).where(eq(floors.propertyId, propertyId)),
		db().select({ n: count() }).from(rooms).where(eq(rooms.propertyId, propertyId)),
	]);
	return { floorCount: f[0]?.n ?? 0, roomCount: r[0]?.n ?? 0 };
}

/** The hotel row, or 404 NOT_FOUND. */
export async function loadPropertyRow(propertyId: string): Promise<PropertyRow> {
	const row = await db().query.properties.findFirst({ where: eq(properties.id, propertyId) });
	return row ?? fail("NOT_FOUND", undefined, "No such hotel.");
}
export async function loadPropertySummary(propertyId: string): Promise<PropertySummary> {
	const [row, counts] = await Promise.all([loadPropertyRow(propertyId), propertyCounts(propertyId)]);
	return toPropertySummary(row, counts);
}
export async function loadProperty(propertyId: string): Promise<Property> {
	const [row, counts] = await Promise.all([loadPropertyRow(propertyId), propertyCounts(propertyId)]);
	return toProperty(row, counts);
}

export function toShift(row: ShiftRow): Shift {
	return { id: row.id, staffId: row.staffId, date: row.date, startsAt: row.startsAt, endsAt: row.endsAt };
}

/** `shift` is the person's shift on the service date (or null); `demoNow` is properties.demo_now. */
export function toStaffPublic(row: StaffRow, shift: ShiftRow | null | undefined, demoNow: number): StaffPublic {
	return {
		id: row.id,
		propertyId: row.propertyId,
		name: row.name,
		initials: initialsOf(row.name),
		role: row.role,
		avatarColor: row.avatarColor,
		hasPin: row.pinHash !== null,
		locked: row.lockedAt !== null,
		onShift: shiftStateAt(shift ?? null, demoNow) === "on",
	};
}
export function toStaffSelf(row: StaffRow, shift: ShiftRow | null | undefined, demoNow: number): StaffSelf {
	return { ...toStaffPublic(row, shift, demoNow), shift: shift ? toShift(shift) : null };
}

/** The person's shift on the hotel's service date. */
export async function loadShift(staffId: string, serviceDate: string): Promise<ShiftRow | null> {
	const row = await db().query.shifts.findFirst({ where: and(eq(shifts.staffId, staffId), eq(shifts.date, serviceDate)) });
	return row ?? null;
}

export function toFloor(row: FloorRow, roomCount: number): Floor {
	return { id: row.id, propertyId: row.propertyId, number: row.number, name: row.name, roomCount };
}

export function toRoom(row: RoomRow): Room {
	return {
		id: row.id,
		propertyId: row.propertyId,
		floorId: row.floorId,
		number: row.number,
		roomType: row.roomType,
		occupancy: row.occupancy,
		condition: row.condition,
		outOfOrder: row.outOfOrder,
		checkoutDate: row.checkoutDate,
	};
}

export function toNote(row: NoteRow, authorName: string): Note {
	return { id: row.id, jobId: row.jobId, authorId: row.authorId, authorName, body: row.body, createdAt: row.createdAt };
}

/** `notes` must already be this job's notes, oldest first. */
export function toJob(row: JobRow, notes: Note[]): Job {
	return {
		id: row.id,
		propertyId: row.propertyId,
		roomId: row.roomId,
		kind: row.kind,
		serviceDate: row.serviceDate,
		state: row.state,
		assigneeId: row.assigneeId,
		priority: row.priority,
		plannedMinutes: row.plannedMinutes,
		startedAt: row.startedAt,
		completedAt: row.completedAt,
		version: row.version,
		cleanType: row.cleanType,
		category: row.category,
		title: row.title,
		description: row.description,
		source: row.source,
		createdAt: row.createdAt,
		notes,
	};
}
