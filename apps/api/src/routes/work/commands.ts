/**
 * OWNER: api-work. The changes to work data. PropertyDO runs `runCommand` for one command at a
 * time (its queue), so each command here:
 *
 *   1. reads the hotel fresh (one database round trip),
 *   2. checks the rules with the shared pure functions (evaluateAssignment / evaluateUndo),
 *   3. writes one atomic batch: the event, the job (guarded by `version = <as read>`), the
 *      hotel's revision + 1, and whatever else the change touches,
 *   4. returns the response and the "board.delta" for PropertyDO to broadcast.
 *
 * The version guard is the second safeguard: if anything else changed the job between the read
 * and the write (a reset, another writer), no statement of the batch takes effect, and the
 * command is evaluated once more on fresh data.
 */
import {
	evaluateAssignment,
	evaluateUndo,
	type ActivityEvent,
	type AssignmentResponseT,
	type BoardRoom,
	type BoardWorker,
	type EventType,
	type Job,
	type JobActionResponseT,
	type JobSnapshot,
	type Note,
} from "@lance/shared";
import { and, eq } from "drizzle-orm";
import { events } from "../../db/schema";
import type { EventRow } from "../../db/schema";
import type { PropertyCommand } from "../../do/property-protocol";
import { randomId } from "../../lib/crypto";
import { rawDb, db } from "../../lib/db";
import { ApiError, fail, ok, refused, type Result } from "../../lib/errors";
import {
	activeStaff,
	assignableWorker,
	boardRoom,
	boardWorker,
	firstName,
	loadHotel,
	roomWithFloor,
	toActivityEvent,
	type Hotel,
} from "./hotel";

export interface BoardDelta {
	revision: number;
	rooms: BoardRoom[];
	workers: BoardWorker[];
	activity: ActivityEvent | null;
}
export interface CommandOutcome {
	result: Result<unknown>;
	/** Present when the command changed something: PropertyDO broadcasts it as "board.delta". */
	delta?: BoardDelta;
}

type JobPatch = Partial<Pick<Job, "assigneeId" | "state" | "startedAt" | "completedAt">>;

/** One change, fully decided, ready to be written. */
export interface Change {
	/** Id of the event this change will be recorded as (decided up front so responses can name it). */
	eventId: string;
	type: EventType;
	actorId: string;
	/** The job as read. Its `version` is the write guard. */
	job: Job;
	patch: JobPatch;
	message: string;
	/** Idempotency key (assignments and undo). */
	requestId?: string;
	/** The response to replay for `requestId`, without `revision`. */
	response?: Record<string, unknown>;
	/** job.note_added: the note to insert. */
	note?: { id: string; authorId: string; body: string; createdAt: number };
	/** A clean was completed: the room becomes clean and its open strip is completed too. */
	completesClean?: boolean;
	/** assignment.undone: the event this one undoes. */
	undoneEventId?: string;
}
export interface Committed {
	eventId: string;
	revision: number;
	createdAt: number;
	before: JobSnapshot;
	after: JobSnapshot;
}

export const newEventId = () => randomId("evt");
const snapshot = (job: Job): JobSnapshot => ({
	state: job.state,
	assigneeId: job.assigneeId,
	version: job.version,
	startedAt: job.startedAt,
	completedAt: job.completedAt,
});
/** The job as it will be after the change. */
function jobAfter(change: Change): Job {
	const notes: Note[] = change.note ? [...change.job.notes, { ...change.note, jobId: change.job.id, authorName: "" }] : change.job.notes;
	return { ...change.job, ...change.patch, version: change.job.version + 1, notes };
}

/**
 * Write a change in one atomic batch. Returns null, having written nothing, when the job's
 * version is no longer the one that was read.
 */
export async function commitChange(propertyId: string, change: Change): Promise<Committed | null> {
	const database = rawDb();
	const eventId = change.eventId;
	const createdAt = Date.now();
	const before = snapshot(change.job);
	const afterJob = jobAfter(change);
	const after = snapshot(afterJob);
	const ifWritten = "EXISTS (SELECT 1 FROM events WHERE id = ?)";

	const statements: D1PreparedStatement[] = [
		// 1. The event, numbered with the hotel's next revision; only if the job is still at the version read.
		database
			.prepare(
				`INSERT INTO events (id, property_id, revision, actor_id, type, job_id, before_json, after_json, message, request_id, response_json, created_at)
				 SELECT ?, p.id, p.revision + 1, ?, ?, j.id, ?, ?, ?, ?, ?, ?
				 FROM properties p JOIN jobs j ON j.property_id = p.id
				 WHERE p.id = ? AND j.id = ? AND j.version = ?`,
			)
			.bind(
				eventId,
				change.actorId,
				change.type,
				JSON.stringify(before),
				JSON.stringify(after),
				change.message,
				change.requestId ?? null,
				change.response ? JSON.stringify(change.response) : null,
				createdAt,
				propertyId,
				change.job.id,
				change.job.version,
			),
		// 2. The job, under the same guard.
		database
			.prepare(
				`UPDATE jobs SET assignee_id = ?, state = ?, started_at = ?, completed_at = ?, version = version + 1
				 WHERE id = ? AND property_id = ? AND version = ?`,
			)
			.bind(afterJob.assigneeId, afterJob.state, afterJob.startedAt, afterJob.completedAt, change.job.id, propertyId, change.job.version),
		// 3. The hotel's revision, only if the event was written.
		database.prepare(`UPDATE properties SET revision = revision + 1 WHERE id = ? AND ${ifWritten} RETURNING revision`).bind(propertyId, eventId),
	];
	if (change.note) {
		statements.push(
			database
				.prepare(`INSERT INTO notes (id, job_id, author_id, body, created_at) SELECT ?, ?, ?, ?, ? WHERE ${ifWritten}`)
				.bind(change.note.id, change.job.id, change.note.authorId, change.note.body, change.note.createdAt, eventId),
		);
	}
	if (change.completesClean) {
		statements.push(
			database.prepare(`UPDATE rooms SET condition = 'clean' WHERE id = ? AND ${ifWritten}`).bind(change.job.roomId, eventId),
			database
				.prepare(
					`UPDATE jobs SET state = 'completed', completed_at = ?, version = version + 1
					 WHERE room_id = ? AND kind = 'strip' AND service_date = ? AND state != 'completed' AND ${ifWritten}`,
				)
				.bind(createdAt, change.job.roomId, change.job.serviceDate, eventId),
		);
	}
	if (change.undoneEventId) {
		statements.push(
			database.prepare(`UPDATE events SET undone_by_event_id = ? WHERE id = ? AND ${ifWritten}`).bind(eventId, change.undoneEventId, eventId),
		);
	}

	const results = await database.batch<{ revision: number }>(statements);
	if ((results[0]?.meta.changes ?? 0) !== 1) return null;
	const revision = results[2]?.results[0]?.revision;
	if (typeof revision !== "number") throw new Error("The hotel's revision was not written.");
	return { eventId, revision, createdAt, before, after };
}

/** Bring the in-memory hotel in line with what was just written, and describe it for the live sockets. */
function applyChange(hotel: Hotel, change: Change, committed: Committed): BoardDelta {
	const job = change.job;
	const touched = new Set<string>();
	if (job.assigneeId) touched.add(job.assigneeId);
	Object.assign(job, change.patch, { version: job.version + 1 });
	if (job.assigneeId) touched.add(job.assigneeId);
	if (change.note) {
		job.notes = [...job.notes, { ...change.note, jobId: job.id, authorName: hotel.staffNames[change.note.authorId] ?? "" }];
	}
	const room = hotel.roomById.get(job.roomId);
	if (change.completesClean && room) {
		room.condition = "clean";
		for (const other of hotel.jobs) {
			if (other.roomId !== job.roomId || other.kind !== "strip" || other.state === "completed" || other.serviceDate !== job.serviceDate) continue;
			Object.assign(other, { state: "completed", completedAt: committed.createdAt, version: other.version + 1 });
			if (other.assigneeId) touched.add(other.assigneeId);
		}
	}
	hotel.property.revision = committed.revision;

	const workers: BoardWorker[] = [];
	for (const id of touched) {
		const row = activeStaff(hotel, id);
		if (row) workers.push(boardWorker(hotel, row));
	}
	return {
		revision: committed.revision,
		rooms: room ? [boardRoom(hotel, room)] : [],
		workers,
		activity: room
			? toActivityEvent(
					{
						id: committed.eventId,
						propertyId: hotel.property.id,
						revision: committed.revision,
						type: change.type,
						actorId: change.actorId,
						jobId: job.id,
						beforeJson: committed.before,
						afterJson: committed.after,
						message: change.message,
						createdAt: committed.createdAt,
					},
					{ actorName: hotel.staffNames[change.actorId], jobKind: job.kind, roomId: room.id, roomNumber: room.number },
				)
			: null,
	};
}

/** What a command decided after reading the hotel. */
type Plan =
	| { kind: "done"; data: unknown }
	| { kind: "change"; change: Change; respond: (hotel: Hotel, committed: Committed) => unknown };

const ATTEMPTS = 2;

/** Run one command to the end. Never throws for a refusal: it comes back as `{ ok: false, code, values }`. */
export async function runCommand(command: PropertyCommand): Promise<CommandOutcome> {
	try {
		let roomNumber = "";
		for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
			const replay = await replayOf(command);
			if (replay) return { result: ok(replay) };

			const hotel = await loadHotel(command.propertyId);
			const plan = await planCommand(hotel, command);
			if (plan.kind === "done") return { result: ok(plan.data) };

			const committed = await commitChange(command.propertyId, plan.change);
			if (committed) {
				const delta = applyChange(hotel, plan.change, committed);
				return { result: ok(plan.respond(hotel, committed)), delta };
			}
			roomNumber = hotel.roomById.get(plan.change.job.roomId)?.number ?? "";
		}
		return { result: refused("STALE_VERSION", { roomNumber }, `${roomNumber || "This room"} just changed. Try again.`) };
	} catch (error) {
		if (error instanceof ApiError) return { result: refused(error.code, error.values, error.message) };
		throw error;
	}
}

/** The stored outcome of an earlier command with the same requestId, if there is one. */
async function replayOf(command: PropertyCommand): Promise<unknown | null> {
	const requestId = command.type === "assign" ? command.body.requestId : command.type === "undo" ? command.requestId : null;
	if (!requestId) return null;
	const prior = await db().query.events.findFirst({
		where: and(eq(events.propertyId, command.propertyId), eq(events.requestId, requestId)),
		columns: { revision: true, responseJson: true },
	});
	if (!prior?.responseJson) return null;
	return { ...(JSON.parse(prior.responseJson) as object), revision: prior.revision };
}

async function planCommand(hotel: Hotel, command: PropertyCommand): Promise<Plan> {
	switch (command.type) {
		case "assign":
			return planAssign(hotel, command);
		case "undo":
			return planUndo(hotel, command);
		case "job.start":
		case "job.complete":
		case "job.stop":
			return planJobAction(hotel, command);
		case "job.note":
			return planNote(hotel, command);
		default:
			throw new Error(`Unknown PropertyDO command "${(command as { type?: string }).type}".`);
	}
}

// ───────────── assignment ─────────────

function planAssign(hotel: Hotel, command: Extract<PropertyCommand, { type: "assign" }>): Plan {
	const { body } = command;
	if (!activeStaff(hotel, command.actorId)) fail("STAFF_REQUIRED");
	const room = hotel.roomById.get(body.roomId) ?? fail("NOT_FOUND", undefined, "No such room in this hotel.");
	const workerRow = activeStaff(hotel, body.workerId) ?? fail("NOT_FOUND", undefined, "No such worker in this hotel.");

	const evaluation = evaluateAssignment({
		action: body.action,
		room: { id: room.id, number: room.number, floorId: room.floorId, outOfOrder: room.outOfOrder },
		worker: assignableWorker(hotel, workerRow),
		version: body.version,
		jobs: hotel.jobs,
		floorOfRoom: hotel.floorOfRoom,
		staffNames: hotel.staffNames,
		demoNow: hotel.demoNow,
	});
	if (!evaluation.ok) fail(evaluation.code, evaluation.values, evaluation.message);

	const base = {
		result: evaluation.result,
		roomNumber: room.number,
		fromWorkerId: evaluation.fromWorkerId,
		toWorkerId: evaluation.toWorkerId,
	};
	if (evaluation.result === "noop") {
		const message =
			body.action === "assign" ? `${room.number} is already assigned to ${firstName(workerRow.name)}` : `${room.number} is already unassigned`;
		const data: AssignmentResponseT = { ...base, job: evaluation.job, eventId: null, message, revision: hotel.property.revision };
		return { kind: "done", data };
	}

	const change: Change = {
		eventId: newEventId(),
		type: evaluation.result === "assigned" ? "job.assigned" : evaluation.result === "moved" ? "job.moved" : "job.unassigned",
		actorId: command.actorId,
		job: evaluation.job,
		patch: { assigneeId: evaluation.toWorkerId },
		message: evaluation.message,
		requestId: body.requestId,
	};
	change.response = { ...base, job: jobAfter(change), eventId: change.eventId, message: evaluation.message };
	return {
		kind: "change",
		change,
		respond: (_hotel, committed): AssignmentResponseT => ({
			...base,
			job: { ...change.job },
			eventId: change.eventId,
			message: evaluation.message,
			revision: committed.revision,
		}),
	};
}

async function planUndo(hotel: Hotel, command: Extract<PropertyCommand, { type: "undo" }>): Promise<Plan> {
	if (!activeStaff(hotel, command.actorId)) fail("STAFF_REQUIRED");
	const event: EventRow =
		(await db().query.events.findFirst({ where: and(eq(events.id, command.eventId), eq(events.propertyId, command.propertyId)) })) ??
		fail("NOT_FOUND", undefined, "No such change.");
	const job = hotel.jobById.get(event.jobId);
	const room = job ? hotel.roomById.get(job.roomId) : undefined;
	if (!job || !room) fail("UNDO_NOT_UNDOABLE", { roomNumber: "" }, "Can't undo: this change can't be undone.");

	const previousRow = event.beforeJson?.assigneeId ? activeStaff(hotel, event.beforeJson.assigneeId) : null;
	const evaluation = evaluateUndo({
		event: { type: event.type, before: event.beforeJson ?? null, after: event.afterJson ?? null, undone: event.undoneByEventId !== null },
		job,
		room: { id: room.id, number: room.number, floorId: room.floorId },
		previousWorker: previousRow ? assignableWorker(hotel, previousRow) : null,
		jobs: hotel.jobs,
		floorOfRoom: hotel.floorOfRoom,
		staffNames: hotel.staffNames,
		demoNow: hotel.demoNow,
	});
	if (!evaluation.ok) fail(evaluation.code, evaluation.values, evaluation.message);

	const base = {
		result: evaluation.result,
		roomNumber: room.number,
		fromWorkerId: evaluation.fromWorkerId,
		toWorkerId: evaluation.restoreAssigneeId,
		// An undo is not itself undoable, so there is no event to name.
		eventId: null,
		message: evaluation.message,
	};
	const change: Change = {
		eventId: newEventId(),
		type: "assignment.undone",
		actorId: command.actorId,
		job,
		patch: { assigneeId: evaluation.restoreAssigneeId },
		message: evaluation.message,
		requestId: command.requestId,
		undoneEventId: event.id,
	};
	change.response = { ...base, job: jobAfter(change) };
	return {
		kind: "change",
		change,
		respond: (_hotel, committed): AssignmentResponseT => ({ ...base, job: { ...job }, revision: committed.revision }),
	};
}

// ───────────── start / complete / stop / notes ─────────────

function workPhrase(job: Job, roomNumber: string): string {
	if (job.kind === "clean") return `cleaning ${roomNumber}`;
	if (job.kind === "strip") return `stripping ${roomNumber}`;
	return job.title ? `"${job.title}" in ${roomNumber}` : `the work order in ${roomNumber}`;
}

function planJobAction(hotel: Hotel, command: Extract<PropertyCommand, { type: "job.start" | "job.complete" | "job.stop" }>): Plan {
	const actor = activeStaff(hotel, command.actorId) ?? fail("STAFF_REQUIRED");
	const job = hotel.jobById.get(command.jobId) ?? fail("NOT_FOUND", undefined, "No such job.");
	const room = hotel.roomById.get(job.roomId) ?? fail("NOT_FOUND", undefined, "No such room.");
	if (job.assigneeId !== actor.id) fail("NOT_YOUR_JOB", { roomNumber: room.number }, `The work in ${room.number} is not assigned to you.`);

	const who = firstName(actor.name);
	const phrase = workPhrase(job, room.number);
	const wrongState = () => fail("JOB_WRONG_STATE", { state: job.state, roomNumber: room.number }, `The work in ${room.number} is ${job.state.replace("_", " ")}.`);
	let change: Change;
	if (command.type === "job.start") {
		if (job.state !== "not_started") wrongState();
		const other = [...hotel.jobById.values()].find((j) => j.assigneeId === actor.id && j.state === "in_progress");
		if (other) {
			const otherRoom = hotel.roomById.get(other.roomId)?.number ?? "";
			fail("ALREADY_WORKING", { roomNumber: otherRoom }, `Finish or stop your work in ${otherRoom} first.`);
		}
		change = { eventId: newEventId(), type: "job.started", actorId: actor.id, job, patch: { state: "in_progress", startedAt: Date.now(), completedAt: null }, message: `${who} started ${phrase}` };
	} else if (command.type === "job.complete") {
		if (job.state !== "in_progress") wrongState();
		change = {
			eventId: newEventId(),
			type: "job.completed",
			actorId: actor.id,
			job,
			patch: { state: "completed", completedAt: Date.now() },
			message: `${who} finished ${phrase}`,
			completesClean: job.kind === "clean",
		};
	} else {
		if (job.state !== "in_progress") wrongState();
		change = { eventId: newEventId(), type: "job.stopped", actorId: actor.id, job, patch: { state: "not_started", startedAt: null }, message: `${who} stopped ${phrase}` };
	}
	return {
		kind: "change",
		change,
		respond: (after, committed): JobActionResponseT => ({
			job: { ...job },
			room: roomWithFloor(after, room),
			revision: committed.revision,
			remaining: after.jobs.filter((j) => j.assigneeId === actor.id && j.state !== "completed").length,
		}),
	};
}

function planNote(hotel: Hotel, command: Extract<PropertyCommand, { type: "job.note" }>): Plan {
	const actor = activeStaff(hotel, command.actorId) ?? fail("STAFF_REQUIRED");
	const job = hotel.jobById.get(command.jobId) ?? fail("NOT_FOUND", undefined, "No such job.");
	const room = hotel.roomById.get(job.roomId) ?? fail("NOT_FOUND", undefined, "No such room.");
	const note = { id: randomId("note"), authorId: actor.id, body: command.body, createdAt: Date.now() };
	const change: Change = {
		eventId: newEventId(),
		type: "job.note_added",
		actorId: actor.id,
		job,
		patch: {},
		message: `${firstName(actor.name)} added a note on ${room.number}`,
		note,
	};
	return {
		kind: "change",
		change,
		respond: (_after, committed) => ({
			note: { ...note, jobId: job.id, authorName: actor.name } satisfies Note,
			job: { ...job },
			revision: committed.revision,
		}),
	};
}
