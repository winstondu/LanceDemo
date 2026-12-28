/**
 * The demo admin console: everything served on the admin hostname. OWNER: admin-site.
 *
 * Reached at https://lance-admin.winstondu.com in production and at
 * http://lance-admin.localhost:<port>/ locally (see docs/DEV.md). Protected by the
 * ADMIN_CONSOLE_PASSWORD secret ("winstonlance" in the demo).
 */
import { ADMIN_HOST, APP_HOST, DEMO_ADMIN } from "@lance/shared";
import { Hono } from "hono";
import type { AppEnv } from "../lib/auth";
import { errorResponse } from "../lib/errors";

export const adminApp = new Hono<AppEnv>();

adminApp.onError((error, c) => errorResponse(c, error));

adminApp.get("/", (c) =>
	c.html(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Lance demo admin</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#111}code{background:#f1f1f1;padding:.1em .3em;border-radius:4px}</style></head>
<body>
<h1>Lance demo admin</h1>
<p>This is the placeholder for the demo admin console on <code>${ADMIN_HOST}</code>. The admin-site workstream replaces it.</p>
<p>App: <a href="https://${APP_HOST}">${APP_HOST}</a> · app admin sign-in: <code>${DEMO_ADMIN.username}</code></p>
</body></html>`),
);
