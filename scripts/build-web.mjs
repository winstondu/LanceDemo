#!/usr/bin/env node
/**
 * Export the Expo app for the web (single-page output).
 *
 *   npm run build:web                 → apps/mobile/dist
 *   LANCE_WEB_DIST=/some/dir npm run build:web
 *
 * Give each concurrent build its own LANCE_WEB_DIST. The export goes to a staging directory first
 * and is then synced into place, so a running `npm run dev` (which watches the directory) picks up
 * the new files without a restart.
 */
import { cpSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { bin, mobileDir, run } from "./lib.mjs";

const out = path.resolve(mobileDir, process.env.LANCE_WEB_DIST ?? "dist");
const staging = `${out}.staging`;
rmSync(staging, { recursive: true, force: true });
await run(bin("expo"), ["export", "--platform", "web", "--output-dir", staging], {
	cwd: mobileDir,
	env: { ...process.env, CI: "1", EXPO_NO_TELEMETRY: "1" },
});

const list = (dir, base = dir) =>
	readdirSync(dir).flatMap((name) => {
		const full = path.join(dir, name);
		return statSync(full).isDirectory() ? list(full, base) : [path.relative(base, full)];
	});
mkdirSync(out, { recursive: true });
const fresh = new Set(list(staging));
cpSync(staging, out, { recursive: true, force: true });
for (const file of list(out)) if (!fresh.has(file)) rmSync(path.join(out, file), { force: true });
rmSync(staging, { recursive: true, force: true });
console.log(`\nWeb export ready in ${out} (${fresh.size} files)`);
