/**
 * The demo's ONE relational database: SQLite inside a single Durable Object.
 *
 * It used to be D1. D1's free plan allows 100,000 written rows a day for the whole ACCOUNT; a day
 * of browser checks used that up (2026-12-28), after which nothing could be bound, approved or
 * reset until midnight UTC, here and in every other project of the account. A Durable Object's
 * SQLite has its own allowance and no network hop per statement, and a batch is a real
 * transaction. The Worker talks to it through lib/db.ts, which gives the rest of the code the
 * same client interface as before (prepare / bind / all / run / raw / batch), so Drizzle and the
 * hand-written SQL are unchanged.
 *
 * The schema is the Drizzle migrations in apps/api/migrations, bundled as text and applied here
 * when the object starts (each file once, recorded in _migrations).
 */
/// <reference types="vite/client" />
import { DurableObject, RpcTarget } from "cloudflare:workers";

/** Every migration file, in name order. Vite inlines the text at build time. */
const MIGRATIONS = Object.entries(import.meta.glob<string>("../../migrations/*.sql", { query: "?raw", import: "default", eager: true }))
	.map(([path, sql]) => ({ name: path.slice(path.lastIndexOf("/") + 1), sql }))
	.sort((a, b) => a.name.localeCompare(b.name));

export interface SqlStatement {
	sql: string;
	params: unknown[];
}
/** What one statement did. Rows are arrays in column order, so joins with equal column names survive. */
export interface SqlOutcome {
	columns: string[];
	rows: unknown[][];
	rowsRead: number;
	rowsWritten: number;
	/** Rows inserted, updated or deleted (SQLite's changes()); 0 for a statement that wrote nothing. */
	changes: number;
}

/** How long one answer about "are changes accepted" is good for when nothing else has been written. */
const WRITE_PROBE_TTL_MS = 60_000;

export class DatabaseDO extends DurableObject<Env> {
	/** The last thing known about writing: a real write that worked, a write that was refused, or a probe. */
	private lastWrite: { at: number; error?: string } | undefined;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.migrate();
	}

	private migrate(): void {
		const sql = this.ctx.storage.sql;
		sql.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
		const done = new Set(sql.exec<{ name: string }>("SELECT name FROM _migrations").toArray().map((row) => row.name));
		for (const migration of MIGRATIONS) {
			if (done.has(migration.name)) continue;
			this.ctx.storage.transactionSync(() => {
				// Drizzle separates statements with a "--> statement-breakpoint" comment; SQLite skips it.
				sql.exec(migration.sql);
				sql.exec("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)", migration.name, Date.now());
			});
		}
	}

	/**
	 * One connection for a whole Worker request. Every call on the returned object belongs to the
	 * RPC session that opened it, and Cloudflare counts a session, not each call, as one request to
	 * the object (the free plan allows 100,000 a day). A request that runs five statements costs one.
	 */
	open(): DatabaseSession {
		return new DatabaseSession(this);
	}

	/**
	 * Run statements in order. With `atomic` they are one transaction: if any fails, none is kept.
	 * A failing statement throws its SQLite message to the caller.
	 */
	query(statements: SqlStatement[], atomic: boolean): SqlOutcome[] {
		try {
			const outcomes = atomic && statements.length > 1 ? this.ctx.storage.transactionSync(() => statements.map((s) => this.one(s))) : statements.map((s) => this.one(s));
			if (outcomes.some((o) => o.rowsWritten > 0)) this.lastWrite = { at: Date.now() };
			return outcomes;
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			// A refusal to store (not a mistake in a statement) is what health and the console must show at once.
			if (looksLikeStorageRefusal(text)) this.lastWrite = { at: Date.now(), error: text };
			throw error;
		}
	}

	private one(statement: SqlStatement): SqlOutcome {
		const sql = this.ctx.storage.sql;
		const cursor = sql.exec(statement.sql, ...(statement.params as SqlStorageValue[]));
		const columns = cursor.columnNames;
		const rows = [...cursor.raw()] as unknown[][];
		const rowsWritten = cursor.rowsWritten;
		const changes = rowsWritten > 0 ? Number(sql.exec<{ n: number }>("SELECT changes() AS n").one().n) : 0;
		return { columns, rows, rowsRead: cursor.rowsRead, rowsWritten, changes };
	}

	/**
	 * Are changes accepted right now? Because every statement of every isolate comes through this
	 * one object, there is one answer for both sites: the outcome of the latest real write when
	 * there was one in the last minute, otherwise a test change (one hotel's sort order set to
	 * itself: a real write of one row that changes nothing; with no hotels, a row in _migrations).
	 */
	writable(): { ok: true } | { ok: false; error: string } {
		const fresh = this.lastWrite && Date.now() - this.lastWrite.at < WRITE_PROBE_TTL_MS;
		// a refusal is checked again every time: it must not outlive its cause, nor hide behind a cached success
		if (!fresh || this.lastWrite?.error !== undefined) {
			try {
				const sql = this.ctx.storage.sql;
				const cursor = sql.exec("UPDATE properties SET sort_order = sort_order WHERE id = (SELECT min(id) FROM properties)");
				cursor.toArray();
				if (cursor.rowsWritten === 0) sql.exec("UPDATE _migrations SET applied_at = applied_at WHERE name = (SELECT min(name) FROM _migrations)").toArray();
				this.lastWrite = { at: Date.now() };
			} catch (error) {
				this.lastWrite = { at: Date.now(), error: error instanceof Error ? error.message : String(error) };
			}
		}
		return this.lastWrite?.error === undefined ? { ok: true } : { ok: false, error: this.lastWrite.error };
	}
}

/** What `open()` hands out: the same two methods, reached through one RPC session. */
export class DatabaseSession extends RpcTarget {
	readonly #database: DatabaseDO;
	constructor(database: DatabaseDO) {
		super();
		this.#database = database;
	}
	query(statements: SqlStatement[], atomic: boolean): SqlOutcome[] {
		return this.#database.query(statements, atomic);
	}
	writable(): { ok: true } | { ok: false; error: string } {
		return this.#database.writable();
	}
}

/** Kept here as well as in lib/errors.ts so the object does not import the Worker's error module. */
function looksLikeStorageRefusal(text: string): boolean {
	return !/constraint|syntax|no such (table|column)|SQLITE_ERROR|SQLITE_MISMATCH/i.test(text) && /exceeded|limit|quota|full|read.?only|storage/i.test(text);
}
