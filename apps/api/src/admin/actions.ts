/**
 * The changes the console makes itself: per-person, per-phone and per-session actions, and
 * "clear users". The four big resets are the seed's (seed/index.ts). Like the seed, each action
 * first writes the database and then tells the phones it affects; a phone that cannot be told does not
 * undo the action, because it finds out with its next request anyway.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { accessRequests, installationProperties, installations, jobs, properties, sessions, shifts, staff, staffCodes } from "../db/schema";
import type { EndSessionsFilter } from "../do/property-protocol";
import { hashSecret } from "../lib/crypto";
import { db } from "../lib/db";
import { fail } from "../lib/errors";
import { broadcastToProperty, cancelAccessRequest, endPropertySessions } from "../lib/live";
import { seed } from "../seed/index";

export interface ActionResult {
	/** One sentence saying what happened. */
	message: string;
	/** Rows changed, by a readable name. */
	counts: Record<string, number>;
	/** Resets only: rows the database had to write. A reset writes only what differed from the starting state. */
	rowsWritten?: number;
	durationMs: number;
}

/** Sessions have no id except their token hash; the console refers to them by its first characters. */
export const SESSION_REF_LENGTH = 12;

const changes = (result: unknown): number => (result as D1Result).meta.changes ?? 0;

async function tell(what: Promise<unknown>): Promise<void> {
	await what.catch((error) => console.error("Admin console could not tell the phones", error));
}
/** End live sockets in one hotel, or in every hotel (an admin's phone may listen to any of them). */
async function endSockets(filter: EndSessionsFilter, propertyId?: string): Promise<void> {
	const ids = propertyId ? [propertyId] : (await db().select({ id: properties.id }).from(properties)).map((p) => p.id);
	await Promise.all(ids.map((id) => tell(endPropertySessions(id, filter, "Ended from the demo admin console."))));
}
const refreshBoards = (propertyIds: Iterable<string>) =>
	Promise.all([...new Set(propertyIds)].map((id) => tell(broadcastToProperty(id, { type: "board.invalidate", reason: "staff" }))));

/**
 * Remove people added during the demo (all of them, or one), with their sessions, codes and
 * shifts. Their unfinished and finished jobs stay, unassigned; a job they were doing goes back
 * to not started.
 */
export async function clearAddedStaff(staffId?: string): Promise<ActionResult> {
	const started = Date.now();
	const added = and(eq(staff.seeded, false), staffId === undefined ? undefined : eq(staff.id, staffId));
	const people = await db().select({ id: staff.id, name: staff.name, propertyId: staff.propertyId }).from(staff).where(added);
	if (staffId !== undefined && people.length === 0) {
		fail("NOT_FOUND", undefined, "No such person, or one of the seeded staff. Only people added during the demo can be removed.");
	}
	if (people.length === 0) return { message: "Nobody has been added, so there is nobody to remove.", counts: {}, durationMs: Date.now() - started };

	const ids = db().select({ id: staff.id }).from(staff).where(added);
	const hotels = db().select({ id: staff.propertyId }).from(staff).where(added);
	const [jobRows, sessionRows, codeRows, shiftRows, , staffRows] = await db().batch([
		db()
			.update(jobs)
			.set({
				assigneeId: null,
				startedAt: sql`CASE WHEN ${jobs.state} = 'in_progress' THEN NULL ELSE ${jobs.startedAt} END`,
				state: sql`CASE WHEN ${jobs.state} = 'in_progress' THEN 'not_started' ELSE ${jobs.state} END`,
				version: sql`${jobs.version} + 1`,
			})
			.where(inArray(jobs.assigneeId, ids)),
		db().delete(sessions).where(inArray(sessions.staffId, ids)),
		db().delete(staffCodes).where(inArray(staffCodes.staffId, ids)),
		db().delete(shifts).where(inArray(shifts.staffId, ids)),
		db().update(properties).set({ revision: sql`${properties.revision} + 1` }).where(inArray(properties.id, hotels)),
		db().delete(staff).where(added),
	]);

	const byHotel = Map.groupBy(people, (p) => p.propertyId);
	await Promise.all([...byHotel].map(([propertyId, list]) => endSockets({ staffIds: list.map((p) => p.id) }, propertyId)));
	await refreshBoards(byHotel.keys());
	return {
		message: `Removed ${people.map((p) => p.name).join(", ")}.`,
		counts: {
			staff: changes(staffRows),
			sessions: changes(sessionRows),
			codes: changes(codeRows),
			shifts: changes(shiftRows),
			"jobs unassigned": changes(jobRows),
		},
		durationMs: Date.now() - started,
	};
}

async function person(staffId: string) {
	return (await db().query.staff.findFirst({ where: eq(staff.id, staffId) })) ?? fail("NOT_FOUND", undefined, "No such person.");
}

export async function unlockStaff(staffId: string): Promise<ActionResult> {
	const started = Date.now();
	const row = await person(staffId);
	const result = await db().update(staff).set({ lockedAt: null, failedPinCount: 0 }).where(eq(staff.id, staffId)).run();
	await refreshBoards([row.propertyId]);
	return {
		message: row.lockedAt === null ? `${row.name} was not locked. Wrong PIN count is back to 0.` : `${row.name} is unlocked and can use the same PIN again.`,
		counts: { staff: changes(result) },
		durationMs: Date.now() - started,
	};
}

/** Put one seeded person's PIN back to its seeded value and unlock them. They stay signed on. */
export async function resetPin(staffId: string): Promise<ActionResult> {
	const started = Date.now();
	const row = await person(staffId);
	const seeded = seed
		.demoSignIns()
		.hotels.flatMap((h) => h.staff)
		.find((s) => s.staffId === staffId);
	if (!seeded) fail("NOT_FOUND", undefined, `${row.name} was added during the demo, so there is no seeded PIN to go back to.`);
	const pinHash = seeded.pin === null ? null : await hashSecret(seeded.pin);
	const result = await db().update(staff).set({ pinHash, lockedAt: null, failedPinCount: 0 }).where(eq(staff.id, staffId)).run();
	await refreshBoards([row.propertyId]);
	return {
		message: seeded.pin === null ? `${row.name} has no PIN again, as in the starting state.` : `${row.name}'s PIN is ${seeded.pin} again.`,
		counts: { staff: changes(result) },
		durationMs: Date.now() - started,
	};
}

/**
 * Unbind a phone from one hotel, or from everything. Its sessions there end at once. Revoking the
 * whole phone also cancels its open access request.
 */
export async function revokePhone(installationId: string, propertyId?: string): Promise<ActionResult> {
	const started = Date.now();
	const phone = await db().query.installations.findFirst({ where: eq(installations.id, installationId) });
	if (!phone) fail("NOT_FOUND", undefined, "No such phone.");
	const open =
		propertyId === undefined
			? await db()
					.select({ id: accessRequests.id })
					.from(accessRequests)
					.where(and(eq(accessRequests.installationId, installationId), inArray(accessRequests.status, ["pending", "reviewing"])))
			: [];
	const [bindingRows, sessionRows] = await db().batch([
		db()
			.update(installationProperties)
			.set({ revokedAt: Date.now() })
			.where(
				and(
					eq(installationProperties.installationId, installationId),
					isNull(installationProperties.revokedAt),
					propertyId === undefined ? undefined : eq(installationProperties.propertyId, propertyId),
				),
			),
		db()
			.delete(sessions)
			.where(and(eq(sessions.installationId, installationId), propertyId === undefined ? undefined : eq(sessions.propertyId, propertyId))),
	]);
	await endSockets({ installationIds: [installationId] }, propertyId);
	for (const request of open) await closeRequest(request.id);
	return {
		message: `The phone "${phone.label ?? installationId}" is unbound from ${propertyId === undefined ? "every hotel" : "that hotel"}.`,
		counts: { "bindings revoked": changes(bindingRows), sessions: changes(sessionRows), "requests cancelled": open.length },
		durationMs: Date.now() - started,
	};
}

/** Tell the requester through the request's Durable Object, and make sure the row is closed. */
async function closeRequest(requestId: string): Promise<void> {
	await tell(cancelAccessRequest(requestId, "Cancelled from the demo admin console."));
	await db()
		.update(accessRequests)
		.set({ status: "cancelled", codeHash: null, codeExpiresAt: null, closedAt: Date.now() })
		.where(and(eq(accessRequests.id, requestId), inArray(accessRequests.status, ["pending", "reviewing"])));
}

export async function cancelRequest(requestId: string): Promise<ActionResult> {
	const started = Date.now();
	const row = await db().query.accessRequests.findFirst({ where: eq(accessRequests.id, requestId) });
	if (!row) fail("NOT_FOUND", undefined, "No such request.");
	if (row.status !== "pending" && row.status !== "reviewing") fail("REQUEST_CLOSED", undefined, `This request is already ${row.status}.`);
	await closeRequest(requestId);
	return { message: `The request${row.name ? ` from ${row.name}` : ""} is cancelled.`, counts: { requests: 1 }, durationMs: Date.now() - started };
}

export async function endSession(ref: string): Promise<ActionResult> {
	const started = Date.now();
	if (!/^[0-9a-f]{12}$/.test(ref)) fail("NOT_FOUND", undefined, "No such session.");
	const rows = await db()
		.select({ tokenHash: sessions.tokenHash, staffId: sessions.staffId, propertyId: sessions.propertyId })
		.from(sessions)
		.where(eq(sql`substr(${sessions.tokenHash}, 1, ${SESSION_REF_LENGTH})`, ref));
	const row = rows[0];
	if (!row) fail("NOT_FOUND", undefined, "That session has already ended.");
	await db().delete(sessions).where(eq(sessions.tokenHash, row.tokenHash));
	await endSockets({ tokenHashes: [row.tokenHash] }, row.staffId ? (row.propertyId ?? undefined) : undefined);
	return { message: "The session has ended. That phone has to sign on again.", counts: { sessions: 1 }, durationMs: Date.now() - started };
}
