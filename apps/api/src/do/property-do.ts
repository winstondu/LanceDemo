/**
 * PropertyDO: one per hotel (name = property id). OWNER: api-work.
 *
 * The foundation ships a working minimum so other streams can build against it:
 *   - live sockets: first-message auth, hibernation, "ping"/"pong" auto-response
 *   - broadcast(event): stamps the hotel's current revision and sends to every authenticated socket
 *   - endSessions(filter): tells matching sockets "session.ended" and closes them
 *
 * api-work replaces `command` with the real thing (TECH_PLAN.md "PropertyDO"): a queue so each
 * command reads, checks the shared rules, writes one atomic D1 batch guarded by the job's
 * version, bumps properties.revision and broadcasts "board.delta" before the next command starts.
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
import type { EndSessionsFilter, PropertyCommand } from "./property-protocol";

/** What is remembered about a socket across hibernation (ws.serializeAttachment). */
interface SocketAttachment {
	propertyId: string;
	/** Set once the first message authenticated. */
	auth?: { tokenHash: string; installationId: string; staffId: string | null; adminId: string | null };
	connectedAt: number;
}

const AUTH_TIMEOUT_MS = 10_000;

export class PropertyDO extends LanceDurableObject {
	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(LIVE_PING, LIVE_PONG));
	}

	/** WebSocket upgrade for GET /api/live/property/:id (forwarded by routes/live-property.ts). */
	override async fetch(request: Request): Promise<Response> {
		if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
			return new Response("Expected a WebSocket upgrade", { status: 426 });
		}
		const propertyId = new URL(request.url).pathname.split("/").pop() ?? "";
		const pair = new WebSocketPair();
		const [client, server] = [pair[0], pair[1]];
		this.ctx.acceptWebSocket(server);
		server.serializeAttachment({ propertyId: decodeURIComponent(propertyId), connectedAt: Date.now() } satisfies SocketAttachment);
		return new Response(null, { status: 101, webSocket: client });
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
		const message = { ...event, revision: revision ?? (await this.revision(propertyId)) } as PropertyLiveMessage;
		let sent = 0;
		for (const ws of this.ctx.getWebSockets()) {
			const attachment = ws.deserializeAttachment() as SocketAttachment | null;
			if (!attachment?.auth) continue;
			if (this.send(ws, message)) sent++;
		}
		return sent;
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

	/** Run one change to work data. STUB: api-work implements the queue, rules, atomic write and broadcast. */
	async command(command: PropertyCommand): Promise<Result<unknown>> {
		return refused("NOT_IMPLEMENTED", { command: command.type }, `PropertyDO command "${command.type}" is not implemented yet.`);
	}

	private async revision(propertyId: string): Promise<number> {
		const row = await db().query.properties.findFirst({ where: eq(properties.id, propertyId), columns: { revision: true } });
		return row?.revision ?? 0;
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
