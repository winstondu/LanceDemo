import path from "node:path";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

/**
 * LANCE_WEB_DIST  directory with the Expo web export, served as the Worker's static assets
 *                 (default ../mobile/dist). An empty directory is fine for API-only work.
 * LANCE_STATE_DIR where local D1 / Durable Object state lives (default .cloudflare/state).
 * LANCE_INSPECTOR_PORT  enable the workerd debugger on this port (default: off).
 */
const webDist = path.resolve(import.meta.dirname, process.env.LANCE_WEB_DIST ?? "../mobile/dist");
const stateDir = process.env.LANCE_STATE_DIR;

export default defineConfig({
	publicDir: webDist,
	// parallel dev servers must not share a dependency cache
	...(stateDir ? { cacheDir: path.resolve(stateDir, ".vite") } : {}),
	plugins: [
		cloudflare({
			...(stateDir ? { persistState: { path: path.resolve(stateDir) } } : {}),
			// The debugger port is off unless asked for, so parallel dev servers never fight over 9229.
			inspectorPort: process.env.LANCE_INSPECTOR_PORT ? Number(process.env.LANCE_INSPECTOR_PORT) : false,
		}),
	],
	server: {
		// lance-admin.localhost reaches the admin console locally
		allowedHosts: [".localhost"],
	},
});
