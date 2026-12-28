/**
 * Bulk writes for the seed. OWNER: seed stream.
 *
 * A statement takes at most 100 bound parameters, so a multi-row INSERT of a wide table needs many
 * statements. The seed instead passes ALL rows of a table as one JSON parameter and lets SQLite
 * unpack it:
 *
 *   INSERT INTO jobs (id, room_id, …) SELECT json_extract(value, '$.id'), … FROM json_each(?1)
 *
 * One statement and one parameter per table, whatever the row count, so a whole reset is a single
 * atomic batch of about 35 statements.
 *
 * A reset must also be CHEAP. The free plan allows 100,000 written rows a day for the whole
 * account, counting every index entry, and once that is used up storage refuses writes until midnight
 * UTC. Deleting and re-inserting both hotels cost about 1,500 written rows per reset, which a day
 * of browser checks used up. So a reset now writes only the difference from the seed: rows added
 * since are deleted (deleteOthers), rows that differ are put back and rows that are already right
 * are not touched (writeRows with upsertOn). A reset of an unchanged demo writes a handful of rows.
 */
import { getTableColumns, getTableName } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { rawDb } from "../lib/db";

/**
 * "insert" and "replace" write every row. `{ upsertOn }` writes only what differs: a row that is
 * missing is inserted, a row whose values differ is updated, and a row that is already right is
 * left alone, so it does not count as a written row (storage bills, and on the free plan limits, rows
 * written per day). `keep` names columns that are set on insert but never changed on a row that exists.
 */
type Mode = "insert" | "replace" | { upsertOn: string[]; keep?: string[] };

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
		const fixed = new Set([...mode.upsertOn, ...(mode.keep ?? [])]);
		const changing = names.filter((n) => !fixed.has(n));
		// "WHERE true" keeps SQLite from reading ON CONFLICT as part of a join
		sql += ` WHERE true ON CONFLICT(${mode.upsertOn.join(", ")}) `;
		sql +=
			changing.length === 0
				? "DO NOTHING"
				: `DO UPDATE SET ${changing.map((n) => `${n} = excluded.${n}`).join(", ")} WHERE ${changing.map((n) => `${getTableName(table)}.${n} IS NOT excluded.${n}`).join(" OR ")}`;
	}
	return rawDb().prepare(sql).bind(JSON.stringify(payload));
}

/**
 * A statement that deletes the rows of `table` whose key is not among `rows`: what was added since
 * the seed. Rows that stay are not touched. `key` is the column (or columns) that identify a row.
 */
export function deleteOthers<T extends SQLiteTable>(table: T, rows: ReadonlyArray<T["$inferInsert"]>, key: string[] = ["id"]): D1PreparedStatement {
	const columns = Object.entries(getTableColumns(table)) as Array<[string, SQLiteColumn]>;
	const properties = key.map((name) => columns.find(([, column]) => column.name === name)![0]);
	const keys = rows.map((row) => properties.map((property) => String((row as Record<string, unknown>)[property])).join("\u001f"));
	const expression = key.length === 1 ? key[0]! : key.join(" || char(31) || ");
	return rawDb()
		.prepare(`DELETE FROM ${getTableName(table)} WHERE ${expression} NOT IN (SELECT value FROM json_each(?1))`)
		.bind(JSON.stringify(keys));
}

export function run(sql: string, ...params: unknown[]): D1PreparedStatement {
	const statement = rawDb().prepare(sql);
	return params.length > 0 ? statement.bind(...params) : statement;
}

/** Run the statements as ONE atomic batch (nulls are skipped). Returns the rows counted as written. */
export async function batch(statements: Array<D1PreparedStatement | null>): Promise<number> {
	const list = statements.filter((s): s is D1PreparedStatement => s !== null);
	if (list.length === 0) return 0;
	const results = await rawDb().batch(list);
	return results.reduce((sum, result) => sum + (result.meta?.rows_written ?? 0), 0);
}
