/**
 * OWNER: api-work.
 * Floors, plans, board with workloads, activity, my jobs, job detail, start / complete / stop /
 * notes, assignments, undo, and the hotel's live socket.
 *
 * Reads go straight to the database. Every write is a command sent to the hotel's PropertyDO
 * (`sendPropertyCommand`), which runs them one at a time; see do/property-do.ts and
 * routes/work/commands.ts. Shift, time-left and "today" rules use the hotel's demo clock
 * (properties.demo_now); timers use real time (jobs.started_at).
 */
import {
	ActivityQuery,
	endpoints,
	type ActivityEvent,
	type EndpointResponse,
	type AssignmentResponseT,
	type FloorPlan,
	type JobActionResponseT,
	type MyJob,
} from "@lance/shared";
import { and, asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { events, floorPlans, floors, jobs, planSpaces, rooms, staff } from "../db/schema";
import { requireProperty, staffOf, type AppContext, type AppEnv } from "../lib/auth";
import { db } from "../lib/db";
import { fail } from "../lib/errors";
import { propertyStub, sendPropertyCommand } from "../lib/live";
import { toFloor, toStaffPublic } from "../lib/mappers";
import { route } from "../lib/route";
import { boardResponse, byRoomNumber, hotelFloors, loadHotel, roomWithFloor, toActivityEvent } from "./work/hotel";

export const workRoutes = new Hono<AppEnv>();

// ───────────── map ─────────────

route(workRoutes, endpoints.floors, async ({ c, params }) => {
	requireProperty(c, params.id);
	return { floors: hotelFloors(await loadHotel(params.id)) };
});

route(workRoutes, endpoints.floorPlan, async ({ c, params }) => {
	const floor = (await db().query.floors.findFirst({ where: eq(floors.id, params.id) })) ?? fail("NOT_FOUND", undefined, "No such floor.");
	requireProperty(c, floor.propertyId);
	const d = db();
	const [planRows, roomRows] = await d.batch([
		d.select().from(floorPlans).where(eq(floorPlans.floorId, floor.id)),
		d.select({ id: rooms.id }).from(rooms).where(eq(rooms.floorId, floor.id)),
	]);
	const plan = planRows[0] ?? fail("NOT_FOUND", undefined, "This floor has no plan.");
	const spaces = await d.select().from(planSpaces).where(eq(planSpaces.planId, plan.id)).orderBy(asc(planSpaces.label), asc(planSpaces.id));
	const response: FloorPlan = {
		id: plan.id,
		floorId: plan.floorId,
		width: plan.width,
		height: plan.height,
		decor: plan.decorJson,
		spaces: spaces.map((space) => ({
			id: space.id,
			roomId: space.roomId,
			kind: space.kind,
			label: space.label,
			polygon: space.polygonJson,
			labelX: space.labelX,
			labelY: space.labelY,
		})),
	};
	return { floor: toFloor(floor, roomRows.length), plan: response };
});

route(workRoutes, endpoints.board, async ({ c, params }) => {
	requireProperty(c, params.id);
	return boardResponse(await loadHotel(params.id));
});

/** Events of a hotel (optionally of one job) as the Activity feed shows them, newest first. */
async function activityOf(propertyId: string, options: { jobId?: string; limit: number }): Promise<ActivityEvent[]> {
	const rows = await db()
		.select({ event: events, jobKind: jobs.kind, roomId: rooms.id, roomNumber: rooms.number, actorName: staff.name })
		.from(events)
		.innerJoin(jobs, eq(jobs.id, events.jobId))
		.innerJoin(rooms, eq(rooms.id, jobs.roomId))
		.leftJoin(staff, eq(staff.id, events.actorId))
		.where(options.jobId ? and(eq(events.propertyId, propertyId), eq(events.jobId, options.jobId)) : eq(events.propertyId, propertyId))
		.orderBy(desc(events.revision), desc(events.createdAt))
		.limit(options.limit);
	return rows.map((row) => toActivityEvent(row.event, row));
}

route(workRoutes, endpoints.activity, async ({ c, params }) => {
	requireProperty(c, params.id);
	const { limit } = ActivityQuery.parse(c.req.query());
	return { events: await activityOf(params.id, { limit }) };
});

// ───────────── work ─────────────

route(workRoutes, endpoints.myJobs, async ({ c }) => {
	const session = staffOf(c);
	const hotel = await loadHotel(session.propertyId);
	const mine: MyJob[] = hotel.jobs
		.filter((job) => job.assigneeId === session.staff.id)
		.flatMap((job) => {
			const room = hotel.roomById.get(job.roomId);
			return room ? [{ job, room: roomWithFloor(hotel, room) }] : [];
		});
	// In progress first, then dirty rooms, then by room number; completed last.
	const rank = (item: MyJob) => (item.job.state === "completed" ? 3 : item.job.state === "in_progress" ? 0 : item.room.condition === "dirty" ? 1 : 2);
	mine.sort((a, b) => rank(a) - rank(b) || byRoomNumber(a.room.number, b.room.number) || a.job.createdAt - b.job.createdAt || a.job.id.localeCompare(b.job.id));
	return { demoNow: hotel.demoNow, serviceDate: hotel.serviceDate, revision: hotel.property.revision, jobs: mine };
});

/** The hotel a job belongs to, after checking the caller may act on it. 404 for an unknown job. */
async function jobProperty(c: AppContext, jobId: string): Promise<string> {
	const row = await db().query.jobs.findFirst({ where: eq(jobs.id, jobId), columns: { propertyId: true } });
	if (!row) fail("NOT_FOUND", undefined, "No such job.");
	requireProperty(c, row.propertyId);
	return row.propertyId;
}

route(workRoutes, endpoints.job, async ({ c, params }) => {
	const propertyId = await jobProperty(c, params.id);
	const [hotel, activity] = await Promise.all([loadHotel(propertyId), activityOf(propertyId, { jobId: params.id, limit: 100 })]);
	const job = hotel.jobById.get(params.id) ?? fail("NOT_FOUND", undefined, "No such job.");
	const room = hotel.roomById.get(job.roomId) ?? fail("NOT_FOUND", undefined, "No such room.");
	const assignee = job.assigneeId ? hotel.staffById.get(job.assigneeId) : undefined;
	return {
		job,
		room: roomWithFloor(hotel, room),
		assignee: assignee ? toStaffPublic(assignee, hotel.shifts.get(assignee.id), hotel.demoNow) : null,
		activity,
	};
});

for (const [endpoint, type] of [
	[endpoints.startJob, "job.start"],
	[endpoints.completeJob, "job.complete"],
	[endpoints.stopJob, "job.stop"],
] as const) {
	route(workRoutes, endpoint, async ({ c, params }) => {
		const propertyId = await jobProperty(c, params.id);
		return sendPropertyCommand<JobActionResponseT>({ type, propertyId, actorId: staffOf(c).staff.id, jobId: params.id });
	});
}

route(workRoutes, endpoints.addNote, async ({ c, params, body }) => {
	const propertyId = await jobProperty(c, params.id);
	return sendPropertyCommand<EndpointResponse<"addNote">>({
		type: "job.note",
		propertyId,
		actorId: staffOf(c).staff.id,
		jobId: params.id,
		body: body.body,
	});
});

// ───────────── assignment ─────────────

route(workRoutes, endpoints.assign, async ({ c, params, body }) => {
	requireProperty(c, params.id);
	return sendPropertyCommand<AssignmentResponseT>({ type: "assign", propertyId: params.id, actorId: staffOf(c).staff.id, body });
});

route(workRoutes, endpoints.undo, async ({ c, params, body }) => {
	const event = await db().query.events.findFirst({ where: eq(events.id, params.id), columns: { propertyId: true } });
	if (!event) fail("NOT_FOUND", undefined, "No such change.");
	requireProperty(c, event.propertyId);
	return sendPropertyCommand<AssignmentResponseT>({
		type: "undo",
		propertyId: event.propertyId,
		actorId: staffOf(c).staff.id,
		eventId: params.id,
		requestId: body.requestId,
	});
});

/** GET /api/live/property/:id → the hotel's PropertyDO (WebSocket). The socket's first message authenticates. */
workRoutes.get("/live/property/:id", (c) => propertyStub(c.req.param("id")).fetch(c.req.raw));
