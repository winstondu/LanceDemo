#!/usr/bin/env node
/**
 * Deploy everything: export the app, apply D1 migrations remotely, deploy the Worker
 * "lance-demo" (lance.winstondu.com + lance-admin.winstondu.com), then check it answers.
 *
 *   npm run deploy
 *   npm run deploy -- --secrets-file=/path/to/secrets.env   also (re)upload HASH_SECRET / ADMIN_CONSOLE_PASSWORD
 *   npm run deploy -- --skip-checks                         skip typecheck and tests
 *
 * Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID (or the misspelt CLOUDFLARE_ACCOUNTID) in the environment.
 */
import path from "node:path";
import { ADMIN_URL, APP_URL } from "./urls.mjs";
import { apiDir, bin, cloudflareEnv, D1_DATABASE_ID, flag, mobileDir, option, root, run } from "./lib.mjs";

const env = { ...cloudflareEnv(), CI: "1", LANCE_WEB_DIST: path.join(mobileDir, "dist") };
if (!env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) {
	console.error("Set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID first.");
	process.exit(1);
}
delete env.LANCE_STATE_DIR;

if (!flag("skip-checks")) {
	await run("npm", ["run", "typecheck"], { cwd: root, env });
	await run("npm", ["test"], { cwd: root, env });
}
await run(process.execPath, [path.join(import.meta.dirname, "build-web.mjs")], { env });
await run(bin("cf"), ["d1", "migrations", "apply", D1_DATABASE_ID], { cwd: apiDir, env });
const secrets = option("secrets-file");
await run(bin("cf"), ["deploy", ...(secrets ? ["--secrets-file", path.resolve(secrets)] : [])], { cwd: apiDir, env });

// Custom domains can take a few seconds to pick up a new version.
let healthy = false;
let health;
for (let attempt = 0; attempt < 10 && !healthy; attempt++) {
	await new Promise((r) => setTimeout(r, attempt === 0 ? 3000 : 5000));
	try {
		health = await (await fetch(`${APP_URL}/api/health`)).json();
		healthy = health.ok === true;
		// The new version answers but the database refuses changes (D1's daily write limit): waiting will not help.
		if (health.writes && health.writes.ok === false && health.d1?.ok && health.durableObject?.ok) break;
	} catch {
		// retry
	}
}
console.log("\nHealth:", JSON.stringify(health));
if (health?.writes?.ok === false) {
	console.error(`\nThe Worker is deployed, but the database is not taking changes: ${health.writes.error}\nSee "Deploying" in docs/DEV.md (D1 free plan: 100,000 row writes a day, restarting at midnight UTC).`);
}
const shell = await fetch(APP_URL).then((r) => r.status).catch(() => 0);
const admin = await fetch(ADMIN_URL).then((r) => r.status).catch(() => 0);
console.log(`${APP_URL} → ${shell}\n${ADMIN_URL} → ${admin}`);
if (!healthy || shell !== 200 || admin === 0 || admin >= 500) {
	console.error("Deploy finished but the checks failed.");
	process.exit(1);
}
console.log("Deployed.");
