#!/usr/bin/env node
/**
 * One command for the browser checks.
 *
 *   npm run e2e                         start a fresh seeded stack (npm run dev), run every suite, stop the stack
 *   npm run e2e -- --only=story,smoke   some suites: smoke, story, access, work, map, admin, tabs
 *   npm run e2e -- --serve              start the fresh seeded stack and leave it running for manual testing
 *   LANCE_URL=https://lance.winstondu.com LANCE_ADMIN_URL=https://lance-admin.winstondu.com npm run e2e -- --only=smoke
 *                                       run against a stack that is already up (nothing is started)
 *
 * LANCE_PORT (default 8787), LANCE_STATE_DIR and LANCE_WEB_DIST select the local stack, as for `npm run dev`.
 * Every suite except smoke RESETS THE DEMO DATA of its target. The admin suite only presses the
 * reset buttons on a local stack (or with LANCE_ALLOW_RESET=1).
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { flag, option, root } from "./lib.mjs";

const SUITES = {
	smoke: "e2e/smoke.cjs",
	story: "e2e/story.cjs",
	access: "e2e/access/access.cjs",
	work: "e2e/work/work.cjs",
	map: "e2e/map/live.cjs",
	admin: "e2e/admin/console.cjs",
	tabs: "e2e/tabs/tabs.cjs",
};
const only = option("only", Object.keys(SUITES).join(",")).split(",").filter(Boolean);
for (const name of only) if (!SUITES[name]) throw new Error(`Unknown suite "${name}". Suites: ${Object.keys(SUITES).join(", ")}`);

const port = Number(process.env.LANCE_PORT ?? 8787);
const external = Boolean(process.env.LANCE_URL);
const appUrl = (process.env.LANCE_URL ?? `http://127.0.0.1:${port}`).replace(/\/$/, "");
const adminUrl = (process.env.LANCE_ADMIN_URL ?? `http://lance-admin.localhost:${port}`).replace(/\/$/, "");

let stack = null;
const stopStack = () => {
	if (!stack) return;
	try {
		process.kill(-stack.pid, "SIGTERM");
	} catch {
		// already gone
	}
	stack = null;
};
process.on("SIGINT", () => (stopStack(), process.exit(130)));
process.on("SIGTERM", () => (stopStack(), process.exit(143)));

async function healthy() {
	try {
		const res = await fetch(`${appUrl}/api/health`, { signal: AbortSignal.timeout(3000) });
		return res.ok && (await res.json()).seeded === true;
	} catch {
		return false;
	}
}

if (!external) {
	if (await healthy()) throw new Error(`Something already answers on ${appUrl}. Stop it, or choose another LANCE_PORT.`);
	console.log(`Starting a fresh seeded stack on ${appUrl} …`);
	stack = spawn(process.execPath, [path.join(root, "scripts/dev.mjs")], { cwd: root, stdio: ["ignore", "inherit", "inherit"], detached: true, env: { ...process.env, LANCE_PORT: String(port) } });
	stack.on("exit", (code) => {
		if (stack) {
			console.error(`The stack stopped unexpectedly (exit ${code}).`);
			process.exit(1);
		}
	});
	const deadline = Date.now() + 240_000;
	while (!(await healthy())) {
		if (Date.now() > deadline) {
			stopStack();
			throw new Error("The stack did not become healthy within 4 minutes.");
		}
		await new Promise((r) => setTimeout(r, 1000));
	}
}
console.log(`\napp:           ${appUrl}\nadmin console: ${adminUrl}   (password: winstonlance)\n`);

if (flag("serve")) {
	console.log("Left running for manual testing. Ctrl-C (or kill this process) stops it.");
	await new Promise(() => {});
}

const results = [];
for (const name of only) {
	console.log(`\n━━ ${name} ━━`);
	const env = { ...process.env, LANCE_URL: appUrl, LANCE_ADMIN_URL: adminUrl };
	if (!external && env.LANCE_ALLOW_RESET === undefined) env.LANCE_ALLOW_RESET = "1";
	const code = await new Promise((resolve) => spawn(process.execPath, [path.join(root, SUITES[name])], { cwd: root, stdio: "inherit", env }).on("exit", resolve));
	results.push([name, code]);
}
stopStack();
console.log("\n" + results.map(([name, code]) => `${code === 0 ? "pass" : "FAIL"}  ${name}`).join("\n"));
process.exit(results.every(([, code]) => code === 0) ? 0 : 1);
