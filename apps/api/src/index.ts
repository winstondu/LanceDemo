/**
 * OWNER: foundation. The Worker entry: routes by hostname.
 *
 *   admin host (lance-admin.winstondu.com, or any host whose first label is "lance-admin",
 *   e.g. lance-admin.localhost:8787)            → the admin console (src/admin)
 *   anything else                               → the app: /api/* and static assets (src/app.ts)
 *
 * Locally the admin console can also be reached without DNS tricks by sending the header
 * `X-Lance-Host: admin` (curl) — see docs/DEV.md.
 */
import { ADMIN_HOST } from "@lance/shared";
import { adminApp } from "./admin/index";
import { app } from "./app";
import { withDatabaseSession } from "./lib/db";

export { AccessRequestDO } from "./do/access-request-do";
export { DatabaseDO } from "./do/database-do";
export { PropertyDO } from "./do/property-do";

export function isAdminHost(request: Request): boolean {
	const hostname = new URL(request.url).hostname.toLowerCase();
	if (hostname === ADMIN_HOST || hostname.split(".")[0] === "lance-admin") return true;
	const local = hostname === "localhost" || hostname === "127.0.0.1" || hostname.endsWith(".localhost");
	return local && request.headers.get("X-Lance-Host") === "admin";
}

export default {
	fetch(request, env, ctx) {
		// one database session per request (lib/db.ts)
		return withDatabaseSession(() => (isAdminHost(request) ? adminApp.fetch(request, env, ctx) : app.fetch(request, env, ctx)));
	},
} satisfies ExportedHandler<Env>;
