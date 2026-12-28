/**
 * PropertyDO: one per hotel (name = property id). OWNER: api-work.
 *
 * All changes to jobs and assignments go through this object: Worker → PropertyDO → D1 → broadcast.
 *
 *   - `command(...)`: a strict queue. A Durable Object lets other requests in while it awaits D1,
 *     so single-threading alone does not prevent races. Each command therefore runs to the end
 *     (read, check the shared rules, one atomic D1 batch guarded by the job's version, broadcast
 *     "board.delta") before the next one starts. A command that fails does not hold up the ones
 *     behind it. The rules and the write are in routes/work/commands.ts.
 *   - live sockets with WebSocket hibernation: the first message carries the session token
 *     (browsers cannot set WebSocket headers); anything else first, or nothing within 10 seconds,
 *     closes the socket. "ping" is answered "pong" without waking the object.
 *   - `broadcast(event)`: stamps the hotel's current revision and sends to every authenticated socket.
 *   - `endSessions(filter)`: tells matching sockets "session.ended" and closes them.
 */
import {
	LIVE_CLOSE,
	LIVE_PING,
	LIVE_PONG,
	PropertyLiveAuthSchema,
	type PropertyLiveEvent,
	type PropertyLiveMessage,
} from "@lance/shared";
import { eq } from "drizzle-orm";
import { properties } from "../db/schema";
import { resolveLiveAuth } from "../lib/auth";
import { db } from "../lib/db";
import { LanceDurableObject } from "../lib/do-base";
import { refused, type Result } from "../lib/errors";
import { runCommand } from "../routes/work/commands";
import type { EndSessionsFilter, PropertyCommand } from "./property-protocol";

/** What is remembered about a socket across hibernation (ws.serializeAttachment). */
interface SocketAttachment {
	propertyId: string;
	/** Set once the first message authenticated. */
	auth?: { tokenHash: string; installationId: string; staffId: string | null; adminId: string | null };
	connectedAt: number;
}

export const AUTH_TIMEOUT_MS = 10_000;

export class PropertyDO extends LanceDurableObject {
	/** The end of the command queue: the next command starts when this settles. */
	private tail: Promise<unknown> = Promise.resolve();

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(LIVE_PING, LIVE_PONG));
	}

	// ───────────── commands ─────────────

	/**
	 * Run one change to work data, after every command that arrived before it has finished.
	 * A refusal is returned as `{ ok: false, code, values, message }`; the caller rethrows it with `unwrap`.
	 */
	command(command: PropertyCommand): Promise<Result<unknown>> {
		const run = this.tail.then(() => this.execute(command));
		// `execute` never rejects, but the queue must survive even if it somehow did.
		this.tail = run.catch(() => undefined);
		return run;
	}

	private async execute(command: PropertyCommand): Promise<Result<unknown>> {
		try {
			const outcome = await runCommand(command);
			if (outcome.delta) {
				const { revision, ...delta } = outcome.delta;
				this.sendToAll({ type: "board.delta", revision, ...delta });
			}
			return outcome.result;
		} catch (error) {
			console.error("PropertyDO command failed", command.type, error);
			return refused("INTERNAL", undefined, error instanceof Error ? error.message : String(error));
		}
	}

	// ───────────── live sockets ─────────────

	/** WebSocket upgrade for GET /api/live/property/:id (forwarded by routes/work.ts). */
	override async fetch(request: Request): Promise<Response> {
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
			return new Response("Expected a WebSocket upgrade", { status: 426 });
		}
		const propertyId = new URL(request.url).pathname.split("/").pop() ?? "";
		const pair = new WebSocketPair();
		const [client, server] = [pair[0], pair[1]];
		this.ctx.acceptWebSocket(server);
		const connectedAt = Date.now();
		server.serializeAttachment({ propertyId: decodeURIComponent(propertyId), connectedAt } satisfies SocketAttachment);
		// The alarm closes the socket if it has not authenticated in time (it survives hibernation).
		const alarm = await this.ctx.storage.getAlarm();
		if (alarm === null || alarm > connectedAt + AUTH_TIMEOUT_MS) await this.ctx.storage.setAlarm(connectedAt + AUTH_TIMEOUT_MS);
		return new Response(null, { status: 101, webSocket: client });
	}

	/** Close sockets that never authenticated; look again later if younger ones are still waiting. */
	override async alarm(): Promise<void> {
		const now = Date.now();
		let next: number | null = null;
		for (const ws of this.ctx.getWebSockets()) {
			const attachment = ws.deserializeAttachment() as SocketAttachment | null;
			if (!attachment || attachment.auth) continue;
			const deadline = attachment.connectedAt + AUTH_TIMEOUT_MS;
			if (deadline <= now) ws.close(LIVE_CLOSE.UNAUTHENTICATED, "unauthenticated");
			else next = next === null ? deadline : Math.min(next, deadline);
		}
		if (next !== null) await this.ctx.storage.setAlarm(next);
	}

	override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		const attachment = ws.deserializeAttachment() as SocketAttachment;
		if (attachment.auth) return; // after auth, clients only send "ping" (auto-answered)

		let parsed;
		try {
			parsed = PropertyLiveAuthSchema.safeParse(JSON.parse(typeof message === "string" ? message : ""));
		} catch {
			parsed = undefined;
		}
		const fresh = Date.now() - attachment.connectedAt <= AUTH_TIMEOUT_MS;
		const session = parsed?.success && fresh ? await resolveLiveAuth(parsed.data.installation, parsed.data.token) : null;
		if (!session || session.propertyId !== attachment.propertyId) {
			ws.close(LIVE_CLOSE.UNAUTHENTICATED, "unauthenticated");
			return;
		}
		ws.serializeAttachment({
			...attachment,
			auth: {
				tokenHash: session.tokenHash,
				installationId: session.installationId,
				staffId: session.kind === "staff" ? session.staff.id : null,
				adminId: session.kind === "admin" ? session.admin.id : null,
			},
		} satisfies SocketAttachment);
		this.send(ws, { type: "ready", revision: await this.revision(attachment.propertyId) });
	}

	override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
		try {
			ws.close(code === 1005 || code === 1006 ? 1000 : code);
		} catch {
			// already closed
		}
	}

	/** Send a live event to every authenticated socket of the hotel. Returns how many received it. */
	async broadcast(propertyId: string, event: PropertyLiveEvent, revision?: number): Promise<number> {
		return this.sendToAll({ ...event, revision: revision ?? (await this.revision(propertyId)) } as PropertyLiveMessage);
	}

	/** Close the live sockets of sessions that ended (logout, reset, staff removed). */
	async endSessions(propertyId: string, filter: EndSessionsFilter, reason: string): Promise<number> {
		const revision = await this.revision(propertyId);
		let closed = 0;
		for (const ws of this.ctx.getWebSockets()) {
			const auth = (ws.deserializeAttachment() as SocketAttachment | null)?.auth;
			if (!auth) continue;
			const match =
				"all" in filter ||
				("tokenHashes" in filter && filter.tokenHashes.includes(auth.tokenHash)) ||
				("staffIds" in filter && auth.staffId !== null && filter.staffIds.includes(auth.staffId)) ||
				("installationIds" in filter && filter.installationIds.includes(auth.installationId));
			if (!match) continue;
			this.send(ws, { type: "session.ended", revision, reason });
			ws.close(LIVE_CLOSE.SESSION_ENDED, reason.slice(0, 100));
			closed++;
		}
		return closed;
	}

	/** How many authenticated sockets are connected (admin console status). */
	async connectionCount(): Promise<number> {
		return this.ctx.getWebSockets().filter((ws) => (ws.deserializeAttachment() as SocketAttachment | null)?.auth).length;
	}

	private async revision(propertyId: string): Promise<number> {
		const row = await db().query.properties.findFirst({ where: eq(properties.id, propertyId), columns: { revision: true } });
		return row?.revision ?? 0;
	}

	private sendToAll(message: PropertyLiveMessage): number {
		let sent = 0;
		for (const ws of this.ctx.getWebSockets()) {
			const attachment = ws.deserializeAttachment() as SocketAttachment | null;
			if (!attachment?.auth) continue;
			if (this.send(ws, message)) sent++;
		}
		return sent;
	}

	private send(ws: WebSocket, message: PropertyLiveMessage): boolean {
		try {
			ws.send(JSON.stringify(message));
			return true;
		} catch {
			return false;
		}
	}
}
