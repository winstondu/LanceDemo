/** The database object (src/do/database-do.ts) behind the client in src/lib/db.ts. */
import { TABLES_DELETE_ORDER } from "../src/db/schema";
import { describe, expect, it } from "vitest";
import { assertWritable, rawDb } from "../src/lib/db";
import { isStorageRefusal } from "../src/lib/errors";
import { ADMIN_ORIGIN, call } from "./helpers";

const hotel = (id: string, sortOrder = 0) =>
	rawDb().prepare("INSERT INTO properties (id, name, timezone, demo_now, max_rooms, max_checkouts, max_floors, sort_order) VALUES (?, ?, 'UTC', 0, 1, 1, 1, ?)").bind(id, `Hotel ${id}`, sortOrder);

describe("database object", () => {
	it("has every table of the schema when first used", async () => {
		const names = await rawDb().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").raw<[string]>();
		for (const table of TABLES_DELETE_ORDER) expect(names.map((row) => row[0])).toContain(table);
	});

	it("reports what a statement changed", async () => {
		const inserted = await hotel("p_a").run();
		expect(inserted.meta.changes).toBe(1);
		expect(inserted.meta.rows_written).toBeGreaterThan(0);
		const none = await rawDb().prepare("UPDATE properties SET name = 'x' WHERE id = 'nobody'").run();
		expect(none.meta).toMatchObject({ changes: 0, rows_written: 0 });
		const read = await rawDb().prepare("SELECT id FROM properties").all();
		expect(read.meta.changes).toBe(0);
		expect(await rawDb().prepare("SELECT name FROM properties WHERE id = ?").bind("p_a").first("name")).toBe("Hotel p_a");
		expect(await rawDb().prepare("SELECT name FROM properties WHERE id = ?").bind("nobody").first()).toBeNull();
	});

	it("keeps none of a batch when one statement fails", async () => {
		await expect(rawDb().batch([hotel("p_b"), hotel("p_c"), hotel("p_b")])).rejects.toThrow(/constraint/i);
		const left = await rawDb().prepare("SELECT id FROM properties WHERE id IN ('p_b', 'p_c')").all();
		expect(left.results).toEqual([]);
		// a mistake in a statement is not "the database refuses changes"
		const error = await rawDb().batch([hotel("p_a")]).catch((e: Error) => e.message);
		expect(isStorageRefusal(String(error))).toBe(false);
	});

	it("returns the results of a batch in order, RETURNING included", async () => {
		const [first, second] = await rawDb().batch<{ revision: number }>([hotel("p_d"), rawDb().prepare("UPDATE properties SET revision = revision + 1 WHERE id = 'p_d' RETURNING revision")]);
		expect(first?.meta.changes).toBe(1);
		expect(second?.results).toEqual([{ revision: 1 }]);
	});

	it("gives both sites the same answer about saving changes", async () => {
		await assertWritable();
		const health = await call("GET", "/api/health");
		expect(health.json).toMatchObject({ ok: true, database: { ok: true }, writes: { ok: true } });
		const status = await call("GET", "/api/status", { origin: ADMIN_ORIGIN, headers: { "X-Admin-Password": "winstonlance" } });
		expect(status.json).toMatchObject({ ok: true, database: { ok: true }, writes: { ok: true } });
	});
});
