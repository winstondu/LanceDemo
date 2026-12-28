/**
 * Who is calling? (docs/CONTRACT.md "Auth")
 *
 *   X-Lance-Installation: <installationId>.<secret>   identifies the phone (every call except auth "none")
 *   Authorization: Bearer <sessionToken>              identifies the signed-on person
 *
 * `guard(level)` enforces an endpoint's auth level from the shared endpoint table and puts the
 * installation / session on the context. Checks that need a hotel id (is this phone bound to it?
 * is it the session's hotel?) are done by the handler with requireBound / requireProperty,
 * because the id may come from the path, the body, or a looked-up row.
 */
import { HEADER_AUTHORIZATION, HEADER_INSTALLATION, type AuthLevel, type StaffRole } from "@lance/shared";
import { and, eq, isNull } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { admins, adminProperties, installationProperties, installations, sessions, staff } from "../db/schema";
import type { AdminRow, InstallationRow, StaffRow } from "../db/schema";
import { keyedHash, randomToken, safeEqualStrings } from "./crypto";
import { db } from "./db";
import { fail } from "./errors";

/** Sessions last 12 hours (a shift plus slack). Each sign-on creates a new one. */
export const SESSION_TTL_MS = 12 * 60 * 60_000;

export type SessionContext =
	| { kind: "staff"; tokenHash: string; expiresAt: number; installationId: string; staff: StaffRow; propertyId: string }
	| { kind: "admin"; tokenHash: string; expiresAt: number; installationId: string; admin: AdminRow; propertyId: string | null };

export type AppEnv = {
	Bindings: Env;
	Variables: {
		installation?: InstallationRow;
		session?: SessionContext;
	};
};
export type AppContext = Context<AppEnv>;

// ───────────── resolving credentials ─────────────

/** Parse and verify "<installationId>.<secret>". Null when missing, malformed or wrong. */
export async function resolveInstallation(headerValue: string | null | undefined): Promise<InstallationRow | null> {
	if (!headerValue) return null;
	const dot = headerValue.indexOf(".");
	if (dot <= 0) return null;
	const id = headerValue.slice(0, dot);
	const secret = headerValue.slice(dot + 1);
	const row = await db().query.installations.findFirst({ where: eq(installations.id, id) });
	if (!row) return null;
	return safeEqualStrings(row.secretHash, await keyedHash(secret)) ? row : null;
}

/**
 * Resolve a session token. Null when unknown, expired, or not created on `installationId`.
 * Also null when the staff member / admin behind it no longer exists.
 */
export async function resolveSession(token: string | null | undefined, installationId: string): Promise<SessionContext | null> {
	if (!token) return null;
	const tokenHash = await keyedHash(token);
	const row = await db().query.sessions.findFirst({ where: eq(sessions.tokenHash, tokenHash) });
	if (!row || row.installationId !== installationId || row.expiresAt <= Date.now()) return null;
	const base = { tokenHash, expiresAt: row.expiresAt, installationId };
	if (row.staffId) {
		const person = await db().query.staff.findFirst({ where: eq(staff.id, row.staffId) });
		if (!person || person.status !== "active" || !row.propertyId) return null;
		return { kind: "staff", ...base, staff: person, propertyId: row.propertyId };
	}
	if (row.adminId) {
		const admin = await db().query.admins.findFirst({ where: eq(admins.id, row.adminId) });
		if (!admin) return null;
		return { kind: "admin", ...base, admin, propertyId: row.propertyId };
	}
	return null;
}

/** For the live sockets: verify the first message's credentials in one call. */
export async function resolveLiveAuth(installationHeader: string, token: string): Promise<SessionContext | null> {
	const installation = await resolveInstallation(installationHeader);
	if (!installation) return null;
	return resolveSession(token, installation.id);
}

export function bearerToken(c: Context): string | null {
	const header = c.req.header(HEADER_AUTHORIZATION);
	if (!header) return null;
	const match = /^Bearer\s+(.+)$/i.exec(header);
	return match ? match[1]!.trim() : null;
}

// ───────────── middleware ─────────────

/** Enforce an endpoint's auth level. Use via `route(app, endpoints.x, handler)` rather than directly. */
export function guard(level: AuthLevel): MiddlewareHandler<AppEnv> {
	return async (c, next) => {
		if (level === "none") return next();

		const installation = await resolveInstallation(c.req.header(HEADER_INSTALLATION));
		if (!installation) fail("INSTALLATION_REQUIRED", undefined, "This phone is not registered. Reload the app.");
		c.set("installation", installation);
		touchInstallation(c, installation);
		if (level === "installation" || level === "bound") return next();

		const session = await resolveSession(bearerToken(c), installation.id);
		if (!session) fail("SESSION_REQUIRED", undefined, "Please sign on again.");
		c.set("session", session);
		if (level === "session") return next();

		if (level === "staff" || level === "supervisor") {
			if (session.kind !== "staff") fail("STAFF_REQUIRED", undefined, "Sign on as a staff member to do this.");
			if (level === "supervisor" && session.staff.role !== "supervisor") {
				fail("ROLE_FORBIDDEN", { role: session.staff.role }, "Only supervisors can do this.");
			}
			return next();
		}

		// admin, adminProperty
		if (session.kind !== "admin") fail("ADMIN_REQUIRED", undefined, "Only admins can do this.");
		if (level === "adminProperty" && !session.propertyId) fail("NO_PROPERTY_SELECTED", undefined, "Choose a hotel first.");
		return next();
	};
}

function touchInstallation(c: Context, installation: InstallationRow): void {
	const now = Date.now();
	if (now - installation.lastSeenAt < 60_000) return;
	c.executionCtx.waitUntil(
		db().update(installations).set({ lastSeenAt: now }).where(eq(installations.id, installation.id)).run().catch(() => undefined),
	);
}

// ───────────── accessors (after guard) ─────────────

export function installationOf(c: AppContext): InstallationRow {
	return c.get("installation") ?? fail("INSTALLATION_REQUIRED");
}
export function sessionOf(c: AppContext): SessionContext {
	return c.get("session") ?? fail("SESSION_REQUIRED");
}
/** The signed-on staff member. Optionally restrict to roles (ROLE_FORBIDDEN otherwise). */
export function staffOf(c: AppContext, roles?: readonly StaffRole[]): Extract<SessionContext, { kind: "staff" }> {
	const session = sessionOf(c);
	if (session.kind !== "staff") fail("STAFF_REQUIRED");
	if (roles && !roles.includes(session.staff.role)) fail("ROLE_FORBIDDEN", { role: session.staff.role });
	return session;
}
export function adminOf(c: AppContext): Extract<SessionContext, { kind: "admin" }> {
	const session = sessionOf(c);
	if (session.kind !== "admin") fail("ADMIN_REQUIRED");
	return session;
}
/** The admin session's selected hotel (guard level "adminProperty" guarantees one). */
export function adminPropertyOf(c: AppContext): { admin: AdminRow; propertyId: string } {
	const session = adminOf(c);
	if (!session.propertyId) fail("NO_PROPERTY_SELECTED");
	return { admin: session.admin, propertyId: session.propertyId };
}

// ───────────── hotel checks ─────────────

export async function isBound(installationId: string, propertyId: string): Promise<boolean> {
	const row = await db().query.installationProperties.findFirst({
		where: and(
			eq(installationProperties.installationId, installationId),
			eq(installationProperties.propertyId, propertyId),
			isNull(installationProperties.revokedAt),
		),
	});
	return row !== undefined;
}

/** PHONE_NOT_BOUND unless this phone is bound to the hotel. For auth level "bound". */
export async function requireBound(c: AppContext, propertyId: string): Promise<void> {
	if (!(await isBound(installationOf(c).id, propertyId))) {
		fail("PHONE_NOT_BOUND", undefined, "This phone is not set up for that hotel.");
	}
}

/**
 * WRONG_PROPERTY unless the session may act on the hotel: a staff session of that hotel, or an
 * admin session with that hotel selected. Call it for every hotel-scoped resource, including
 * ones reached through another id (a job's property_id, a floor's property_id).
 */
export function requireProperty(c: AppContext, propertyId: string): void {
	if (sessionOf(c).propertyId !== propertyId) fail("WRONG_PROPERTY", undefined, "That belongs to another hotel.");
}

export async function adminManages(adminId: string, propertyId: string): Promise<boolean> {
	const row = await db().query.adminProperties.findFirst({
		where: and(eq(adminProperties.adminId, adminId), eq(adminProperties.propertyId, propertyId)),
	});
	return row !== undefined;
}

// ───────────── sessions ─────────────

/** Create a session and return the plain token (shown to the client once; only its hash is stored). */
export async function createSession(input: {
	installationId: string;
	propertyId: string | null;
	staffId?: string;
	adminId?: string;
}): Promise<{ token: string; expiresAt: number; tokenHash: string }> {
	const token = randomToken();
	const tokenHash = await keyedHash(token);
	const now = Date.now();
	const expiresAt = now + SESSION_TTL_MS;
	await db().insert(sessions).values({
		tokenHash,
		installationId: input.installationId,
		propertyId: input.propertyId,
		staffId: input.staffId ?? null,
		adminId: input.adminId ?? null,
		createdAt: now,
		expiresAt,
	});
	return { token, expiresAt, tokenHash };
}

export async function deleteSession(tokenHash: string): Promise<void> {
	await db().delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}
