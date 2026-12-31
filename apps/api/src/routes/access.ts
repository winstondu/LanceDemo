/**
 * OWNER: api-access. PROPOSED.md Part 1 (Flows A to D), docs/CONTRACT.md §4 and §6.
 *
 * Installations, admin login and binding, PIN sign-on and lockout, one-time codes, logout,
 * access requests (through AccessRequestDO), and the in-app admin panel's staff tools.
 * Role and hotel are checked on every request: the guard enforces the endpoint's level, and each
 * handler checks the hotel (requireBound / the admin's selected hotel / adminManages).
 */
import { endpoints, MAX_PIN_FAILURES, serviceDateAt, type AccessRequestReview, type AdminCode, type AdminNotification } from "@lance/shared";
import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { revokePhone } from "../admin/actions";
import { accessRequests, admins, installationProperties, installations, sessions, staff, staffCodes } from "../db/schema";
import type { PropertyRow, StaffCodeRow, StaffRow } from "../db/schema";
import { REPLACED_CODES_INSTANCE } from "../do/access-request-do";
import {
	adminManages,
	adminOf,
	adminPropertyOf,
	createSession,
	deleteSession,
	installationOf,
	isBound,
	requireBound,
	sessionOf,
	type AppContext,
	type AppEnv,
} from "../lib/auth";
import { codeHash, hashSecret, keyedHash, randomId, randomToken, verifySecret } from "../lib/crypto";
import { db } from "../lib/db";
import { fail, unwrap } from "../lib/errors";
import { accessRequestStub, broadcastToProperty, endPropertySessions } from "../lib/live";
import { loadProperty, loadPropertyRow, loadPropertySummary, loadShift, toStaffPublic, toStaffSelf } from "../lib/mappers";
import { route } from "../lib/route";
import {
	activeCodesByStaff,
	adminPropertyList,
	bindStatement,
	boundProperties,
	loadAdminStaff,
	planNewPerson,
	planStaffCode,
	runBatch,
	shiftsByStaff,
	summarize,
	toAdminStaff,
} from "./access/people";

export const accessRoutes = new Hono<AppEnv>();

// ───────────── installation ─────────────

/** A phone registers once per page load. The secret is returned once; only its keyed hash is stored. */
route(accessRoutes, endpoints.createInstallation, async ({ body }) => {
	const now = Date.now();
	const installationId = randomId("inst");
	const secret = randomToken();
	await db()
		.insert(installations)
		.values({ id: installationId, secretHash: await keyedHash(secret), label: body.label || null, createdAt: now, lastSeenAt: now });
	return { installationId, secret };
});

route(accessRoutes, endpoints.myProperties, async ({ c }) => {
	return { properties: await boundProperties(installationOf(c).id) };
});

/** Names for sign-on. Bound phones only. */
route(accessRoutes, endpoints.propertyStaff, async ({ c, params }) => {
	await requireBound(c, params.id);
	const property = await loadPropertyRow(params.id);
	const people = await db()
		.select()
		.from(staff)
		.where(and(eq(staff.propertyId, property.id), eq(staff.status, "active")))
		.orderBy(asc(staff.sortOrder), asc(staff.name));
	const shiftMap = await shiftsByStaff(
		people.map((person) => person.id),
		serviceDateAt(property.demoNow),
	);
	const [summary] = await summarize([property]);
	return { property: summary!, staff: people.map((person) => toStaffPublic(person, shiftMap.get(person.id), property.demoNow)) };
});

// ───────────── sign-on ─────────────

/**
 * Admin login. With `propertyId` (a hotel already bound to this phone, managed by the admin) the
 * session starts with it selected. Without it nothing is selected or bound yet: the app lets the
 * admin choose a hotel and calls bind, which is how a hotel's first phone gets set up.
 */
route(accessRoutes, endpoints.adminLogin, async ({ c, body }) => {
	const installation = installationOf(c);
	const username = body.username.trim().toLowerCase();
	const admin = await db().query.admins.findFirst({ where: sql`lower(${admins.username}) = ${username}` });
	// Spend the same effort whether or not the username exists.
	const passwordOk = admin ? await verifySecret(body.password, admin.passwordHash) : (await hashSecret(body.password), false);
	if (!admin || !passwordOk) fail("WRONG_CREDENTIALS", undefined, "Wrong username or password.");

	if (body.propertyId !== undefined) {
		if (!(await adminManages(admin.id, body.propertyId))) fail("WRONG_PROPERTY", undefined, "You don't manage that hotel.");
		if (!(await isBound(installation.id, body.propertyId))) fail("PHONE_NOT_BOUND", undefined, "This phone is not set up for that hotel.");
	}
	const selectedPropertyId = body.propertyId ?? null;
	const session = await createSession({ installationId: installation.id, propertyId: selectedPropertyId, adminId: admin.id });
	return {
		session: { token: session.token, expiresAt: session.expiresAt },
		admin: { id: admin.id, username: admin.username, name: admin.name },
		properties: await adminPropertyList(admin.id, installation.id),
		selectedPropertyId,
	};
});

/** Sign the person on from this phone and return what the app needs to start. */
async function signOnStaff(c: AppContext, person: StaffRow, property: PropertyRow) {
	const session = await createSession({ installationId: installationOf(c).id, propertyId: property.id, staffId: person.id });
	const shift = await loadShift(person.id, serviceDateAt(property.demoNow));
	return {
		session: { token: session.token, expiresAt: session.expiresAt },
		staff: toStaffSelf(person, shift, property.demoNow),
		property: await loadProperty(property.id),
	};
}

/** An active staff member of the hotel, or 404. */
async function loadStaffOf(propertyId: string, staffId: string): Promise<StaffRow> {
	const person = await db().query.staff.findFirst({ where: and(eq(staff.id, staffId), eq(staff.propertyId, propertyId)) });
	if (!person || person.status !== "active") fail("NOT_FOUND", undefined, "No such staff member at this hotel.");
	return person;
}

/** PIN sign-on. Only from a phone bound to the hotel; five wrong PINs lock the account (Flow D). */
route(accessRoutes, endpoints.pinLogin, async ({ c, body }) => {
	await requireBound(c, body.propertyId);
	const property = await loadPropertyRow(body.propertyId);
	const person = await loadStaffOf(property.id, body.staffId);
	if (person.lockedAt !== null) fail("PIN_LOCKED", undefined, "This account is locked. Ask an admin for a reset code.");
	if (person.pinHash === null) fail("PIN_NOT_SET", undefined, "This account has no PIN yet. Use \"I have a code\".");

	if (!(await verifySecret(body.pin, person.pinHash))) {
		const now = Date.now();
		// Counted atomically, so parallel guesses cannot get more than five tries.
		const [after] = await db()
			.update(staff)
			.set({
				failedPinCount: sql`${staff.failedPinCount} + 1`,
				lockedAt: sql`CASE WHEN ${staff.failedPinCount} + 1 >= ${MAX_PIN_FAILURES} THEN coalesce(${staff.lockedAt}, ${now}) ELSE ${staff.lockedAt} END`,
			})
			.where(eq(staff.id, person.id))
			.returning({ failedPinCount: staff.failedPinCount, lockedAt: staff.lockedAt });
		if (!after || after.lockedAt !== null) fail("PIN_LOCKED", undefined, "Too many wrong PINs. Ask an admin for a reset code.");
		fail("WRONG_PIN", { attemptsLeft: Math.max(0, MAX_PIN_FAILURES - after.failedPinCount) }, "Wrong PIN.");
	}

	// The correct PIN resets the count, unless the account was locked in the meantime.
	const cleared = await db()
		.update(staff)
		.set({ failedPinCount: 0 })
		.where(and(eq(staff.id, person.id), isNull(staff.lockedAt)))
		.returning({ id: staff.id });
	if (cleared.length === 0) fail("PIN_LOCKED", undefined, "This account is locked. Ask an admin for a reset code.");
	return signOnStaff(c, { ...person, failedPinCount: 0 }, property);
});

/**
 * A usable one-time staff code, with its owner. Without `propertyId` the hotel is whatever hotel
 * the code belongs to (a phone that is not bound yet cannot name one); with it, a code of another
 * hotel is reported like an unknown one.
 */
async function loadUsableCode(propertyId: string | undefined, code: string): Promise<{ code: StaffCodeRow; person: StaffRow }> {
	const row = await db().query.staffCodes.findFirst({ where: eq(staffCodes.codeHash, await codeHash(code)) });
	const person = row ? await db().query.staff.findFirst({ where: eq(staff.id, row.staffId) }) : undefined;
	if (!row || !person || person.status !== "active" || (propertyId !== undefined && person.propertyId !== propertyId)) {
		fail("CODE_INVALID", undefined, propertyId === undefined ? "That code is not valid." : "That code is not valid for this hotel.");
	}
	if (row.revokedAt !== null) fail("CODE_REVOKED", undefined, "That code was revoked. Ask an admin for a new one.");
	if (row.usedAt !== null) fail("CODE_USED", undefined, "That code was already used. Ask an admin for a new one.");
	if (row.expiresAt <= Date.now()) fail("CODE_EXPIRED", undefined, "That code has expired. Ask an admin for a new one.");
	return { code: row, person };
}

/** "I have a code": check it without consuming it. Never binds the phone, and the phone need not be bound. */
route(accessRoutes, endpoints.codeCheck, async ({ c, body }) => {
	const { code, person } = await loadUsableCode(body.propertyId, body.code);
	const [property, phoneBound] = await Promise.all([loadPropertySummary(person.propertyId), isBound(installationOf(c).id, person.propertyId)]);
	return { staff: { id: person.id, name: person.name, role: person.role }, purpose: code.purpose, property, phoneBound };
});

/**
 * Consume the code, set the PIN, clear lock and failures, sign on. Both code purposes and approved
 * sign-ups. A code given by an admin needs no further approval: on a phone that is not bound to
 * the code's hotel, this also binds it. The binding records whose code it was, which is what the
 * hotel's admins see as a notification (and can revoke).
 */
route(accessRoutes, endpoints.pinCreate, async ({ c, body }) => {
	const installation = installationOf(c);
	const { code, person } = await loadUsableCode(body.propertyId, body.code);
	const property = await loadPropertyRow(person.propertyId);
	const pinHash = await hashSecret(body.pin);
	const now = Date.now();
	// One-time: only the request that flips used_at may set the PIN (and bind the phone). The code
	// keeps the PIN hash it stored, which is how a later revoke knows whether that PIN is still in use.
	const consumed = await db()
		.update(staffCodes)
		.set({ usedAt: now, setPinHash: pinHash })
		.where(and(eq(staffCodes.id, code.id), isNull(staffCodes.usedAt), isNull(staffCodes.revokedAt), gt(staffCodes.expiresAt, now)))
		.returning({ id: staffCodes.id });
	if (consumed.length === 0) fail("CODE_USED", undefined, "That code was already used. Ask an admin for a new one.");
	const setPin = db().update(staff).set({ pinHash, failedPinCount: 0, lockedAt: null }).where(eq(staff.id, person.id));
	const bindsPhone = !(await isBound(installation.id, property.id));
	await runBatch(
		bindsPhone
			? [
					setPin,
					bindStatement(installation.id, property.id, code.issuedByAdminId, now, person.id),
					db().update(staffCodes).set({ boundInstallationId: installation.id }).where(eq(staffCodes.id, code.id)),
				]
			: [setPin],
	);
	const updated = await db().query.staff.findFirst({ where: eq(staff.id, person.id) });
	if (!updated) fail("NOT_FOUND", undefined, "No such staff member at this hotel.");
	return signOnStaff(c, updated, property);
});

route(accessRoutes, endpoints.logout, async ({ c }) => {
	const session = sessionOf(c);
	await deleteSession(session.tokenHash);
	if (session.propertyId) {
		await endPropertySessions(session.propertyId, { tokenHashes: [session.tokenHash] }, "signed out").catch(() => 0);
	}
	return {};
});

route(accessRoutes, endpoints.me, async ({ c }) => {
	const session = sessionOf(c);
	if (session.kind === "staff") {
		const property = await loadPropertyRow(session.propertyId);
		const shift = await loadShift(session.staff.id, serviceDateAt(property.demoNow));
		return { kind: "staff" as const, staff: toStaffSelf(session.staff, shift, property.demoNow), property: await loadProperty(property.id) };
	}
	return {
		kind: "admin" as const,
		admin: { id: session.admin.id, username: session.admin.username, name: session.admin.name },
		properties: await adminPropertyList(session.admin.id, session.installationId),
		selectedPropertyId: session.propertyId,
	};
});

// ───────────── access requests (Flows A and B) ─────────────

/** New phone, new user, or both. The request names no hotel: the phone cannot know one before it is bound. */
route(accessRoutes, endpoints.createAccessRequest, async ({ c, body }) => {
	const installation = installationOf(c);
	// One open request per phone: starting again voids the earlier code.
	const earlier = await db()
		.select({ id: accessRequests.id })
		.from(accessRequests)
		.where(and(eq(accessRequests.installationId, installation.id), inArray(accessRequests.status, ["pending", "reviewing"])));
	await Promise.all(earlier.map((row) => accessRequestStub(row.id).cancel("The phone started a new request.")));

	const requestId = randomId("req");
	return accessRequestStub(requestId).start({
		requestId,
		installationId: installation.id,
		wantsPhone: body.wantsPhone,
		wantsUser: body.wantsUser,
		name: body.wantsUser ? (body.name ?? null) : null,
		role: body.wantsUser ? (body.role ?? null) : null,
	});
});

/** The admin scanned or typed a request code: open the review for the admin's selected hotel. */
route(accessRoutes, endpoints.resolveAccessRequest, async ({ c, body }) => {
	const { admin, propertyId } = adminPropertyOf(c);
	if (!(await adminManages(admin.id, propertyId))) fail("WRONG_PROPERTY", undefined, "You don't manage that hotel.");
	const hash = await codeHash(body.code);
	const matches = await db().select().from(accessRequests).where(eq(accessRequests.codeHash, hash)).orderBy(desc(accessRequests.createdAt));
	const found = matches.find((row) => row.status === "pending" || row.status === "reviewing") ?? matches[0];
	if (!found) {
		if (await accessRequestStub(REPLACED_CODES_INSTANCE).wasCodeReplaced(hash)) {
			fail("CODE_EXPIRED", undefined, "This code has expired. Use the new code on the requester's screen.");
		}
		fail("CODE_INVALID", undefined, "No request matches this code.");
	}
	if (found.status !== "pending" && found.status !== "reviewing") {
		fail("REQUEST_CLOSED", undefined, "This request was cancelled or already decided.");
	}

	const { row, requesterConnected } = unwrap(
		await accessRequestStub(found.id).review({ requestId: found.id, adminId: admin.id, propertyId, presentedCodeHash: hash }),
	);
	const [property, phone, phoneAlreadyBound] = await Promise.all([
		loadPropertySummary(propertyId),
		db().query.installations.findFirst({ where: eq(installations.id, row.installationId), columns: { label: true } }),
		isBound(row.installationId, propertyId),
	]);
	const review: AccessRequestReview = {
		requestId: row.id,
		status: row.status,
		property,
		wantsPhone: row.wantsPhone,
		wantsUser: row.wantsUser,
		name: row.wantsUser ? row.name : null,
		role: row.wantsUser ? row.role : null,
		phoneLabel: phone?.label ?? null,
		phoneAlreadyBound,
		requesterConnected,
	};
	return { review };
});

/** Approve both, reject both, or the phone only for a combined request. Never the person only. */
route(accessRoutes, endpoints.decideAccessRequest, async ({ c, body, params }) => {
	const { admin, propertyId } = adminPropertyOf(c);
	if (!(await adminManages(admin.id, propertyId))) fail("WRONG_PROPERTY", undefined, "You don't manage that hotel.");
	const exists = await db().query.accessRequests.findFirst({ where: eq(accessRequests.id, params.id), columns: { id: true } });
	if (!exists) fail("NOT_FOUND", undefined, "No such request.");
	return unwrap(await accessRequestStub(params.id).decide({ requestId: params.id, adminId: admin.id, propertyId, phone: body.phone, user: body.user }));
});

// ───────────── in-app admin panel ─────────────

route(accessRoutes, endpoints.adminProperties, async ({ c }) => {
	const session = adminOf(c);
	return { properties: await adminPropertyList(session.admin.id, session.installationId), selectedPropertyId: session.propertyId };
});

/** Point the admin session at a hotel the admin manages, optionally binding this phone to it. */
async function selectProperty(c: AppContext, propertyId: string, bind: boolean) {
	const session = adminOf(c);
	const property = await loadPropertyRow(propertyId);
	if (!(await adminManages(session.admin.id, property.id))) fail("WRONG_PROPERTY", undefined, "You don't manage that hotel.");
	const select = db().update(sessions).set({ propertyId: property.id }).where(eq(sessions.tokenHash, session.tokenHash));
	await runBatch(bind ? [bindStatement(session.installationId, property.id, session.admin.id, Date.now()), select] : [select]);
	const [summary] = await summarize([property]);
	return { property: summary!, selectedPropertyId: property.id, boundToThisPhone: bind || (await isBound(session.installationId, property.id)) };
}

/** Bind this phone to the hotel and select it. This is how a hotel's first phone gets set up. */
route(accessRoutes, endpoints.adminBindProperty, ({ c, params }) => selectProperty(c, params.id, true));
/** Select without binding (switching hotels in the panel). */
route(accessRoutes, endpoints.adminSelectProperty, ({ c, params }) => selectProperty(c, params.id, false));

/** The admin's selected hotel, re-checked against what the admin manages. */
async function managedProperty(c: AppContext): Promise<{ adminId: string; property: PropertyRow }> {
	const { admin, propertyId } = adminPropertyOf(c);
	if (!(await adminManages(admin.id, propertyId))) fail("WRONG_PROPERTY", undefined, "You don't manage that hotel.");
	return { adminId: admin.id, property: await loadPropertyRow(propertyId) };
}

route(accessRoutes, endpoints.adminStaff, async ({ c }) => {
	const { property } = await managedProperty(c);
	const people = await db().select().from(staff).where(eq(staff.propertyId, property.id)).orderBy(asc(staff.sortOrder), asc(staff.name));
	const ids = people.map((person) => person.id);
	const [shiftMap, codeMap, [summary]] = await Promise.all([
		shiftsByStaff(ids, serviceDateAt(property.demoNow)),
		activeCodesByStaff(ids),
		summarize([property]),
	]);
	return {
		property: summary!,
		staff: people.map((person) => toAdminStaff(person, shiftMap.get(person.id), property.demoNow, codeMap.get(person.id))),
	};
});

/** Flow C: the admin creates the account first and passes on a 7-day one-time pre-approval code. */
route(accessRoutes, endpoints.createStaff, async ({ c, body }) => {
	const { adminId, property } = await managedProperty(c);
	const person = await planNewPerson(property, body, Date.now(), adminId);
	await runBatch(person.statements);
	await broadcastToProperty(property.id, { type: "board.invalidate", reason: "staff" }).catch(() => 0);
	return {
		staff: toAdminStaff(person.staff, person.shift, property.demoNow, person.code.row),
		code: person.code.issued,
	};
});

/**
 * A new one-time code for a person: first login while they have no PIN (including "approved but
 * closed the app before creating a PIN"), otherwise a PIN reset (forgotten or locked, Flow D).
 * Earlier unused codes of that person stop working.
 */
route(accessRoutes, endpoints.issueStaffCode, async ({ c, params }) => {
	const { adminId, property } = await managedProperty(c);
	const person = await db().query.staff.findFirst({ where: and(eq(staff.id, params.id), eq(staff.propertyId, property.id)) });
	if (!person || person.status !== "active") fail("NOT_FOUND", undefined, "No such staff member at this hotel.");
	const now = Date.now();
	const code = await planStaffCode(person.id, person.pinHash === null ? "first_login" : "pin_reset", now, adminId);
	await runBatch([
		db()
			.update(staffCodes)
			.set({ expiresAt: now })
			.where(and(eq(staffCodes.staffId, person.id), isNull(staffCodes.usedAt), isNull(staffCodes.revokedAt), gt(staffCodes.expiresAt, now))),
		db().insert(staffCodes).values(code.row),
	]);
	const listed = await loadAdminStaff(property, person.id);
	if (!listed) fail("NOT_FOUND", undefined, "No such staff member at this hotel.");
	return { staff: listed, code: code.issued };
});

// ───────────── notifications: phones a staff code set up ─────────────

/**
 * A code needs no approval, so the admin is told instead. A notification is a binding made by a
 * code; it stays listed (as revoked) after the phone is unbound, and goes when access data is cleared.
 */
async function loadNotifications(propertyId: string, installationId?: string): Promise<AdminNotification[]> {
	const rows = await db()
		.select({ binding: installationProperties, person: staff, phoneLabel: installations.label })
		.from(installationProperties)
		.innerJoin(staff, eq(staff.id, installationProperties.boundByCodeStaffId))
		.innerJoin(installations, eq(installations.id, installationProperties.installationId))
		.where(and(eq(installationProperties.propertyId, propertyId), installationId === undefined ? undefined : eq(installationProperties.installationId, installationId)))
		.orderBy(desc(installationProperties.boundAt))
		.limit(50);
	return rows.map(({ binding, person, phoneLabel }) => ({
		id: binding.installationId,
		kind: "phone_bound_by_code" as const,
		staff: { id: person.id, name: person.name, role: person.role },
		message: `${person.name} set up a new phone with their code`,
		phoneLabel,
		at: binding.boundAt,
		revokedAt: binding.revokedAt,
		acknowledgedAt: binding.acknowledgedAt,
	}));
}

route(accessRoutes, endpoints.adminNotifications, async ({ c }) => {
	const { property } = await managedProperty(c);
	return { notifications: await loadNotifications(property.id) };
});

/** Unbind the phone from this hotel and end its sessions there. The person and their new PIN stay. */
route(accessRoutes, endpoints.revokeAdminNotification, async ({ c, params }) => {
	const { property } = await managedProperty(c);
	const [before] = await loadNotifications(property.id, params.id);
	if (!before) fail("NOT_FOUND", undefined, "No such notification.");
	if (before.revokedAt === null) await revokePhone(params.id, property.id);
	const [notification] = await loadNotifications(property.id, params.id);
	if (!notification) fail("NOT_FOUND", undefined, "No such notification.");
	return { notification };
});

/** "Ok": the admin has seen it and is fine with it. The phone stays; Revoke is still possible later. */
route(accessRoutes, endpoints.acknowledgeAdminNotification, async ({ c, params }) => {
	const { adminId, property } = await managedProperty(c);
	const [before] = await loadNotifications(property.id, params.id);
	if (!before) fail("NOT_FOUND", undefined, "No such notification.");
	if (before.revokedAt === null && before.acknowledgedAt === null) {
		await db()
			.update(installationProperties)
			.set({ acknowledgedAt: Date.now(), acknowledgedByAdminId: adminId })
			.where(
				and(
					eq(installationProperties.installationId, params.id),
					eq(installationProperties.propertyId, property.id),
					isNull(installationProperties.acknowledgedAt),
					isNull(installationProperties.revokedAt),
				),
			);
	}
	const [notification] = await loadNotifications(property.id, params.id);
	if (!notification) fail("NOT_FOUND", undefined, "No such notification.");
	return { notification };
});

// ───────────── review codes: every code issued in this hotel ─────────────

/**
 * The hotel's one-time staff codes as the admin reviews them. `phoneStillBound` and
 * `pinFromThisCode` say what revoking a used code would undo, so the app can say it before asking.
 */
async function loadCodes(propertyId: string, codeId?: string): Promise<AdminCode[]> {
	const rows = await db()
		.select({ code: staffCodes, person: staff, issuedBy: admins.name })
		.from(staffCodes)
		.innerJoin(staff, eq(staff.id, staffCodes.staffId))
		.leftJoin(admins, eq(admins.id, staffCodes.issuedByAdminId))
		.where(and(eq(staff.propertyId, propertyId), codeId === undefined ? undefined : eq(staffCodes.id, codeId)))
		.orderBy(desc(staffCodes.createdAt), desc(staffCodes.id))
		.limit(100);
	const phones = [...new Set(rows.map((r) => r.code.boundInstallationId).filter((id): id is string => id !== null))];
	const bindings = new Map<string, { boundByCodeStaffId: string | null; revokedAt: number | null }>();
	for (let i = 0; i < phones.length; i += 90) {
		const found = await db()
			.select()
			.from(installationProperties)
			.where(and(eq(installationProperties.propertyId, propertyId), inArray(installationProperties.installationId, phones.slice(i, i + 90))));
		for (const b of found) bindings.set(b.installationId, b);
	}
	const now = Date.now();
	return rows.map(({ code, person, issuedBy }) => {
		const binding = code.boundInstallationId ? bindings.get(code.boundInstallationId) : undefined;
		const state = code.revokedAt !== null ? "revoked" : code.usedAt !== null ? "used" : code.expiresAt <= now ? "expired" : "unused";
		return {
			id: code.id,
			staff: { id: person.id, name: person.name, role: person.role },
			purpose: code.purpose,
			state,
			issuedAt: code.createdAt,
			issuedBy,
			expiresAt: code.expiresAt,
			usedAt: code.usedAt,
			revokedAt: code.revokedAt,
			boundPhone: code.boundInstallationId !== null,
			// still the binding this code made: not revoked, and not replaced by an admin's own binding since
			phoneStillBound: binding !== undefined && binding.revokedAt === null && binding.boundByCodeStaffId === person.id,
			pinFromThisCode: code.usedAt !== null && code.setPinHash !== null && person.pinHash === code.setPinHash,
			canRevoke: state === "unused" || state === "used",
		};
	});
}

route(accessRoutes, endpoints.adminCodes, async ({ c }) => {
	const { property } = await managedProperty(c);
	return { codes: await loadCodes(property.id) };
});

/**
 * Revoke a code. Unused: it stops working. Used: undo what it granted. The PIN it created is
 * removed and the person signed off, but only while that PIN is still theirs (a later code may
 * have replaced it); the phone it bound is unbound while this code's binding is still in place.
 * The staff account is always kept.
 */
route(accessRoutes, endpoints.revokeAdminCode, async ({ c, params }) => {
	const { adminId, property } = await managedProperty(c);
	const [before] = await loadCodes(property.id, params.id);
	if (!before) fail("NOT_FOUND", undefined, "No such code at this hotel.");
	if (before.state === "expired") fail("CODE_EXPIRED", undefined, "That code has already expired, so there is nothing to revoke.");
	if (before.canRevoke) {
		const now = Date.now();
		const row = await db().query.staffCodes.findFirst({ where: eq(staffCodes.id, params.id) });
		const marked = await db()
			.update(staffCodes)
			.set({ revokedAt: now, revokedByAdminId: adminId })
			.where(and(eq(staffCodes.id, params.id), isNull(staffCodes.revokedAt)))
			.returning({ id: staffCodes.id });
		if (marked.length > 0 && row && before.state === "used") {
			if (before.pinFromThisCode && row.setPinHash !== null) {
				// guarded by the hash, so a PIN created in the meantime is never removed
				const removed = await db()
					.update(staff)
					.set({ pinHash: null, failedPinCount: 0, lockedAt: null })
					.where(and(eq(staff.id, before.staff.id), eq(staff.pinHash, row.setPinHash)))
					.returning({ id: staff.id });
				if (removed.length > 0) {
					await db().delete(sessions).where(and(eq(sessions.staffId, before.staff.id), eq(sessions.propertyId, property.id)));
					await endPropertySessions(property.id, { staffIds: [before.staff.id] }, "An admin revoked the code this PIN was created with.").catch(() => 0);
					await broadcastToProperty(property.id, { type: "board.invalidate", reason: "staff" }).catch(() => 0);
				}
			}
			if (before.phoneStillBound && row.boundInstallationId !== null) await revokePhone(row.boundInstallationId, property.id);
		}
	}
	const [code] = await loadCodes(property.id, params.id);
	if (!code) fail("NOT_FOUND", undefined, "No such code at this hotel.");
	return { code };
});

/** GET /api/live/request/:id → the request's AccessRequestDO (WebSocket). */
accessRoutes.get("/live/request/:id", (c) => accessRequestStub(c.req.param("id")).fetch(c.req.raw));
