/**
 * Bulk writes for the seed. OWNER: seed stream.
 *
 * D1 allows 100 bound parameters per statement, so a multi-row INSERT of a wide table needs many
 * statements. The seed instead passes ALL rows of a table as one JSON parameter and lets SQLite
 * unpack it:
 *
 *   INSERT INTO jobs (id, room_id, …) SELECT json_extract(value, '$.id'), … FROM json_each(?1)
 *
 * One statement and one parameter per table, whatever the row count, so a whole reset is a single
 * atomic D1 batch of about 35 statements.
 */
import { getTableColumns, getTableName } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { d1 } from "../lib/db";

type Mode = "insert" | "replace" | { upsertOn: string[] };

/**
 * A statement that writes `rows` (Drizzle insert shape, camelCase keys) to `table`.
 * JSON and boolean columns go through the column's own driver mapping, exactly as Drizzle would write them.
 * Returns null for no rows.
 */
export function writeRows<T extends SQLiteTable>(table: T, rows: ReadonlyArray<T["$inferInsert"]>, mode: Mode = "insert"): D1PreparedStatement | null {
	if (rows.length === 0) return null;
	const columns = Object.entries(getTableColumns(table)) as Array<[string, SQLiteColumn]>;
	const payload = rows.map((row) => {
		const out: Record<string, unknown> = {};
		for (const [key, column] of columns) {
			const value = (row as Record<string, unknown>)[key];
			if (value === undefined || value === null) out[column.name] = value === undefined && column.hasDefault && column.default !== undefined ? column.mapToDriverValue(column.default) : null;
			else out[column.name] = column.mapToDriverValue(value);
		}
		return out;
	});
	const names = columns.map(([, column]) => column.name);
	const head = mode === "replace" ? "INSERT OR REPLACE" : "INSERT";
	let sql = `${head} INTO ${getTableName(table)} (${names.join(", ")}) SELECT ${names.map((n) => `json_extract(value, '$.${n}')`).join(", ")} FROM json_each(?1)`;
	if (typeof mode === "object") {
		const keys = new Set(mode.upsertOn);
		// "WHERE true" keeps SQLite from reading ON CONFLICT as part of a join
		sql += ` WHERE true ON CONFLICT(${mode.upsertOn.join(", ")}) DO UPDATE SET ${names.filter((n) => !keys.has(n)).map((n) => `${n} = excluded.${n}`).join(", ")}`;
	}
	return d1().prepare(sql).bind(JSON.stringify(payload));
}

export function run(sql: string, ...params: unknown[]): D1PreparedStatement {
	const statement = d1().prepare(sql);
	return params.length > 0 ? statement.bind(...params) : statement;
}

/** Run the statements as ONE atomic batch (nulls are skipped). */
export async function batch(statements: Array<D1PreparedStatement | null>): Promise<void> {
	const list = statements.filter((s): s is D1PreparedStatement => s !== null);
	if (list.length > 0) await d1().batch(list);
}
