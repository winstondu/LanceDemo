import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const apiDir = path.join(root, "apps/api");
export const mobileDir = path.join(root, "apps/mobile");
export const D1_DATABASE_ID = "bb6dac91-d9a9-4027-bf6c-19e4f90cc006";
export const bin = (name) => path.join(root, "node_modules/.bin", name);

/** The account id is in the environment under a misspelt name; cf wants CLOUDFLARE_ACCOUNT_ID. */
export function cloudflareEnv() {
	const env = { ...process.env };
	if (!env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_ACCOUNTID) env.CLOUDFLARE_ACCOUNT_ID = env.CLOUDFLARE_ACCOUNTID;
	return env;
}

/** Run a command, inheriting stdio. Rejects on a non-zero exit. */
export function run(command, args, options = {}) {
	return new Promise((resolve, reject) => {
		console.log(`\n$ ${path.basename(command)} ${args.join(" ")}`);
		const child = spawn(command, args, { stdio: "inherit", ...options });
		child.on("error", reject);
		child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${path.basename(command)} exited with ${code}`))));
	});
}

export function flag(name) {
	return process.argv.includes(`--${name}`);
}
export function option(name, fallback) {
	const prefix = `--${name}=`;
	const hit = process.argv.find((a) => a.startsWith(prefix));
	return hit ? hit.slice(prefix.length) : fallback;
}
export { existsSync };
