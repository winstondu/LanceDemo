import { ERROR_CODES, type ApiErrorBody, type ErrorCode, type ErrorValues } from "@lance/shared";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";

/** Throw this (or call `fail`) anywhere in a route; the app's error handler turns it into the JSON error body. */
export class ApiError extends Error {
	readonly code: ErrorCode;
	readonly values?: ErrorValues;
	constructor(code: ErrorCode, values?: ErrorValues, message?: string) {
		super(message ?? ERROR_CODES[code].about);
		this.name = "ApiError";
		this.code = code;
		this.values = values;
	}
	get status(): number {
		return ERROR_CODES[this.code].status;
	}
	toBody(): ApiErrorBody {
		return { error: { code: this.code, message: this.message, ...(this.values ? { values: this.values } : {}) } };
	}
}

/** `fail("PIN_LOCKED")`, `fail("WRONG_PIN", { attemptsLeft: 2 })`, `fail("LIMIT_ROOMS", values, "Can't assign: …")`. */
export function fail(code: ErrorCode, values?: ErrorValues, message?: string): never {
	throw new ApiError(code, values, message);
}

export function notImplemented(what: string): never {
	throw new ApiError("NOT_IMPLEMENTED", { route: what }, `${what} is not implemented yet.`);
}

/**
 * A failure that crossed a Durable Object RPC boundary. Thrown errors lose their class there,
 * so Durable Objects RETURN `{ ok: false, code, values, message }` and the caller rethrows with
 * `unwrap`.
 */
export type Result<T> = { ok: true; data: T } | { ok: false; code: ErrorCode; values?: ErrorValues; message?: string };
export const ok = <T>(data: T): Result<T> => ({ ok: true, data });
export const refused = (code: ErrorCode, values?: ErrorValues, message?: string): Result<never> => ({ ok: false, code, values, message });
export function unwrap<T>(result: Result<T>): T {
	if (result.ok) return result.data;
	throw new ApiError(result.code, result.values, result.message);
}
/** Run `fn`, turning a thrown ApiError into a refused Result. For use inside Durable Object methods. */
export async function toResult<T>(fn: () => Promise<T> | T): Promise<Result<T>> {
	try {
		return ok(await fn());
	} catch (error) {
		if (error instanceof ApiError) return refused(error.code, error.values, error.message);
		throw error;
	}
}

/** Every message along an error's cause chain (Drizzle wraps the database's error). */
export function errorText(error: unknown): string {
	const parts: string[] = [];
	for (let current: unknown = error, depth = 0; current !== undefined && current !== null && depth < 5; depth++) {
		const text = current instanceof Error ? current.message : String(current);
		if (text && !parts.includes(text)) parts.push(text);
		current = current instanceof Error ? current.cause : undefined;
	}
	return parts.join(": ");
}

/** Is this the database refusing to write (as opposed to a bug in a statement)? */
export function isStorageRefusal(text: string): boolean {
	if (/constraint|syntax|no such (table|column)/i.test(text)) return false;
	if (/The database refused a change/.test(text)) return true; // StorageRefused, from the write check
	return /D1_ERROR|SQLITE_FULL|Durable Object|database or disk is full|free tier|daily/i.test(text) && /exceeded|limit|quota|overloaded|read.?only|storage|full/i.test(text);
}

export const STORAGE_MESSAGE = "The server can't save changes right now. Try again later.";
export const INTERNAL_MESSAGE = "Something went wrong on the server. Try again.";

/** What the owner should read when the database refuses writes (admin console and health only). */
export function explainStorage(text: string): string {
	if (/daily row write limit|exceeded.*free tier|free tier.*limit/i.test(text)) {
		return "The database is refusing changes: the Cloudflare account has used up today's free plan write allowance (100,000 rows). Changes work again after midnight UTC, or at once on a paid Workers plan.";
	}
	return `The database is refusing changes. ${text}`;
}

/** An unexpected failure inside a Durable Object, as a refusal with a plain sentence (the text is logged by the caller). */
export function refusedUnexpected(error: unknown): Result<never> {
	return isStorageRefusal(errorText(error)) ? refused("STORAGE_UNAVAILABLE", undefined, STORAGE_MESSAGE) : refused("INTERNAL", undefined, INTERNAL_MESSAGE);
}

/**
 * Turn anything thrown into the JSON error body. An unexpected error never shows its own text to
 * app users: it can hold SQL, the account's plan or internal names. They get a plain sentence;
 * the text goes to the log, and to the password-protected admin console when `detail` is set.
 */
export function errorResponse(c: Context, error: unknown, options: { detail?: boolean } = {}): Response {
	if (error instanceof ApiError) {
		return c.json(error.toBody(), error.status as ContentfulStatusCode);
	}
	if (error instanceof ZodError) {
		const issues = error.issues.map((i) => `${i.path.join(".") || "(body)"}: ${i.message}`).join("; ");
		const body: ApiErrorBody = { error: { code: "VALIDATION", message: `Invalid request. ${issues}`, values: { issues } } };
		return c.json(body, 400);
	}
	console.error("Unhandled error", error);
	const text = errorText(error);
	const storage = isStorageRefusal(text);
	const code = storage ? "STORAGE_UNAVAILABLE" : "INTERNAL";
	const message = options.detail ? (storage ? explainStorage(text) : text || INTERNAL_MESSAGE) : storage ? STORAGE_MESSAGE : INTERNAL_MESSAGE;
	const body: ApiErrorBody = { error: { code, message, ...(options.detail ? { values: { detail: text } } : {}) } };
	return c.json(body, ERROR_CODES[code].status as ContentfulStatusCode);
}
