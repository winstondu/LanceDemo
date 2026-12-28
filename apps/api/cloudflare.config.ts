import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

/**
 * One Worker, two hostnames (routed in src/index.ts):
 *   lance.winstondu.com        the Expo web app (static assets) + /api/*
 *   lance-admin.winstondu.com  the demo admin console
 *
 * Static assets are the Expo web export. They are not configured here: vite.config.ts
 * points Vite's publicDir at it (LANCE_WEB_DIST, default ../mobile/dist).
 * Secrets (HASH_SECRET, ADMIN_CONSOLE_PASSWORD) are set with `cf workers secrets update`;
 * locally they come from .dev.vars (see docs/DEV.md).
 */
export default defineConfig({
	worker: {
		name: "lance-demo",
		compatibilityDate: "2026-12-17",
		entrypoint,
		domains: ["lance.winstondu.com", "lance-admin.winstondu.com"],
		assets: {
			// Every request runs the Worker first so it can route by hostname; the app host
			// then falls through to env.ASSETS, which serves index.html for unknown paths.
			runWorkerFirst: true,
			notFoundHandling: "single-page-application",
		},
		observability: {
			enabled: true,
			logs: { enabled: true },
		},
		env: {
			DB: bindings.d1({ id: "bb6dac91-d9a9-4027-bf6c-19e4f90cc006", name: "lance-demo" }),
			ASSETS: bindings.assets(),
			HASH_SECRET: bindings.secret(),
			ADMIN_CONSOLE_PASSWORD: bindings.secret(),
			// Version id and upload time of the deployed Worker, shown in the admin console.
			CF_VERSION: bindings.versionMetadata(),
			// "1": load the mock hotels on the first API request when the database is empty. Tests set "0".
			AUTO_SEED: bindings.text("1"),
		},
		exports: {
			PropertyDO: exports.durableObject({ storage: "sqlite" }),
			AccessRequestDO: exports.durableObject({ storage: "sqlite" }),
		},
	},
});
