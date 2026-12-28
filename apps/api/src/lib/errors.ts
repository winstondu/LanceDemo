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

export function errorResponse(c: Context, error: unknown): Response {
	if (error instanceof ApiError) {
		return c.json(error.toBody(), error.status as ContentfulStatusCode);
	}
	if (error instanceof ZodError) {
		const issues = error.issues.map((i) => `${i.path.join(".") || "(body)"}: ${i.message}`).join("; ");
		const body: ApiErrorBody = { error: { code: "VALIDATION", message: `Invalid request. ${issues}`, values: { issues } } };
		return c.json(body, 400);
	}
	console.error("Unhandled error", error);
	const message = error instanceof Error ? error.message : String(error);
	const body: ApiErrorBody = { error: { code: "INTERNAL", message } };
	return c.json(body, 500);
}
