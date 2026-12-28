/**
 * OWNER: api-work. One consistent picture of a hotel's work data, read in a single database round trip,
 * and the builders that turn it into the board shapes. The board endpoint and every PropertyDO
 * command read through here, so a rule checked by a command sees exactly what the board shows.
 */
import {
	computeTotals,
	computeWorkload,
	initialsOf,
	serviceDateAt,
	shiftStateAt,
	toBoardRoom,
	type ActivityEvent,
	type AssignableWorker,
	type BoardResponseT,
	type BoardRoom,
	type BoardWorker,
	type Floor,
	type Job,
	type Note,
	type Room,
} from "@lance/shared";
import { asc, eq } from "drizzle-orm";
import { floors, jobs, notes, properties, rooms, shifts, staff } from "../../db/schema";
import type { EventRow, FloorRow, PropertyRow, RoomRow, ShiftRow, StaffRow } from "../../db/schema";
import { db } from "../../lib/db";
import { fail } from "../../lib/errors";
import { staffLimits, toFloor, toJob, toNote, toProperty, toRoom, toShift } from "../../lib/mappers";

export const FORMER_STAFF_NAME = "Former staff";

export interface Hotel {
	property: PropertyRow;
	demoNow: number;
	serviceDate: string;
	floors: FloorRow[];
	rooms: RoomRow[];
	/** Every staff row of the hotel, disabled ones included (for names). */
	staff: StaffRow[];
	/** staffId → the person's shift on the service date. */
	shifts: Map<string, ShiftRow>;
	/** Jobs for the service date, in a stable order (room, then clean / strip / work orders). */
	jobs: Job[];
	/** Every job of the hotel by id, other dates included. */
	jobById: Map<string, Job>;
	roomById: Map<string, RoomRow>;
	floorById: Map<string, FloorRow>;
	staffById: Map<string, StaffRow>;
	floorOfRoom: Record<string, string>;
	staffNames: Record<string, string>;
}

const KIND_ORDER = { clean: 0, strip: 1, work_order: 2 } as const;
export const byRoomNumber = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** Read the hotel. 404 when there is no such hotel. */
export async function loadHotel(propertyId: string): Promise<Hotel> {
	const d = db();
	const [propertyRows, floorRows, roomRows, staffRows, shiftRows, jobRows, noteRows] = await d.batch([
		d.select().from(properties).where(eq(properties.id, propertyId)),
		d.select().from(floors).where(eq(floors.propertyId, propertyId)).orderBy(asc(floors.number)),
		d.select().from(rooms).where(eq(rooms.propertyId, propertyId)),
		d.select().from(staff).where(eq(staff.propertyId, propertyId)).orderBy(asc(staff.sortOrder), asc(staff.name)),
		d.select({ shift: shifts }).from(shifts).innerJoin(staff, eq(staff.id, shifts.staffId)).where(eq(staff.propertyId, propertyId)),
		d.select().from(jobs).where(eq(jobs.propertyId, propertyId)),
		d
			.select({ note: notes })
			.from(notes)
			.innerJoin(jobs, eq(jobs.id, notes.jobId))
			.where(eq(jobs.propertyId, propertyId))
			.orderBy(asc(notes.createdAt), asc(notes.id)),
	]);
	const property = propertyRows[0] ?? fail("NOT_FOUND", undefined, "No such hotel.");
	const demoNow = property.demoNow;
	const serviceDate = serviceDateAt(demoNow);

	const staffById = new Map(staffRows.map((row) => [row.id, row]));
	const staffNames: Record<string, string> = {};
	for (const row of staffRows) staffNames[row.id] = row.name;

	const notesByJob = new Map<string, Note[]>();
	for (const { note } of noteRows) {
		const list = notesByJob.get(note.jobId) ?? [];
		list.push(toNote(note, staffNames[note.authorId] ?? FORMER_STAFF_NAME));
		notesByJob.set(note.jobId, list);
	}

	roomRows.sort((a, b) => byRoomNumber(a.number, b.number));
	const roomById = new Map(roomRows.map((row) => [row.id, row]));
	const floorOfRoom: Record<string, string> = {};
	for (const row of roomRows) floorOfRoom[row.id] = row.floorId;

	const all = jobRows.map((row) => toJob(row, notesByJob.get(row.id) ?? []));
	all.sort(
		(a, b) =>
			byRoomNumber(roomById.get(a.roomId)?.number ?? "", roomById.get(b.roomId)?.number ?? "") ||
			KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
			a.createdAt - b.createdAt ||
			a.id.localeCompare(b.id),
	);

	const shiftMap = new Map<string, ShiftRow>();
	for (const { shift } of shiftRows) if (shift.date === serviceDate) shiftMap.set(shift.staffId, shift);

	return {
		property,
		demoNow,
		serviceDate,
		floors: floorRows,
		rooms: roomRows,
		staff: staffRows,
		shifts: shiftMap,
		jobs: all.filter((job) => job.serviceDate === serviceDate),
		jobById: new Map(all.map((job) => [job.id, job])),
		roomById,
		floorById: new Map(floorRows.map((row) => [row.id, row])),
		staffById,
		floorOfRoom,
		staffNames,
	};
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

export function activeStaff(hotel: Hotel, staffId: string): StaffRow | null {
	const row = hotel.staffById.get(staffId);
	return row && row.status === "active" ? row : null;
}

export function assignableWorker(hotel: Hotel, row: StaffRow): AssignableWorker {
	const shift = hotel.shifts.get(row.id);
	return {
		id: row.id,
		name: row.name,
		role: row.role,
		shift: shift ? { startsAt: shift.startsAt, endsAt: shift.endsAt } : null,
		limits: staffLimits(hotel.property, row),
	};
}

export function roomWithFloor(hotel: Hotel, row: RoomRow): Room & { floorNumber: number } {
	return { ...toRoom(row), floorNumber: hotel.floorById.get(row.floorId)?.number ?? 0 };
}

/** The room as the board shows it: status code, derived "in cleaning", and its jobs for the service date. */
export function boardRoom(hotel: Hotel, row: RoomRow): BoardRoom {
	return toBoardRoom(
		toRoom(row),
		hotel.floorById.get(row.floorId)?.number ?? 0,
		hotel.jobs.filter((job) => job.roomId === row.id),
	);
}

/** A staff member with shift, limits and workload measured against them. */
export function boardWorker(hotel: Hotel, row: StaffRow): BoardWorker {
	const shift = hotel.shifts.get(row.id) ?? null;
	return {
		id: row.id,
		name: row.name,
		initials: initialsOf(row.name),
		role: row.role,
		avatarColor: row.avatarColor,
		shift: shift ? toShift(shift) : null,
		shiftState: shiftStateAt(shift, hotel.demoNow),
		limits: staffLimits(hotel.property, row),
		workload: computeWorkload({
			workerId: row.id,
			shift,
			demoNow: hotel.demoNow,
			jobs: hotel.jobs,
			floorOfRoom: hotel.floorOfRoom,
		}),
		currentJobId: hotel.jobs.find((job) => job.assigneeId === row.id && job.state === "in_progress")?.id ?? null,
	};
}

export function hotelFloors(hotel: Hotel): Floor[] {
	return hotel.floors.map((row) => toFloor(row, hotel.rooms.filter((room) => room.floorId === row.id).length));
}

export function boardResponse(hotel: Hotel): BoardResponseT {
	const boardRooms = hotel.rooms.map((row) => boardRoom(hotel, row));
	return {
		property: toProperty(hotel.property, { floorCount: hotel.floors.length, roomCount: hotel.rooms.length }),
		revision: hotel.property.revision,
		demoNow: hotel.demoNow,
		serviceDate: hotel.serviceDate,
		floors: hotelFloors(hotel),
		rooms: boardRooms,
		workers: hotel.staff.filter((row) => row.status === "active").map((row) => boardWorker(hotel, row)),
		totals: computeTotals(boardRooms),
	};
}

/** An events row as the Activity feed shows it. */
export function toActivityEvent(
	row: Pick<EventRow, "id" | "propertyId" | "revision" | "type" | "actorId" | "jobId" | "beforeJson" | "afterJson" | "message" | "createdAt">,
	context: { actorName: string | null | undefined; jobKind: Job["kind"]; roomId: string; roomNumber: string },
): ActivityEvent {
	return {
		id: row.id,
		propertyId: row.propertyId,
		revision: row.revision,
		type: row.type,
		actorId: row.actorId,
		actorName: context.actorName ?? FORMER_STAFF_NAME,
		jobId: row.jobId,
		jobKind: context.jobKind,
		roomId: context.roomId,
		roomNumber: context.roomNumber,
		before: row.beforeJson ?? null,
		after: row.afterJson ?? null,
		message: row.message,
		createdAt: row.createdAt,
	};
}
