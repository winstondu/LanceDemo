/**
 * AccessRequestDO: one per access request (name = request id). OWNER: api-access.
 *
 * The requester's phone has no hotel yet, so it cannot use PropertyDO. This object holds the
 * requester's socket and is the only writer of its `access_requests` row after creation:
 *
 *   start      create the row and the first code (called by POST /access-requests)
 *   review     an admin resolved the code: pending → reviewing, tell the requester
 *   decide     the admin's decision: bind the phone and / or create the account, tell the requester
 *   cancel     mark cancelled, tell the requester, close the socket
 *
 * Closed, dropped, restarted (TECH_PLAN.md "Detecting a closed app"):
 *   closed     the socket closes with LIVE_CLOSE.CLIENT_CLOSED or GOING_AWAY → cancelled at once
 *   dropped    any other close starts a grace period (REQUEST_RECONNECT_GRACE_MS); the app
 *              reconnects with its in-memory connect secret, otherwise the request is cancelled
 *   restarted  the app has nothing in memory after a restart (no browser storage), so it is a new
 *              phone; the old request ends through one of the two paths above. Creating a new
 *              request from the same installation also cancels its earlier ones (the route does it).
 *
 * ONE alarm serves both timers: the 10-minute code refresh and the reconnect grace timeout
 * (and, while connected, a check-up once per grace period in case a socket vanished silently).
 *
 * Codes are stored only as hashes in the database. The plain code lives in this object's memory; when it is
 * gone (the object hibernated) and the requester reconnects, the code is simply replaced.
 *
 * Every operation runs through `exclusive`, because an object may interleave other events while
 * it awaits the database.
 *
 * cancel(reason) and isConnected() are called from outside api-access (seed, admin console) and
 * keep their signatures.
 */
import {
	LIVE_CLOSE,
	LIVE_PING,
	LIVE_PONG,
	REQUEST_CODE_TTL_MS,
	REQUEST_RECONNECT_GRACE_MS,
	RequestLiveAuthSchema,
	type AccessRequestState,
	type Decision,
	type PropertySummary,
	type RequestLiveMessage,
	type StaffPublic,
	type StaffRole,
} from "@lance/shared";
import { and, eq, inArray } from "drizzle-orm";
import { accessRequests, staff } from "../db/schema";
import type { AccessRequestRow } from "../db/schema";
import { isBound, resolveInstallation } from "../lib/auth";
import { codeHash, formatCode, keyedHash, randomCode, randomToken, safeEqualStrings } from "../lib/crypto";
import { db } from "../lib/db";
import { LanceDurableObject } from "../lib/do-base";
import { fail, toResult, type Result } from "../lib/errors";
import { accessRequestStub, broadcastToProperty } from "../lib/live";
import { loadPropertyRow, loadPropertySummary, toStaffPublic } from "../lib/mappers";
import { bindStatement, planNewPerson, runBatch, type Statement } from "../routes/access/people";

/** What is remembered about a socket across hibernation. */
interface SocketAttachment {
	connectedAt: number;
	/** Set once the first message authenticated. */
	authed?: boolean;
	/** The server closed this socket itself (finished, replaced, refused): its close event means nothing. */
	ignoreClose?: boolean;
}

const AUTH_TIMEOUT_MS = 10_000;
const OPEN_STATUSES = ["pending", "reviewing"] as const;
/** The instance that remembers hashes of replaced codes, so a stale code reads "expired", not "unknown". */
export const REPLACED_CODES_INSTANCE = "__replaced_codes";
const REPLACED_CODES_KEEP_MS = 24 * 60 * 60_000;
/** After a failed alarm or a refused cancel (the database did not take the change): when to try again. */
const ALARM_RETRY_MS = 5 * 60_000;

const KEY_REQUEST_ID = "requestId";
const KEY_DISCONNECTED_AT = "disconnectedAt";

export interface StartAccessRequest {
	requestId: string;
	installationId: string;
	wantsPhone: boolean;
	wantsUser: boolean;
	name: string | null;
	role: StaffRole | null;
}
export interface ReviewOutcome {
	row: AccessRequestRow;
	requesterConnected: boolean;
}
export interface DecisionInput {
	requestId: string;
	adminId: string;
	/** The admin session's selected hotel. */
	propertyId: string;
	phone: Decision | null;
	user: Decision | null;
}
export interface DecisionOutcome {
	requestId: string;
	phoneDecision: Decision | null;
	userDecision: Decision | null;
	property: PropertySummary;
	staff: StaffPublic | null;
}

const isOpen = (row: AccessRequestRow): boolean => row.status === "pending" || row.status === "reviewing";

export class AccessRequestDO extends LanceDurableObject {
	private queue: Promise<unknown> = Promise.resolve();
	/** Plain text of the current request code. Memory only. */
	private plainCode: string | null = null;
	/** Plain text of the first-login code handed over on approval. Memory only. */
	private setupCode: string | null = null;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(LIVE_PING, LIVE_PONG));
	}

	/** One operation at a time; a failed one does not block those behind it. */
	private exclusive<T>(fn: () => Promise<T>): Promise<T> {
		const run = this.queue.then(fn, fn);
		this.queue = run.catch(() => undefined);
		return run;
	}

	// ───────────── called by the access routes ─────────────

	/** Create the request: the row, its first code and the secret the requester's socket authenticates with. */
	async start(input: StartAccessRequest): Promise<{ connectSecret: string; state: AccessRequestState }> {
		return this.exclusive(async () => {
			const now = Date.now();
			const code = randomCode();
			const connectSecret = randomToken();
			const row: AccessRequestRow = {
				id: input.requestId,
				installationId: input.installationId,
				wantsPhone: input.wantsPhone,
				wantsUser: input.wantsUser,
				name: input.wantsUser ? input.name : null,
				role: input.wantsUser ? input.role : null,
				codeHash: await codeHash(code),
				codeExpiresAt: now + REQUEST_CODE_TTL_MS,
				status: "pending",
				reviewedPropertyId: null,
				reviewedBy: null,
				phoneDecision: null,
				userDecision: null,
				connectSecretHash: await keyedHash(connectSecret),
				createdStaffId: null,
				createdAt: now,
				closedAt: null,
			};
			await db().insert(accessRequests).values(row);
			this.plainCode = code;
			// Not connected yet: the grace period also covers a requester that never opens its socket.
			await this.ctx.storage.put({ [KEY_REQUEST_ID]: input.requestId, [KEY_DISCONNECTED_AT]: now });
			await this.schedule(row);
			return { connectSecret, state: await this.stateOf(row) };
		});
	}

	/**
	 * An admin resolved the code for their selected hotel: the request becomes (or stays) "reviewing"
	 * for that hotel and the requester is told. `presentedCodeHash` must still be the request's code.
	 */
	async review(input: { requestId: string; adminId: string; propertyId: string; presentedCodeHash: string }): Promise<Result<ReviewOutcome>> {
		return this.exclusive(() =>
			toResult(async () => {
				const row = await this.loadRow(input.requestId);
				if (!row) fail("CODE_INVALID", undefined, "No request matches this code.");
				if (!isOpen(row)) fail("REQUEST_CLOSED", undefined, "This request was cancelled or already decided.");
				const expired = row.status === "pending" && row.codeExpiresAt !== null && row.codeExpiresAt <= Date.now();
				if (row.codeHash !== input.presentedCodeHash || expired) {
					fail("CODE_EXPIRED", undefined, "This code has expired. Use the new code on the requester's screen.");
				}
				if (!row.wantsPhone && !(await isBound(row.installationId, input.propertyId))) {
					fail("PHONE_NOT_BOUND_TO_HOTEL", undefined, "That phone is not set up for this hotel, so it cannot ask for an account here.");
				}
				const wasPending = row.status === "pending";
				const updated = await this.update(row, { status: "reviewing", reviewedPropertyId: input.propertyId, reviewedBy: input.adminId, codeExpiresAt: null });
				if (!updated) fail("REQUEST_CLOSED", undefined, "This request was cancelled or already decided.");
				if (wasPending) {
					this.plainCode = null;
					await this.sendState(updated);
					await this.schedule(updated);
				}
				return { row: updated, requesterConnected: this.connected().length > 0 };
			}),
		);
	}

	/**
	 * Apply the admin's decision. Approving anything needs the requester connected right now.
	 * Phone approved → binding; person approved → account without PIN, shift, first-login code
	 * (handed to the requester as `setupCode`). One batch.
	 */
	async decide(input: DecisionInput): Promise<Result<DecisionOutcome>> {
		return this.exclusive(() =>
			toResult(async () => {
				const row = await this.loadRow(input.requestId);
				if (!row) fail("NOT_FOUND", undefined, "No such request.");
				if (row.status !== "reviewing") fail("REQUEST_CLOSED", undefined, "This request is no longer waiting for a decision.");
				if (row.reviewedPropertyId !== input.propertyId) {
					fail("WRONG_PROPERTY", undefined, "This request is being reviewed for another hotel. Scan the code again.");
				}
				if ((input.phone !== null) !== row.wantsPhone || (input.user !== null) !== row.wantsUser) {
					fail("DECISION_MISMATCH", undefined, "Decide exactly the parts that were requested.");
				}
				if (input.user === "approved" && row.wantsPhone && input.phone !== "approved") {
					fail("USER_REQUIRES_PHONE", undefined, "The person cannot be approved without the phone.");
				}
				const approvesSomething = input.phone === "approved" || input.user === "approved";
				if (approvesSomething && this.connected().length === 0) {
					fail("REQUESTER_OFFLINE", undefined, "The requester's app is not connected. Ask them to keep it open, then try again.");
				}
				const property = await loadPropertyRow(input.propertyId);
				if (input.user === "approved" && !row.wantsPhone && !(await isBound(row.installationId, property.id))) {
					fail("PHONE_NOT_BOUND_TO_HOTEL", undefined, "That phone is not set up for this hotel.");
				}

				const now = Date.now();
				const statements: Statement[] = [];
				if (input.phone === "approved") statements.push(bindStatement(row.installationId, property.id, input.adminId, now));
				const person =
					input.user === "approved" && row.name && row.role ? await planNewPerson(property, { name: row.name, role: row.role }, now, input.adminId) : null;
				if (person) statements.push(...person.statements);
				const changes = {
					status: "decided" as const,
					phoneDecision: input.phone,
					userDecision: input.user,
					reviewedBy: input.adminId,
					createdStaffId: person?.staff.id ?? null,
					closedAt: now,
				};
				statements.push(db().update(accessRequests).set(changes).where(eq(accessRequests.id, row.id)));
				await runBatch(statements);

				const decided: AccessRequestRow = { ...row, ...changes };
				this.plainCode = null;
				this.setupCode = person?.code.issued.code ?? null;
				await this.sendState(decided);
				this.closeAll(LIVE_CLOSE.REQUEST_FINISHED, "decided");
				await this.ctx.storage.delete(KEY_DISCONNECTED_AT);
				await this.ctx.storage.deleteAlarm();
				if (person) {
					await broadcastToProperty(property.id, { type: "board.invalidate", reason: "staff" }).catch(() => 0);
				}
				return {
					requestId: row.id,
					phoneDecision: input.phone,
					userDecision: input.user,
					property: await loadPropertySummary(property.id),
					staff: person ? toStaffPublic(person.staff, person.shift, property.demoNow) : null,
				};
			}),
		);
	}

	// ───────────── called from outside api-access (signatures are fixed) ─────────────

	/** Cancel the request now: mark the row cancelled (if it still exists), tell the requester, close the socket. */
	async cancel(reason: string): Promise<void> {
		await this.exclusive(async () => {
			const requestId = await this.ctx.storage.get<string>(KEY_REQUEST_ID);
			if (!requestId) {
				this.closeAll(LIVE_CLOSE.REQUEST_FINISHED, reason);
				return;
			}
			const row = await this.loadRow(requestId);
			if (!row) {
				await this.forget(reason);
				return;
			}
			if (isOpen(row)) await this.cancelOpen(row, reason);
		});
	}

	/** Whether the requester's app is connected right now. */
	async isConnected(): Promise<boolean> {
		return this.connected().length > 0;
	}

	// ───────────── replaced codes (only on the REPLACED_CODES_INSTANCE object) ─────────────

	async rememberReplacedCode(hash: string): Promise<void> {
		const sql = this.ctx.storage.sql;
		sql.exec("CREATE TABLE IF NOT EXISTS replaced_codes (hash TEXT PRIMARY KEY, at INTEGER NOT NULL)");
		sql.exec("DELETE FROM replaced_codes WHERE at < ?", Date.now() - REPLACED_CODES_KEEP_MS);
		sql.exec("INSERT OR REPLACE INTO replaced_codes (hash, at) VALUES (?, ?)", hash, Date.now());
	}

	async wasCodeReplaced(hash: string): Promise<boolean> {
		const sql = this.ctx.storage.sql;
		sql.exec("CREATE TABLE IF NOT EXISTS replaced_codes (hash TEXT PRIMARY KEY, at INTEGER NOT NULL)");
		return sql.exec("SELECT 1 FROM replaced_codes WHERE hash = ? AND at >= ?", hash, Date.now() - REPLACED_CODES_KEEP_MS).toArray().length > 0;
	}

	// ───────────── the requester's socket ─────────────

	/** WebSocket upgrade for GET /api/live/request/:id. */
	override async fetch(request: Request): Promise<Response> {
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
			return new Response("Expected a WebSocket upgrade", { status: 426 });
		}
		const pair = new WebSocketPair();
		const [client, server] = [pair[0], pair[1]];
		this.ctx.acceptWebSocket(server);
		server.serializeAttachment({ connectedAt: Date.now() } satisfies SocketAttachment);
		return new Response(null, { status: 101, webSocket: client });
	}

	override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		const attachment = ws.deserializeAttachment() as SocketAttachment;
		if (attachment.authed || attachment.ignoreClose) return; // after auth, clients only send "ping" (auto-answered)

		let parsed;
		try {
			parsed = RequestLiveAuthSchema.safeParse(JSON.parse(typeof message === "string" ? message : ""));
		} catch {
			parsed = undefined;
		}
		const auth = parsed?.success && Date.now() - attachment.connectedAt <= AUTH_TIMEOUT_MS ? parsed.data : null;

		await this.exclusive(async () => {
			const requestId = await this.ctx.storage.get<string>(KEY_REQUEST_ID);
			const row = requestId ? await this.loadRow(requestId) : null;
			if (!row) {
				// The request is gone (never existed, or a reset removed it).
				await this.forget("gone");
				return;
			}
			const installation = auth ? await resolveInstallation(auth.installation) : null;
			const secretOk = auth !== null && safeEqualStrings(row.connectSecretHash, await keyedHash(auth.connectSecret));
			if (!installation || installation.id !== row.installationId || !secretOk) {
				this.closeSocket(ws, LIVE_CLOSE.UNAUTHENTICATED, "unauthenticated");
				return;
			}
			// A reconnect replaces whatever socket was left over.
			for (const other of this.connected()) this.closeSocket(other, 1000, "replaced");
			ws.serializeAttachment({ ...attachment, authed: true } satisfies SocketAttachment);
			await this.ctx.storage.delete(KEY_DISCONNECTED_AT);

			await this.sendState(row, [ws]);
			if (isOpen(row)) {
				await this.schedule((await this.loadRow(row.id)) ?? row);
			} else {
				this.closeSocket(ws, LIVE_CLOSE.REQUEST_FINISHED, row.status);
			}
		});
	}

	override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
		const attachment = ws.deserializeAttachment() as SocketAttachment | null;
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code);
		} catch {
			// already closed
		}
		if (!attachment?.authed || attachment.ignoreClose) return;
		await this.requesterLeft(ws, code === LIVE_CLOSE.CLIENT_CLOSED || code === LIVE_CLOSE.GOING_AWAY);
	}

	override async webSocketError(ws: WebSocket): Promise<void> {
		const attachment = ws.deserializeAttachment() as SocketAttachment | null;
		if (!attachment?.authed || attachment.ignoreClose) return;
		await this.requesterLeft(ws, false);
	}

	/** The requester's socket ended. On purpose: cancel at once. Otherwise: start the grace period. */
	private async requesterLeft(ws: WebSocket, onPurpose: boolean): Promise<void> {
		await this.exclusive(async () => {
			const requestId = await this.ctx.storage.get<string>(KEY_REQUEST_ID);
			const row = requestId ? await this.loadRow(requestId) : null;
			if (!row) {
				await this.forget("gone");
				return;
			}
			if (!isOpen(row)) return;
			if (onPurpose) {
				try {
					await this.cancelOpen(row, "The app was closed.");
				} catch (error) {
					// The database refused the change (storage can refuse writes for a while). The request must
					// not stay open for ever: the alarm cancels it as soon as the database takes it.
					console.error("AccessRequestDO could not cancel a closed request; the alarm will", error);
					await this.ctx.storage.put(KEY_DISCONNECTED_AT, Date.now() - REQUEST_RECONNECT_GRACE_MS);
					await this.ctx.storage.setAlarm(Date.now() + ALARM_RETRY_MS);
				}
				return;
			}
			if (this.connected(ws).length === 0) {
				await this.ctx.storage.put(KEY_DISCONNECTED_AT, Date.now());
				await this.schedule(row, ws);
			}
		});
	}

	// ───────────── the one alarm: code refresh and reconnect grace ─────────────

	override async alarm(): Promise<void> {
		try {
			await this.runAlarm();
		} catch (error) {
			// A thrown alarm is retried only a few times and then dropped, which would leave the request
			// open with nobody connected. Keep trying at a slow, steady pace instead.
			console.error("AccessRequestDO alarm failed; trying again later", error);
			await this.ctx.storage.setAlarm(Date.now() + ALARM_RETRY_MS);
		}
	}

	private async runAlarm(): Promise<void> {
		await this.exclusive(async () => {
			const now = Date.now();
			for (const ws of this.ctx.getWebSockets()) {
				const attachment = ws.deserializeAttachment() as SocketAttachment | null;
				if (attachment && !attachment.authed && !attachment.ignoreClose && now - attachment.connectedAt > AUTH_TIMEOUT_MS) {
					this.closeSocket(ws, LIVE_CLOSE.UNAUTHENTICATED, "unauthenticated");
				}
			}
			const requestId = await this.ctx.storage.get<string>(KEY_REQUEST_ID);
			if (!requestId) return;
			let row = await this.loadRow(requestId);
			if (!row) {
				await this.forget("gone");
				return;
			}
			if (!isOpen(row)) return;

			if (this.connected().length === 0) {
				const disconnectedAt = await this.ctx.storage.get<number>(KEY_DISCONNECTED_AT);
				if (disconnectedAt === undefined) {
					await this.ctx.storage.put(KEY_DISCONNECTED_AT, now);
				} else if (now >= disconnectedAt + REQUEST_RECONNECT_GRACE_MS) {
					await this.cancelOpen(row, "The app did not come back.");
					return;
				}
			}
			if (row.status === "pending" && row.codeExpiresAt !== null && now >= row.codeExpiresAt) {
				row = await this.replaceCode(row);
				if (!row) return;
				await this.sendState(row);
			}
			await this.schedule(row);
		});
	}

	/**
	 * Set the alarm to whichever comes first: the code refresh or the end of the grace period.
	 * While the requester is connected the alarm also fires once per grace period as a check-up,
	 * because a socket can vanish without a close event (the object was restarted, e.g. by a deploy).
	 */
	private async schedule(row: AccessRequestRow, leaving?: WebSocket): Promise<void> {
		if (!isOpen(row)) {
			await this.ctx.storage.deleteAlarm();
			return;
		}
		const now = Date.now();
		const disconnectedAt = this.connected(leaving).length === 0 ? ((await this.ctx.storage.get<number>(KEY_DISCONNECTED_AT)) ?? now) : now;
		const times = [disconnectedAt + REQUEST_RECONNECT_GRACE_MS];
		if (row.status === "pending" && row.codeExpiresAt !== null) times.push(row.codeExpiresAt);
		await this.ctx.storage.setAlarm(Math.min(...times));
	}

	// ───────────── internals ─────────────

	private async loadRow(requestId: string): Promise<AccessRequestRow | null> {
		return (await db().query.accessRequests.findFirst({ where: eq(accessRequests.id, requestId) })) ?? null;
	}

	/** Update the row only while it is still open. Null when it was closed or removed meanwhile. */
	private async update(row: AccessRequestRow, changes: Partial<AccessRequestRow>): Promise<AccessRequestRow | null> {
		const updated = await db()
			.update(accessRequests)
			.set(changes)
			.where(and(eq(accessRequests.id, row.id), inArray(accessRequests.status, [...OPEN_STATUSES])))
			.returning();
		return updated[0] ?? null;
	}

	/** Give a pending request a new code and a new 10 minutes; the old code stops working. */
	private async replaceCode(row: AccessRequestRow): Promise<AccessRequestRow | null> {
		const code = randomCode();
		const previous = row.codeHash;
		const updated = await db()
			.update(accessRequests)
			.set({ codeHash: await codeHash(code), codeExpiresAt: Date.now() + REQUEST_CODE_TTL_MS })
			.where(and(eq(accessRequests.id, row.id), eq(accessRequests.status, "pending")))
			.returning();
		if (!updated[0]) return null;
		this.plainCode = code;
		if (previous) await accessRequestStub(REPLACED_CODES_INSTANCE).rememberReplacedCode(previous).catch(() => undefined);
		return updated[0];
	}

	private async cancelOpen(row: AccessRequestRow, reason: string): Promise<void> {
		const cancelled = await this.update(row, { status: "cancelled", closedAt: Date.now(), codeExpiresAt: null });
		this.plainCode = null;
		await this.sendState(cancelled ?? { ...row, status: "cancelled" });
		this.closeAll(LIVE_CLOSE.REQUEST_FINISHED, reason);
		await this.ctx.storage.delete(KEY_DISCONNECTED_AT);
		await this.ctx.storage.deleteAlarm();
	}

	/** The row no longer exists: nothing more will happen here. */
	private async forget(reason: string): Promise<void> {
		this.closeAll(LIVE_CLOSE.REQUEST_FINISHED, reason, true);
		this.plainCode = null;
		this.setupCode = null;
		await this.ctx.storage.deleteAlarm();
		await this.ctx.storage.deleteAll();
	}

	/** The requester's view of the row. A pending request whose plain code is not in memory gets a new code. */
	private async stateOf(row: AccessRequestRow): Promise<AccessRequestState> {
		let current = row;
		if (current.status === "pending" && this.plainCode === null) {
			current = (await this.replaceCode(current)) ?? (await this.loadRow(row.id)) ?? row;
		}
		const pending = current.status === "pending";
		const decided = current.status === "decided";
		const keepsHotel = decided && current.reviewedPropertyId !== null && (current.phoneDecision === "approved" || !current.wantsPhone);
		let person: AccessRequestState["staff"] = null;
		if (decided && current.userDecision === "approved" && current.createdStaffId) {
			const created = await db().query.staff.findFirst({ where: eq(staff.id, current.createdStaffId) });
			if (created) person = { id: created.id, name: created.name, role: created.role };
		}
		return {
			requestId: current.id,
			status: current.status,
			wantsPhone: current.wantsPhone,
			wantsUser: current.wantsUser,
			code: pending && this.plainCode ? formatCode(this.plainCode) : null,
			codeExpiresAt: pending ? current.codeExpiresAt : null,
			phoneDecision: current.phoneDecision,
			userDecision: current.userDecision,
			property: keepsHotel ? await loadPropertySummary(current.reviewedPropertyId!).catch(() => null) : null,
			staff: person,
			setupCode: person ? this.setupCode : null,
		};
	}

	private async sendState(row: AccessRequestRow, to?: WebSocket[]): Promise<void> {
		const targets = to ?? this.connected();
		if (targets.length === 0) return;
		const message: RequestLiveMessage = { type: "request.state", state: await this.stateOf(row) };
		const text = JSON.stringify(message);
		for (const ws of targets) {
			try {
				ws.send(text);
			} catch {
				// the socket died; its close event follows
			}
		}
	}

	/** Authenticated, open sockets (normally one). */
	private connected(except?: WebSocket): WebSocket[] {
		return this.ctx.getWebSockets().filter((ws) => {
			if (ws === except || ws.readyState !== WebSocket.OPEN) return false;
			const attachment = ws.deserializeAttachment() as SocketAttachment | null;
			return attachment?.authed === true && !attachment.ignoreClose;
		});
	}

	/** Close a socket from this side; its close event is then ignored. */
	private closeSocket(ws: WebSocket, code: number, reason: string): void {
		try {
			const attachment = (ws.deserializeAttachment() as SocketAttachment | null) ?? { connectedAt: Date.now() };
			ws.serializeAttachment({ ...attachment, ignoreClose: true } satisfies SocketAttachment);
			ws.close(code, reason.slice(0, 100));
		} catch {
			// already closed
		}
	}

	private closeAll(code: number, reason: string, includeUnauthenticated = false): void {
		for (const ws of includeUnauthenticated ? this.ctx.getWebSockets() : this.connected()) this.closeSocket(ws, code, reason);
	}
}
