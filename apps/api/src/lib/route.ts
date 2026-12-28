/**
 * Register a route from the shared endpoint table:
 *
 *   route(app, endpoints.pinLogin, async ({ c, body }) => { ...; return response; });
 *
 * It applies the endpoint's auth guard, parses the JSON body (POST) or query (GET) with the
 * endpoint's schema, and validates what the handler returns against the response schema, so the
 * app can rely on the shapes in @lance/shared. Handlers throw `fail(code, values)` for errors.
 */
import type { Endpoint } from "@lance/shared";
import type { Hono } from "hono";
import type { z } from "zod";
import { guard, type AppContext, type AppEnv } from "./auth";
import { notImplemented } from "./errors";

type ParamNames<P extends string> = P extends `${string}:${infer Name}/${infer Rest}`
	? Name | ParamNames<`/${Rest}`>
	: P extends `${string}:${infer Name}`
		? Name
		: never;

export interface RouteArgs<P extends string, B extends z.ZodType> {
	c: AppContext;
	/** Parsed body (POST) or query (GET). */
	body: z.infer<B>;
	params: { [K in ParamNames<P>]: string };
}

export function route<P extends string, B extends z.ZodType, R extends z.ZodType>(
	app: Hono<AppEnv>,
	endpoint: Endpoint<P, B, R>,
	handler: (args: RouteArgs<P, B>) => Promise<z.input<R>> | z.input<R>,
): void {
	app.on(endpoint.method, endpoint.path, guard(endpoint.auth), async (c) => {
		const raw = endpoint.method === "GET" ? c.req.query() : await readJson(c);
		const body = endpoint.body.parse(raw) as z.infer<B>;
		const params = c.req.param() as unknown as { [K in ParamNames<P>]: string };
		const result = await handler({ c, body, params });
		return c.json(endpoint.response.parse(result) as object);
	});
}

/** Register an endpoint that answers 501 NOT_IMPLEMENTED until its stream fills it in. */
export function stub<P extends string, B extends z.ZodType, R extends z.ZodType>(app: Hono<AppEnv>, endpoint: Endpoint<P, B, R>): void {
	route(app, endpoint, () => notImplemented(`${endpoint.method} /api${endpoint.path}`));
}

async function readJson(c: AppContext): Promise<unknown> {
	const text = await c.req.text();
	if (text.trim() === "") return {};
	try {
		return JSON.parse(text);
	} catch {
		return undefined; // fails schema validation → 400 VALIDATION
	}
}
