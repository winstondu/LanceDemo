/**
 * Test helpers shared by every stream's API tests. OWNER: foundation.
 *
 *   const res = await call("POST", "/api/auth/pin", { body, installation, token });
 *   expect(res.status).toBe(200); res.json
 *
 * `call` goes through the Worker's real fetch handler (hostname routing, guards, error handler).
 */
import { exports } from "cloudflare:workers";
import { HEADER_INSTALLATION } from "@lance/shared";

export const APP_ORIGIN = "https://lance.test";
export const ADMIN_ORIGIN = "https://lance-admin.test";

export interface CallOptions {
	body?: unknown;
	/** "<installationId>.<secret>" */
	installation?: string;
	/** session token */
	token?: string;
	headers?: Record<string, string>;
	origin?: string;
}
export interface CallResult<T = any> {
	status: number;
	json: T;
	response: Response;
}

export async function call<T = any>(method: "GET" | "POST", path: string, options: CallOptions = {}): Promise<CallResult<T>> {
	const headers = new Headers(options.headers);
	if (options.installation) headers.set(HEADER_INSTALLATION, options.installation);
	if (options.token) headers.set("Authorization", `Bearer ${options.token}`);
	if (options.body !== undefined) headers.set("Content-Type", "application/json");
	const response = await exports.default.fetch(
		new Request(`${options.origin ?? APP_ORIGIN}${path}`, {
			method,
			headers,
			body: options.body === undefined ? undefined : JSON.stringify(options.body),
		}),
	);
	const text = await response.clone().text();
	let json: unknown = null;
	try {
		json = text ? JSON.parse(text) : null;
	} catch {
		json = text;
	}
	return { status: response.status, json: json as T, response };
}

/** Open a live socket through the Worker and return the accepted client end. */
export async function openSocket(path: string): Promise<WebSocket> {
	const response = await exports.default.fetch(new Request(`${APP_ORIGIN}${path}`, { headers: { Upgrade: "websocket" } }));
	const socket = response.webSocket;
	if (!socket) throw new Error(`No WebSocket for ${path}: HTTP ${response.status}`);
	socket.accept();
	return socket;
}

/** Collect a socket's messages (parsed JSON) and its close event. */
export function record(socket: WebSocket): { messages: any[]; closed: Promise<{ code: number; reason: string }>; next: () => Promise<any> } {
	const messages: any[] = [];
	const waiters: Array<(m: any) => void> = [];
	let seen = 0;
	socket.addEventListener("message", (event) => {
		const data = typeof event.data === "string" && event.data.startsWith("{") ? JSON.parse(event.data) : event.data;
		messages.push(data);
		waiters.shift()?.(data);
	});
	const closed = new Promise<{ code: number; reason: string }>((resolve) => {
		socket.addEventListener("close", (event) => resolve({ code: event.code, reason: event.reason }));
	});
	return {
		messages,
		closed,
		next: () => (seen < messages.length ? Promise.resolve(messages[seen++]) : new Promise((resolve) => waiters.push((m) => (seen++, resolve(m))))),
	};
}
