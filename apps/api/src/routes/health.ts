/** OWNER: foundation. GET /api/health and the PBKDF2 cost probe. */
import { endpoints } from "@lance/shared";
import { Hono } from "hono";
import { env } from "cloudflare:workers";
import type { AppEnv } from "../lib/auth";
import { PBKDF2, pbkdf2, randomBytes, safeEqualStrings, toHex } from "../lib/crypto";
import { assertWritable, d1 } from "../lib/db";
import { STORAGE_MESSAGE, errorText, fail, isStorageRefusal } from "../lib/errors";
import { propertyStub } from "../lib/live";
import { route } from "../lib/route";

export const VERSION = "0.1.0";

export const healthRoutes = new Hono<AppEnv>();

route(healthRoutes, endpoints.health, async () => {
	const d1Check = await timed(async () => {
		const tables = await d1().prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'd1_%'").first<{ n: number }>();
		const seeded = await d1().prepare("SELECT count(*) AS n FROM properties").first<{ n: number }>().catch(() => ({ n: 0 }));
		return { tables: tables?.n ?? 0, seeded: (seeded?.n ?? 0) > 0 };
	});
	const [writeCheck, doCheck] = await Promise.all([timed(assertWritable), timed(() => propertyStub("__health").ping())]);
	// public endpoint: say that changes are refused, not the database's own words
	const writes = { ok: writeCheck.ok, ms: writeCheck.ms, error: writeCheck.ok ? undefined : isStorageRefusal(writeCheck.error ?? "") ? STORAGE_MESSAGE : "The database did not accept a test change." };
	return {
		ok: d1Check.ok && writeCheck.ok && doCheck.ok,
		time: Date.now(),
		version: VERSION,
		d1: { ok: d1Check.ok, ms: d1Check.ms, tables: d1Check.value?.tables, error: d1Check.error },
		writes,
		durableObject: { ok: doCheck.ok, ms: doCheck.ms, error: doCheck.error },
		seeded: d1Check.value?.seeded ?? false,
	};
});

/**
 * GET /api/health/pbkdf2?iterations=100000&where=worker|do&runs=1
 * Protected by the admin console password (header X-Admin-Password). Measures one derivation.
 * Inside a Worker the clock only advances on I/O, so the Worker case is timed around a D1 read
 * before and after; compare with the client-side total as well.
 */
healthRoutes.get("/health/pbkdf2", async (c) => {
	if (!safeEqualStrings(c.req.header("X-Admin-Password") ?? "", env.ADMIN_CONSOLE_PASSWORD ?? "\u0000")) fail("ADMIN_CONSOLE_PASSWORD");
	const iterations = Math.min(2_000_000, Math.max(1, Number(c.req.query("iterations") ?? PBKDF2.iterations)));
	const where = c.req.query("where") === "do" ? "do" : "worker";
	const runs = Math.min(50, Math.max(1, Number(c.req.query("runs") ?? 1)));
	const salt = randomBytes(16);
	await d1().prepare("SELECT 1").first();
	const started = Date.now();
	for (let i = 0; i < runs; i++) {
		if (where === "do") await propertyStub("__hasher_0").pbkdf2Hex("1234", toHex(salt), iterations);
		else await pbkdf2("1234", salt, iterations);
	}
	await d1().prepare("SELECT 1").first();
	const ms = Date.now() - started;
	return c.json({ where, iterations, runs, ms, msPerRun: ms / runs });
});

async function timed<T>(fn: () => Promise<T>): Promise<{ ok: boolean; ms: number; value?: T; error?: string }> {
	const started = Date.now();
	try {
		const value = await fn();
		return { ok: true, ms: Date.now() - started, value };
	} catch (error) {
		return { ok: false, ms: Date.now() - started, error: errorText(error) };
	}
}
