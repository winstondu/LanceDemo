#!/usr/bin/env node
/**
 * Run the whole stack locally on ONE origin: the Worker (API, Durable Objects, local D1) serving
 * the exported Expo app, with a freshly migrated local database.
 *
 *   npm run dev                      http://localhost:8787  (admin console: http://lance-admin.localhost:8787)
 *   npm run dev -- --keep            keep the local database from the last run
 *   npm run dev -- --no-web          do not export the app first (reuse LANCE_WEB_DIST as it is)
 *   npm run dev -- --hot             also start Expo's dev server (fast refresh) on LANCE_EXPO_PORT, pointed at
 *                                    this Worker's API. Open THAT port while editing screens; the API allows
 *                                    localhost origins for this. The one-origin app on LANCE_PORT is not rebuilt.
 *
 * Environment (give each parallel stack its own values):
 *   LANCE_PORT       port of the Worker            (default 8787)
 *   LANCE_STATE_DIR  local D1 / Durable Object data (default apps/api/.cloudflare/state-dev)
 *   LANCE_WEB_DIST   web export directory          (default apps/mobile/dist)
 *   LANCE_EXPO_PORT  port of Expo's dev server with --hot (default LANCE_PORT + 1)
 */
import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { apiDir, bin, cloudflareEnv, D1_DATABASE_ID, existsSync, flag, mobileDir, run } from "./lib.mjs";

const port = Number(process.env.LANCE_PORT ?? 8787);
const stateDir = path.resolve(process.env.LANCE_STATE_DIR ?? path.join(apiDir, ".cloudflare/state-dev"));
const webDist = path.resolve(mobileDir, process.env.LANCE_WEB_DIST ?? "dist");
const hot = flag("hot");
const expoPort = Number(process.env.LANCE_EXPO_PORT ?? port + 1);

// Local secrets for the Worker.
const devVars = path.join(apiDir, ".dev.vars");
if (!existsSync(devVars)) copyFileSync(path.join(apiDir, ".dev.vars.example"), devVars);

// A fresh database, migrated.
if (!flag("keep")) rmSync(stateDir, { recursive: true, force: true });
mkdirSync(stateDir, { recursive: true });
const env = { ...cloudflareEnv(), LANCE_STATE_DIR: stateDir, LANCE_WEB_DIST: webDist, CI: "1" };
await run(bin("cf"), ["d1", "migrations", "apply", D1_DATABASE_ID, "--local", "--persist-to", stateDir], { cwd: apiDir, env });

// The app shell.
const children = [];
if (hot) {
	children.push(
		spawn(bin("expo"), ["start", "--web", "--port", String(expoPort)], {
			cwd: mobileDir,
			stdio: "inherit",
			detached: true,
			env: { ...process.env, BROWSER: "none", EXPO_NO_TELEMETRY: "1", EXPO_PUBLIC_API_URL: `http://localhost:${port}` },
		}),
	);
	console.log(`\nExpo dev server (fast refresh): http://localhost:${expoPort}`);
}
if (!flag("no-web") && !(hot && existsSync(path.join(webDist, "index.html")))) {
	await run(process.execPath, [path.join(import.meta.dirname, "build-web.mjs")], { env: { ...process.env, LANCE_WEB_DIST: webDist } });
} else {
	mkdirSync(webDist, { recursive: true });
}

// --bypass-lock: several stacks (one per workstream, each with its own port and state) may run from this checkout.
console.log(`\nLance is starting on http://localhost:${port}  ·  admin console: http://lance-admin.localhost:${port}\n`);
const worker = spawn(bin("cf"), ["dev", "--port", String(port), "--strictPort", "--bypass-lock"], { cwd: apiDir, stdio: "inherit", env, detached: true });
children.push(worker);
// Each child leads its own process group (detached), so stopping this script stops the whole tree
// (cf → vite → workerd), and nothing else.
const stop = () => {
	for (const child of children) {
		try {
			process.kill(-child.pid, "SIGTERM");
		} catch {
			// already gone
		}
	}
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
worker.on("exit", (code) => {
	stop();
	process.exit(code ?? 0);
});
