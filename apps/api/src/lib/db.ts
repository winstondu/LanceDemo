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
 * D1 allows at most 100 bound parameters per statement. Split rows for a multi-row insert:
 *   for (const part of chunkRows(rows, columnCount)) await db().insert(table).values(part)
 */
export function chunkRows<T>(rows: readonly T[], columnsPerRow: number): T[][] {
	const size = Math.max(1, Math.floor(100 / Math.max(1, columnsPerRow)));
	const out: T[][] = [];
	for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
	return out;
}
