/**
 * Debug views: one table per entity, ready to render (names instead of ids, hashes never shown
 * in full), plus the floor drawings. Every row says which hotels it belongs to, so the page can
 * filter by hotel; `hotels: null` means it is not tied to one (an unbound phone, for example).
 */
import {
	CLEAN_CATEGORY_LABELS,
	CLEAN_TYPE_LABELS,
	JOB_STATE_LABELS,
	PERSON_COLORS,
	STAFF_ROLE_LABELS,
	STATUS_CODE_LABELS,
	STATUS_COLORS,
	formatShift,
	initialsOf,
	statusCodeOf,
	type AvatarColor,
	type JobKind,
} from "@lance/shared";
import { asc, count, desc } from "drizzle-orm";
import {
	accessRequests,
	adminProperties,
	admins,
	events,
	floorPlans,
	floors,
	installationProperties,
	installations,
	jobs,
	notes,
	planSpaces,
	properties,
	rooms,
	sessions,
	shifts,
	staff,
	staffCodes,
	type RoomRow,
} from "../db/schema";
import { db } from "../lib/db";
import { SESSION_REF_LENGTH } from "./actions";

/** Newest rows shown per table; the total is always given. */
const ROW_LIMIT = 500;

export interface RowAction {
	/** On the button in the row. */
	label: string;
	/** Heading and button of the confirmation, e.g. "Unlock Maya Chen". */
	title: string;
	/** POST path on this host. */
	path: string;
	body?: Record<string, string>;
	/** What the confirmation says. */
	confirm: string;
	danger?: boolean;
}
type Cell =
	| string
	| number
	| boolean
	| null
	| { person: string; initials: string; color: { bg: string; fg: string } }
	| { code: string; label: string; color: { bg: string; fg: string; border: string } }
	| { json: unknown };
interface Row {
	hotels: string[] | null;
	cells: Record<string, Cell>;
	actions?: RowAction[];
}
/** kind "time": UTC ms, shown in the viewer's own time; "id": monospace. */
interface Column {
	key: string;
	label: string;
	kind?: "time" | "id" | "number";
}
export interface TableView {
	columns: Column[];
	rows: Row[];
	total: number;
}

const col = (key: string, label: string, kind?: Column["kind"]): Column => ({ key, label, ...(kind ? { kind } : {}) });
const KIND_LABELS: Record<JobKind, string> = { clean: "Clean", work_order: "Work order", strip: "Strip" };

/** Names for the ids other tables refer to. */
async function lookups() {
	const [propertyRows, staffRows, adminRows] = await db().batch([
		db().select({ id: properties.id, name: properties.name }).from(properties),
		db().select({ id: staff.id, name: staff.name, avatarColor: staff.avatarColor, propertyId: staff.propertyId }).from(staff),
		db().select({ id: admins.id, name: admins.name }).from(admins),
	]);
	const hotels = new Map(propertyRows.map((p) => [p.id, p.name]));
	const people = new Map(staffRows.map((s) => [s.id, s]));
	const adminNames = new Map(adminRows.map((a) => [a.id, a.name]));
	return {
		people,
		hotel: (id: string | null): Cell => (id === null ? null : (hotels.get(id) ?? id)),
		/** A staff member, an admin, or the bare id of somebody who was removed. */
		person: (id: string | null): Cell => {
			if (id === null) return null;
			const found = people.get(id);
			if (found) return personCell(found.name, found.avatarColor);
			const admin = adminNames.get(id);
			return admin ? `${admin} (admin)` : `${id} (removed)`;
		},
	};
}
const personCell = (name: string, color: AvatarColor): Cell => ({ person: name, initials: initialsOf(name), color: PERSON_COLORS[color] });
const statusCell = (room: Pick<RoomRow, "occupancy" | "condition" | "outOfOrder">): Cell => {
	const code = statusCodeOf(room);
	return { code, label: STATUS_CODE_LABELS[code], color: STATUS_COLORS[code] };
};

async function roomNumbers(): Promise<Map<string, string>> {
	return new Map((await db().select({ id: rooms.id, number: rooms.number }).from(rooms)).map((r) => [r.id, r.number]));
}
const whole = (columns: Column[], rows: Row[]): TableView => ({ columns, rows, total: rows.length });

const VIEWS = {
	async properties() {
		const rows = await db().select().from(properties).orderBy(asc(properties.sortOrder), asc(properties.id));
		return whole(
			[
				col("name", "Name"),
				col("id", "Id", "id"),
				col("timezone", "Time zone"),
				col("revision", "Revision", "number"),
				col("maxRooms", "Max rooms", "number"),
				col("maxCheckouts", "Max checkouts", "number"),
				col("maxFloors", "Max floors", "number"),
			],
			rows.map((p) => ({ hotels: [p.id], cells: { ...pick(p, "name", "id", "timezone", "revision", "maxRooms", "maxCheckouts", "maxFloors") } })),
		);
	},

	async admins() {
		const [rows, links, look] = await Promise.all([db().select().from(admins), db().select().from(adminProperties), lookups()]);
		return whole(
			[col("name", "Name"), col("username", "Username"), col("password", "Password"), col("hotels", "Manages"), col("id", "Id", "id")],
			rows.map((a) => {
				const managed = links.filter((l) => l.adminId === a.id).map((l) => l.propertyId);
				return {
					hotels: managed,
					cells: { ...pick(a, "name", "username", "id"), password: "Set (hashed)", hotels: managed.map((id) => look.hotel(id)).join(", ") },
				};
			}),
		);
	},

	async staff() {
		const [rows, look] = await Promise.all([
			db().select().from(staff).orderBy(asc(staff.propertyId), asc(staff.sortOrder), asc(staff.createdAt)),
			lookups(),
		]);
		return whole(
			[
				col("person", "Name"),
				col("hotel", "Hotel"),
				col("role", "Role"),
				col("status", "Account"),
				col("pin", "PIN"),
				col("failed", "Wrong PINs", "number"),
				col("lockedAt", "Locked at", "time"),
				col("limits", "Own limits"),
				col("origin", "Added by"),
				col("id", "Id", "id"),
			],
			rows.map((s) => {
				const actions: RowAction[] = [];
				if (s.lockedAt !== null || s.failedPinCount > 0) {
					actions.push({ label: "Unlock", title: `Unlock ${s.name}`, path: `/api/staff/${encodeURIComponent(s.id)}/unlock`, confirm: "The wrong PIN count goes back to 0. The PIN stays the same." });
				}
				if (s.seeded) {
					actions.push({
						label: "Reset PIN",
						title: `Reset PIN of ${s.name}`,
						path: `/api/staff/${encodeURIComponent(s.id)}/reset-pin`,
						confirm: "The PIN goes back to its starting value and the account is unlocked. The person stays signed on.",
					});
				} else {
					actions.push({
						label: "Remove",
						title: `Remove ${s.name}`,
						path: `/api/staff/${encodeURIComponent(s.id)}/remove`,
						confirm: "Their sessions, codes and shifts go too, and their jobs become unassigned.",
						danger: true,
					});
				}
				const own = [
					s.maxRooms !== null && `${s.maxRooms} rooms`,
					s.maxCheckouts !== null && `${s.maxCheckouts} checkouts`,
					s.maxFloors !== null && `${s.maxFloors} floors`,
				].filter(Boolean);
				return {
					hotels: [s.propertyId],
					cells: {
						person: personCell(s.name, s.avatarColor),
						hotel: look.hotel(s.propertyId),
						role: STAFF_ROLE_LABELS[s.role],
						status: s.status === "active" ? "Active" : "Disabled",
						pin: s.pinHash === null ? "Not set" : "Set (hashed)",
						failed: s.failedPinCount,
						lockedAt: s.lockedAt,
						limits: own.join(", ") || null,
						origin: s.seeded ? "Seed" : "Demo",
						id: s.id,
					},
					actions,
				};
			}),
		);
	},

	async installations() {
		const [rows, [total], bindings, open, look] = await Promise.all([
			db().select().from(installations).orderBy(desc(installations.lastSeenAt)).limit(ROW_LIMIT),
			db().select({ n: count() }).from(installations),
			db().select().from(installationProperties),
			db().select({ installationId: sessions.installationId, staffId: sessions.staffId, adminId: sessions.adminId, expiresAt: sessions.expiresAt }).from(sessions),
			lookups(),
		]);
		const now = Date.now();
		const bindingsOf = Map.groupBy(bindings, (b) => b.installationId);
		const sessionsOf = Map.groupBy(open.filter((s) => s.expiresAt > now), (s) => s.installationId);
		return {
			columns: [
				col("label", "Phone"),
				col("hotels", "Bound to"),
				col("signedOn", "Signed on"),
				col("createdAt", "First seen", "time"),
				col("lastSeenAt", "Last seen", "time"),
				col("id", "Id", "id"),
			],
			rows: rows.map((i) => {
				const bound = (bindingsOf.get(i.id) ?? []).filter((b) => b.revokedAt === null).map((b) => b.propertyId);
				const signedOn = (sessionsOf.get(i.id) ?? []).map((s) => nameOf(look.person(s.staffId ?? s.adminId)));
				return {
					hotels: bound.length > 0 ? bound : null,
					cells: {
						label: i.label ?? "Unnamed phone",
						hotels: bound.map((id) => look.hotel(id)).join(", ") || null,
						signedOn: signedOn.join(", ") || null,
						...pick(i, "createdAt", "lastSeenAt", "id"),
					},
					actions:
						bound.length > 0 || signedOn.length > 0
							? [
									{
										label: "Revoke",
										title: "Revoke this phone",
										path: `/api/installations/${encodeURIComponent(i.id)}/revoke`,
										confirm: "It is unbound from every hotel, signed off, and its open access request is cancelled.",
										danger: true,
									},
								]
							: [],
				};
			}),
			total: total?.n ?? 0,
		};
	},

	async bindings() {
		const [rows, phones, look] = await Promise.all([
			db().select().from(installationProperties).orderBy(desc(installationProperties.boundAt)).limit(ROW_LIMIT),
			db().select({ id: installations.id, label: installations.label }).from(installations),
			lookups(),
		]);
		const [total] = await db().select({ n: count() }).from(installationProperties);
		const labels = new Map(phones.map((p) => [p.id, p.label]));
		return {
			columns: [
				col("phone", "Phone"),
				col("hotel", "Hotel"),
				col("boundBy", "Bound by"),
				col("byCode", "Set up with the code of"),
				col("boundAt", "Bound at", "time"),
				col("revokedAt", "Revoked at", "time"),
				col("acknowledgedAt", "Ok'd at", "time"),
				col("installationId", "Phone id", "id"),
			],
			rows: rows.map((b) => ({
				hotels: [b.propertyId],
				cells: {
					phone: labels.get(b.installationId) ?? "Unnamed phone",
					hotel: look.hotel(b.propertyId),
					boundBy: look.person(b.boundByAdminId),
					// a staff code bound it with no approval: this is what the app's admin panel shows as a notification
					byCode: b.boundByCodeStaffId ? look.person(b.boundByCodeStaffId) : null,
					...pick(b, "boundAt", "revokedAt", "acknowledgedAt", "installationId"),
				},
				actions:
					b.revokedAt === null
						? [
								{
									label: "Unbind",
									title: "Unbind this phone",
									path: `/api/installations/${encodeURIComponent(b.installationId)}/revoke`,
									body: { propertyId: b.propertyId },
									confirm: `It is unbound from ${nameOf(look.hotel(b.propertyId))} and signed off there.`,
									danger: true,
								},
							]
						: [],
			})),
			total: total?.n ?? 0,
		};
	},

	async sessions() {
		const [rows, look] = await Promise.all([db().select().from(sessions).orderBy(desc(sessions.createdAt)).limit(ROW_LIMIT), lookups()]);
		const [total] = await db().select({ n: count() }).from(sessions);
		const now = Date.now();
		return {
			columns: [
				col("who", "Who"),
				col("kind", "Kind"),
				col("hotel", "Hotel"),
				col("state", "State"),
				col("createdAt", "Signed on", "time"),
				col("expiresAt", "Expires", "time"),
				col("installationId", "Phone id", "id"),
				col("token", "Token hash", "id"),
			],
			rows: rows.map((s) => {
				const who = look.person(s.staffId ?? s.adminId);
				return {
					hotels: s.propertyId === null ? null : [s.propertyId],
					cells: {
						who,
						kind: s.staffId ? "Staff" : "Admin",
						hotel: look.hotel(s.propertyId),
						state: s.expiresAt > now ? "Active" : "Expired",
						...pick(s, "createdAt", "expiresAt", "installationId"),
						token: short(s.tokenHash),
					},
					actions: [
						{
							label: "End",
							title: "End this session",
							path: `/api/sessions/${s.tokenHash.slice(0, SESSION_REF_LENGTH)}/end`,
							confirm: `${nameOf(who)} has to sign on again on that phone.`,
							danger: true,
						},
					],
				};
			}),
			total: total?.n ?? 0,
		};
	},

	async requests() {
		const [rows, [total], look] = await Promise.all([
			db().select().from(accessRequests).orderBy(desc(accessRequests.createdAt)).limit(ROW_LIMIT),
			db().select({ n: count() }).from(accessRequests),
			lookups(),
		]);
		return {
			columns: [
				col("wants", "Wants"),
				col("name", "Name"),
				col("role", "Role"),
				col("status", "Status"),
				col("hotel", "Reviewed for"),
				col("reviewedBy", "Reviewed by"),
				col("phoneDecision", "Phone"),
				col("userDecision", "Person"),
				col("codeExpiresAt", "Code expires", "time"),
				col("createdAt", "Created", "time"),
				col("closedAt", "Closed", "time"),
				col("installationId", "Phone id", "id"),
				col("id", "Id", "id"),
			],
			rows: rows.map((r) => ({
				hotels: r.reviewedPropertyId === null ? null : [r.reviewedPropertyId],
				cells: {
					wants: [r.wantsPhone && "Phone", r.wantsUser && "Person"].filter(Boolean).join(" + "),
					name: r.name,
					role: r.role ? STAFF_ROLE_LABELS[r.role] : null,
					status: capital(r.status),
					hotel: look.hotel(r.reviewedPropertyId),
					reviewedBy: look.person(r.reviewedBy),
					phoneDecision: r.phoneDecision && capital(r.phoneDecision),
					userDecision: r.userDecision && capital(r.userDecision),
					...pick(r, "codeExpiresAt", "createdAt", "closedAt", "installationId", "id"),
				},
				actions:
					r.status === "pending" || r.status === "reviewing"
						? [
								{
									label: "Cancel",
									title: "Cancel this request",
									path: `/api/requests/${encodeURIComponent(r.id)}/cancel`,
									confirm: `The phone that asked${r.name ? ` for ${r.name}` : ""} is told at once.`,
									danger: true,
								},
							]
						: [],
			})),
			total: total?.n ?? 0,
		};
	},

	async codes() {
		const [rows, [total], look] = await Promise.all([
			db().select().from(staffCodes).orderBy(desc(staffCodes.createdAt)).limit(ROW_LIMIT),
			db().select({ n: count() }).from(staffCodes),
			lookups(),
		]);
		const now = Date.now();
		return {
			columns: [
				col("person", "For"),
				col("purpose", "Purpose"),
				col("state", "State"),
				col("createdAt", "Created", "time"),
				col("expiresAt", "Expires", "time"),
				col("usedAt", "Used", "time"),
				col("revokedAt", "Revoked", "time"),
				col("boundPhone", "Set up a phone"),
				col("code", "Code hash", "id"),
				col("id", "Id", "id"),
			],
			rows: rows.map((r) => {
				const hotel = look.people.get(r.staffId)?.propertyId;
				return {
					hotels: hotel ? [hotel] : null,
					cells: {
						person: look.person(r.staffId),
						purpose: r.purpose === "first_login" ? "First login" : "PIN reset",
						state: r.revokedAt !== null ? (r.usedAt !== null ? "Revoked (was used)" : "Revoked") : r.usedAt !== null ? "Used" : r.expiresAt <= now ? "Expired" : "Usable",
						...pick(r, "createdAt", "expiresAt", "usedAt", "revokedAt", "id"),
						boundPhone: r.boundInstallationId !== null ? "Yes" : "",
						code: short(r.codeHash),
					},
				};
			}),
			total: total?.n ?? 0,
		};
	},

	async rooms() {
		const [rows, floorRows, look] = await Promise.all([
			db().select().from(rooms).orderBy(asc(rooms.propertyId), asc(rooms.number)),
			db().select().from(floors),
			lookups(),
		]);
		const floorNames = new Map(floorRows.map((f) => [f.id, f.name]));
		return whole(
			[
				col("number", "Room"),
				col("status", "Status"),
				col("floor", "Floor"),
				col("roomType", "Type"),
				col("checkoutDate", "Checkout"),
				col("outOfOrder", "Out of order"),
				col("hotel", "Hotel"),
				col("id", "Id", "id"),
			],
			rows.map((r) => ({
				hotels: [r.propertyId],
				cells: {
					...pick(r, "number", "roomType", "checkoutDate", "outOfOrder", "id"),
					status: statusCell(r),
					floor: floorNames.get(r.floorId) ?? r.floorId,
					hotel: look.hotel(r.propertyId),
				},
			})),
		);
	},

	async shifts() {
		const [rows, look] = await Promise.all([db().select().from(shifts).orderBy(asc(shifts.date), asc(shifts.startsAt)), lookups()]);
		return whole(
			[col("person", "Who"), col("hotel", "Hotel"), col("date", "Date"), col("hours", "Hours (hotel time)"), col("id", "Id", "id")],
			rows.map((s) => {
				const hotel = look.people.get(s.staffId)?.propertyId ?? null;
				return {
					hotels: hotel ? [hotel] : null,
					cells: { person: look.person(s.staffId), hotel: look.hotel(hotel), hours: formatShift(s.startsAt, s.endsAt), ...pick(s, "date", "id") },
				};
			}),
		);
	},

	async jobs() {
		const [rows, [total], numbers, look] = await Promise.all([
			db().select().from(jobs).orderBy(desc(jobs.serviceDate), asc(jobs.propertyId), asc(jobs.roomId)).limit(ROW_LIMIT),
			db().select({ n: count() }).from(jobs),
			roomNumbers(),
			lookups(),
		]);
		return {
			columns: [
				col("room", "Room"),
				col("kind", "Kind"),
				col("what", "What"),
				col("state", "State"),
				col("assignee", "Assigned to"),
				col("priority", "Priority"),
				col("plannedMinutes", "Minutes", "number"),
				col("startedAt", "Started", "time"),
				col("completedAt", "Completed", "time"),
				col("version", "Version", "number"),
				col("serviceDate", "Date"),
				col("hotel", "Hotel"),
				col("id", "Id", "id"),
			],
			rows: rows.map((j) => ({
				hotels: [j.propertyId],
				cells: {
					room: numbers.get(j.roomId) ?? j.roomId,
					kind: KIND_LABELS[j.kind],
					what: j.title ?? ([j.cleanType && CLEAN_TYPE_LABELS[j.cleanType], j.category && CLEAN_CATEGORY_LABELS[j.category]].filter(Boolean).join(", ") || null),
					state: JOB_STATE_LABELS[j.state],
					assignee: look.person(j.assigneeId),
					priority: capital(j.priority),
					hotel: look.hotel(j.propertyId),
					...pick(j, "plannedMinutes", "startedAt", "completedAt", "version", "serviceDate", "id"),
				},
			})),
			total: total?.n ?? 0,
		};
	},

	async notes() {
		const [rows, [total], jobRows, numbers, look] = await Promise.all([
			db().select().from(notes).orderBy(desc(notes.createdAt)).limit(ROW_LIMIT),
			db().select({ n: count() }).from(notes),
			db().select({ id: jobs.id, roomId: jobs.roomId, propertyId: jobs.propertyId }).from(jobs),
			roomNumbers(),
			lookups(),
		]);
		const jobsById = new Map(jobRows.map((j) => [j.id, j]));
		return {
			columns: [
				col("room", "Room"),
				col("author", "Author"),
				col("body", "Note"),
				col("createdAt", "Written", "time"),
				col("jobId", "Job id", "id"),
				col("id", "Id", "id"),
			],
			rows: rows.map((n) => {
				const job = jobsById.get(n.jobId);
				return {
					hotels: job ? [job.propertyId] : null,
					cells: { room: job ? (numbers.get(job.roomId) ?? job.roomId) : null, author: look.person(n.authorId), ...pick(n, "body", "createdAt", "jobId", "id") },
				};
			}),
			total: total?.n ?? 0,
		};
	},

	async events() {
		const [rows, [total], look] = await Promise.all([
			db().select().from(events).orderBy(desc(events.createdAt), desc(events.revision)).limit(ROW_LIMIT),
			db().select({ n: count() }).from(events),
			lookups(),
		]);
		return {
			columns: [
				col("revision", "Revision", "number"),
				col("message", "What happened"),
				col("type", "Type"),
				col("actor", "By"),
				col("createdAt", "When", "time"),
				col("undone", "Undone"),
				col("before", "Before"),
				col("after", "After"),
				col("hotel", "Hotel"),
				col("jobId", "Job id", "id"),
				col("id", "Id", "id"),
			],
			rows: rows.map((e) => ({
				hotels: [e.propertyId],
				cells: {
					...pick(e, "revision", "message", "type", "createdAt", "jobId", "id"),
					actor: look.person(e.actorId),
					undone: e.undoneByEventId !== null,
					before: e.beforeJson ? { json: e.beforeJson } : null,
					after: e.afterJson ? { json: e.afterJson } : null,
					hotel: look.hotel(e.propertyId),
				},
			})),
			total: total?.n ?? 0,
		};
	},
} satisfies Record<string, () => Promise<TableView>>;

export type ViewName = keyof typeof VIEWS;
export const VIEW_NAMES = Object.keys(VIEWS) as ViewName[];
export const isViewName = (name: string): name is ViewName => Object.hasOwn(VIEWS, name);
export const loadView = (name: ViewName): Promise<TableView> => VIEWS[name]();

/** Every floor with its plan's polygons, each guestroom with its current status. */
export async function loadFloorDrawings() {
	const [floorRows, planRows, spaceRows, roomRows, look] = await Promise.all([
		db().select().from(floors).orderBy(asc(floors.propertyId), asc(floors.number)),
		db().select().from(floorPlans),
		db().select().from(planSpaces),
		db().select().from(rooms),
		lookups(),
	]);
	const plans = new Map(planRows.map((p) => [p.floorId, p]));
	const spacesOf = Map.groupBy(spaceRows, (s) => s.planId);
	const roomsById = new Map(roomRows.map((r) => [r.id, r]));
	return {
		floors: floorRows.map((floor) => {
			const plan = plans.get(floor.id);
			return {
				id: floor.id,
				hotels: [floor.propertyId],
				hotel: look.hotel(floor.propertyId),
				number: floor.number,
				name: floor.name,
				roomCount: roomRows.filter((r) => r.floorId === floor.id).length,
				plan: plan
					? {
							id: plan.id,
							width: plan.width,
							height: plan.height,
							/** Text decor is left out: at this size only the lines help. */
							decor: plan.decorJson.filter((d) => d.kind !== "label").map((d) => ({ kind: d.kind, d: d.d, strokeWidth: d.strokeWidth, fill: d.fill })),
							spaces: (spacesOf.get(plan.id) ?? []).map((s) => {
								const room = s.roomId === null ? undefined : roomsById.get(s.roomId);
								return {
									kind: s.kind,
									label: s.label,
									polygon: s.polygonJson,
									labelX: s.labelX,
									labelY: s.labelY,
									status: room ? statusCell(room) : null,
									/** A guestroom shape that no longer points at a room is a data error worth seeing. */
									orphan: s.kind === "guestroom" && !room,
								};
							}),
						}
					: null,
			};
		}),
	};
}

// ───────────── small helpers ─────────────

const short = (hash: string): string => `${hash.slice(0, 8)}…`;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const nameOf = (cell: Cell): string => (cell !== null && typeof cell === "object" && "person" in cell ? cell.person : String(cell ?? "This person"));
function pick<T extends object, K extends keyof T>(row: T, ...keys: K[]): Pick<T, K> {
	return Object.fromEntries(keys.map((k) => [k, row[k]])) as Pick<T, K>;
}
