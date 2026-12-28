import { env } from "cloudflare:workers";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { schema } from "../db/schema";

export type Db = DrizzleD1Database<typeof schema>;

let instance: Db | undefined;
/** The Drizzle client for D1. Use `db().batch([...])` for writes that must be atomic. */
export function db(): Db {
	instance ??= drizzle(env.DB, { schema });
	return instance;
}

/** Raw D1, for statements Drizzle makes awkward (bulk deletes, PRAGMA, sqlite_master). */
export function d1(): D1Database {
	return env.DB;
}

/**
 * Does D1 accept changes right now? Reads can work while changes are refused: on the free plan D1
 * refuses every UPDATE and DELETE that changes a row once the account's daily row-write limit is
 * used up, until midnight UTC. (Seen on the deployed demo on 2026-12-28. A statement that matches
 * no row is still accepted then, and so, oddly, is a plain INSERT, so neither can be the probe.)
 *
 * The probe sets one hotel's sort order to itself: a real change to the database that changes
 * nothing, at the price of one written row. Because /api/health is public and each probe counts
 * against that same limit, the answer is kept for a minute per isolate. Throws the database's
 * error when changes are refused; with no hotels loaded there is nothing to probe and it passes.
 */
const WRITE_PROBE_TTL_MS = 60_000;
let writeProbe: { at: number; error?: unknown } | undefined;
export async function assertWritable(): Promise<void> {
	if (!writeProbe || Date.now() - writeProbe.at >= WRITE_PROBE_TTL_MS) {
		try {
			await d1().prepare("UPDATE properties SET sort_order = sort_order WHERE id = (SELECT min(id) FROM properties)").run();
			writeProbe = { at: Date.now() };
		} catch (error) {
			writeProbe = { at: Date.now(), error };
		}
	}
	if (writeProbe.error !== undefined) throw writeProbe.error;
}

/**
 * D1 allows at most 100 bound parameters per statement. Split rows for a multi-row insert:
 *   for (const part of chunkRows(rows, columnCount)) await db().insert(table).values(part)
 */
export function chunkRows<T>(rows: readonly T[], columnsPerRow: number): T[][] {
	const size = Math.max(1, Math.floor(100 / Math.max(1, columnsPerRow)));
	const out: T[][] = [];
	for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
	return out;
}
