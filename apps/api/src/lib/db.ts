import { AsyncLocalStorage } from "node:async_hooks";
import { exports } from "cloudflare:workers";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { schema } from "../db/schema";
import type { SqlOutcome, SqlStatement } from "../do/database-do";

/**
 * The database is SQLite inside one Durable Object (do/database-do.ts says why it is not D1).
 * This file is its client. It has the shape of D1's client (prepare / bind / first / all / run /
 * raw / batch, results with `meta.changes` and `meta.rows_written`) because Drizzle's D1 driver
 * and the hand-written SQL were written against that; nothing here talks to D1.
 *
 * Each call is one round trip to the object. A batch is one round trip and one transaction.
 * All calls made while handling one Worker request share one RPC session (`withDatabaseSession`,
 * set up in src/index.ts), because a session counts as ONE request to the object, however many
 * statements it carries, and the free plan allows 100,000 such requests a day.
 */
export type Db = DrizzleD1Database<typeof schema>;

const DATABASE_NAME = "main";
function database() {
	return exports.DatabaseDO.getByName(DATABASE_NAME);
}

const scope = new AsyncLocalStorage<{ session?: ReturnType<ReturnType<typeof database>["open"]> }>();
/** Run `fn` (the handling of one request) with one database session for everything inside it. */
export async function withDatabaseSession<T>(fn: () => T | Promise<T>): Promise<T> {
	const store: { session?: ReturnType<ReturnType<typeof database>["open"]> } = {};
	try {
		return await scope.run(store, fn);
	} finally {
		// Tell the object the session is over. Anything still running for this request (there is
		// nothing today) would open a new one.
		const session = store.session;
		store.session = undefined;
		(session as Disposable | undefined)?.[Symbol.dispose]();
	}
}
/** The session of the request being handled; outside one (inside another Durable Object), the object itself. */
function connection() {
	const store = scope.getStore();
	if (!store) return database();
	// not awaited: calls are sent along with the one that opens the session
	return (store.session ??= database().open());
}

/**
 * Calls of one request go to the object one after another, never side by side. Concurrent calls on
 * one session (a `Promise.all` of queries) failed about 1 time in 25 in production with "Network
 * connection lost"; the object runs statements one at a time anyway, so nothing is lost by queueing.
 */
const tails = new WeakMap<object, Promise<unknown>>();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
	const store = scope.getStore();
	if (!store) return run();
	const result = (tails.get(store) ?? Promise.resolve()).then(run, run);
	tails.set(store, result.catch(() => undefined));
	return result;
}

const CONNECTION_LOST = /network connection lost|internal error in durable object|durable object reset/i;
const READ_ONLY = /^\s*select\b/i;

async function send(statements: SqlStatement[], atomic: boolean): Promise<SqlOutcome[]> {
	return inTurn(async () => {
		try {
			return (await connection().query(statements, atomic)) as SqlOutcome[];
		} catch (error) {
			// A lost connection says nothing about whether the statements ran, so only reads are sent
			// again, once, on a new session. Writes are left to the caller's own retry rules (requestId).
			const text = error instanceof Error ? error.message : String(error);
			if (!CONNECTION_LOST.test(text) || !statements.every((s) => READ_ONLY.test(s.sql))) throw error;
			const store = scope.getStore();
			if (store) store.session = undefined;
			return (await connection().query(statements, atomic)) as SqlOutcome[];
		}
	});
}

function toResult<T>(outcome: SqlOutcome): D1Result<T> {
	const results = outcome.rows.map((row) => {
		const object: Record<string, unknown> = {};
		// like D1: with two columns of one name the first keeps its place and its value
		outcome.columns.forEach((name, index) => {
			if (!(name in object)) object[name] = row[index];
		});
		return object as T;
	});
	return {
		success: true,
		results,
		meta: {
			changes: outcome.changes,
			rows_read: outcome.rowsRead,
			rows_written: outcome.rowsWritten,
			changed_db: outcome.rowsWritten > 0,
			duration: 0,
			last_row_id: 0,
			size_after: 0,
			served_by: "durable-object",
		},
	} as D1Result<T>;
}

/** SQLite takes null, numbers, text and bytes. `undefined` is a mistake in the caller, as it is in D1. */
function toParam(value: unknown, index: number): unknown {
	if (value === undefined) throw new TypeError(`Parameter ${index + 1} is undefined; bind null instead.`);
	if (typeof value === "boolean") return value ? 1 : 0;
	if (typeof value === "bigint") return Number(value);
	return value;
}

class Statement {
	constructor(
		readonly sql: string,
		readonly params: unknown[] = [],
	) {}
	bind(...values: unknown[]): Statement {
		return new Statement(this.sql, values.map(toParam));
	}
	async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
		const [outcome] = await send([this.plain()], false);
		return toResult<T>(outcome!);
	}
	run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
		return this.all<T>();
	}
	async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
		const row = (await this.all<Record<string, unknown>>()).results[0];
		if (row === undefined) return null;
		return (column === undefined ? row : (row[column] ?? null)) as T | null;
	}
	async raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]> {
		const [outcome] = await send([this.plain()], false);
		return (options?.columnNames ? [outcome!.columns, ...outcome!.rows] : outcome!.rows) as T[];
	}
	plain(): SqlStatement {
		return { sql: this.sql, params: this.params };
	}
}

class Client {
	prepare(sql: string): Statement {
		return new Statement(sql);
	}
	/** All statements in one transaction: if one fails, none is kept. */
	async batch<T = Record<string, unknown>>(statements: Statement[]): Promise<D1Result<T>[]> {
		if (statements.length === 0) return [];
		return (await send(statements.map((s) => s.plain()), true)).map((outcome) => toResult<T>(outcome));
	}
}

let client: D1Database | undefined;
/** Raw SQL, for statements Drizzle makes awkward (bulk writes from JSON, sqlite_master, guarded batches). */
export function rawDb(): D1Database {
	client ??= new Client() as unknown as D1Database;
	return client;
}

let instance: Db | undefined;
/** The Drizzle client. Use `db().batch([...])` for writes that must be atomic. */
export function db(): Db {
	instance ??= drizzle(rawDb(), { schema });
	return instance;
}

/**
 * Does the database accept changes right now? On the free plan storage has a daily allowance of
 * written rows; when it is used up, changes are refused until midnight UTC. The database object
 * answers from its latest real write, or makes a test change that changes nothing (at most one
 * written row a minute). It is one object for both sites, so the app's /api/health and the admin
 * console's Status always agree. Throws the database's error when changes are refused.
 */
export async function assertWritable(): Promise<void> {
	const answer = await connection().writable();
	if (!answer.ok) throw new StorageRefused(answer.error);
}

/** The database said no to a change (as opposed to a mistake in a statement). */
export class StorageRefused extends Error {
	constructor(detail: string) {
		super(`The database refused a change: ${detail}`);
		this.name = "StorageRefused";
	}
}

/**
 * At most 100 bound parameters per statement. Split rows for a multi-row insert:
 *   for (const part of chunkRows(rows, columnCount)) await db().insert(table).values(part)
 */
export function chunkRows<T>(rows: readonly T[], columnsPerRow: number): T[][] {
	const size = Math.max(1, Math.floor(100 / Math.max(1, columnsPerRow)));
	const out: T[][] = [];
	for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
	return out;
}
