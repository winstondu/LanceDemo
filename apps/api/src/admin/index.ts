/**
 * The demo admin console: everything served on the admin hostname. OWNER: admin-site.
 *
 * https://lance-admin.winstondu.com in production, http://lance-admin.localhost:<port>/ locally
 * (docs/DEV.md). The page itself (page/*) is public and holds nothing sensitive; every /api
 * request must carry the ADMIN_CONSOLE_PASSWORD secret in X-Admin-Password. The page keeps the
 * password in JavaScript memory only: no cookie, no browser storage, so a reload asks again. A
 * custom header also means another site cannot trigger a reset from a signed-in browser.
 */
import { APP_HOST, type ResetResult } from "@lance/shared";
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../lib/auth";
import { safeEqualStrings } from "../lib/crypto";
import { errorResponse, fail } from "../lib/errors";
import { seed } from "../seed/index";
import { cancelRequest, clearAddedStaff, endSession, resetPin, revokePhone, unlockStaff, type ActionResult } from "./actions";
import css from "./page/console.css?raw";
import html from "./page/console.html?raw";
import script from "./page/console.js?raw";
import { checkSignIns, loadSignIns } from "./signins";
import { loadStatus } from "./status";
import { isViewName, loadFloorDrawings, loadView, VIEW_NAMES } from "./views";

export const adminApp = new Hono<AppEnv>();

// The console is the owner's tool and behind a password: it is told what actually went wrong.
adminApp.onError((error, c) => errorResponse(c, error, { detail: true }));
adminApp.notFound((c) => c.json({ error: { code: "NOT_FOUND", message: "No such page on the admin console." } }, 404));

adminApp.use(async (c, next) => {
	await next();
	c.header("Cache-Control", "no-store");
	c.header("X-Robots-Tag", "noindex, nofollow");
	c.header("X-Content-Type-Options", "nosniff");
	c.header("Referrer-Policy", "no-referrer");
	c.header(
		"Content-Security-Policy",
		"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
	);
});

// ───────────── the page (public, no data in it) ─────────────

adminApp.get("/", (c) => c.html(html));
adminApp.get("/console.css", (c) => c.body(css, 200, { "Content-Type": "text/css; charset=utf-8" }));
adminApp.get("/console.js", (c) => c.body(script, 200, { "Content-Type": "text/javascript; charset=utf-8" }));

// ───────────── the gate: every /api request ─────────────

export const PASSWORD_HEADER = "X-Admin-Password";

adminApp.use("/api/*", async (c, next) => {
	const expected = env.ADMIN_CONSOLE_PASSWORD;
	if (!expected) fail("INTERNAL", undefined, "ADMIN_CONSOLE_PASSWORD is not set on the Worker.");
	if (!safeEqualStrings(c.req.header(PASSWORD_HEADER) ?? "", expected)) {
		fail("ADMIN_CONSOLE_PASSWORD", undefined, "Wrong password.");
	}
	return next();
});

/**
 * Where the app that belongs to this console is. The console and the app are one Worker, so a
 * console opened on a local stack (lance-admin.localhost:8787, or 127.0.0.1 with X-Lance-Host)
 * must link to the app of that same stack, never to production, whose data its visitor would
 * otherwise change by mistake. The local app is addressed as 127.0.0.1: the dev server listens on
 * IPv4 only (docs/DEV.md).
 */
export function appUrlFor(requestUrl: string): string {
	const url = new URL(requestUrl);
	const hostname = url.hostname.toLowerCase();
	const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".localhost");
	return local ? `${url.protocol}//127.0.0.1${url.port ? `:${url.port}` : ""}` : `https://${APP_HOST}`;
}

// ───────────── reads ─────────────

adminApp.get("/api/status", async (c) => c.json({ ...(await loadStatus()), appUrl: appUrlFor(c.req.url) }));
adminApp.get("/api/signins", async (c) => c.json(await loadSignIns()));
/** Verifies the admin password and every seeded PIN against the stored hashes (about 20 ms of CPU each). */
adminApp.get("/api/signins/check", async (c) => c.json(await checkSignIns()));
adminApp.get("/api/floors", async (c) => c.json(await loadFloorDrawings()));
adminApp.get("/api/tables/:name", async (c) => {
	const name = c.req.param("name");
	if (!isViewName(name)) fail("NOT_FOUND", undefined, `No such table. Tables: ${VIEW_NAMES.join(", ")}.`);
	return c.json(await loadView(name));
});

// ───────────── resets ─────────────

const RESETS: Record<string, () => Promise<ResetResult>> = {
	all: () => seed.resetAll(),
	work: () => seed.resetWorkData(),
	staff: () => seed.resetStaffAndPins(),
	access: () => seed.clearAccessData(),
};
const RESET_TITLES: Record<string, string> = {
	all: "The whole demo is back to its starting state.",
	work: "Jobs, assignments, notes and events are back to the starting state.",
	staff: "Staff are back to the seeded people and PINs.",
	access: "All phones, sessions, requests and codes are cleared.",
};

adminApp.post("/api/reset/:scope", async (c) => {
	const scope = c.req.param("scope");
	const run = Object.hasOwn(RESETS, scope) ? RESETS[scope] : undefined;
	if (!run) fail("NOT_FOUND", undefined, "No such reset.");
	const result = await run();
	return c.json({ message: RESET_TITLES[scope]!, counts: result.counts, rowsWritten: result.rowsWritten, durationMs: result.durationMs } satisfies ActionResult);
});

/** "Clear users": remove everyone who was added during the demo; seeded people keep their state. */
adminApp.post("/api/staff/clear-added", async (c) => c.json(await clearAddedStaff()));

// ───────────── per-row actions ─────────────

adminApp.post("/api/staff/:id/remove", async (c) => c.json(await clearAddedStaff(c.req.param("id"))));
adminApp.post("/api/staff/:id/unlock", async (c) => c.json(await unlockStaff(c.req.param("id"))));
adminApp.post("/api/staff/:id/reset-pin", async (c) => c.json(await resetPin(c.req.param("id"))));

const RevokeBody = z.object({ propertyId: z.string().min(1).optional() });
adminApp.post("/api/installations/:id/revoke", async (c) => {
	const body = RevokeBody.parse(await c.req.json().catch(() => ({})));
	return c.json(await revokePhone(c.req.param("id"), body.propertyId));
});
adminApp.post("/api/requests/:id/cancel", async (c) => c.json(await cancelRequest(c.req.param("id"))));
adminApp.post("/api/sessions/:ref/end", async (c) => c.json(await endSession(c.req.param("ref"))));
