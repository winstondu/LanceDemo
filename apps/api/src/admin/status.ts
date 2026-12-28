/** Backend status for the console: the database, a Durable Object round trip, hotels, live phones, version. */
import { formatDemoTime, serviceDateAt } from "@lance/shared";
import { env } from "cloudflare:workers";
import { inArray } from "drizzle-orm";
import { accessRequests, properties, TABLES_DELETE_ORDER, type TableName } from "../db/schema";
import { assertWritable, rawDb, db } from "../lib/db";
import { errorText, explainStorage, isStorageRefusal } from "../lib/errors";
import { accessRequestStub, propertyStub } from "../lib/live";
import { VERSION } from "../routes/health";

interface Check<T> {
	ok: boolean;
	ms: number;
	value?: T;
	error?: string;
}
async function check<T>(fn: () => Promise<T>): Promise<Check<T>> {
	const started = Date.now();
	try {
		const value = await fn();
		return { ok: true, ms: Date.now() - started, value };
	} catch (error) {
		const text = errorText(error);
		return { ok: false, ms: Date.now() - started, error: isStorageRefusal(text) ? explainStorage(text) : text };
	}
}
const without = ({ ok, ms, error }: Check<unknown>) => ({ ok, ms, error });

/** Rows in every table, in one round trip (sub-selects, simpler than a UNION per table). */
export async function tableCounts(): Promise<Record<TableName, number>> {
	const row = await rawDb()
		.prepare(`SELECT ${TABLES_DELETE_ORDER.map((t) => `(SELECT count(*) FROM ${t}) AS ${t}`).join(", ")}`)
		.first<Record<TableName, number>>();
	return row!;
}

/** Open requests are asked one Durable Object each; more than this many are not worth waiting for. */
const MAX_REQUESTS_ASKED = 20;

/** Never throws: a broken part is reported as such, so the console can show what is wrong. */
export async function loadStatus() {
	const [counts, writes, durableObject, hotels, requests] = await Promise.all([
		check(tableCounts),
		check(assertWritable),
		check(() => propertyStub("__health").ping()),
		check(async () => {
			const rows = await db().select().from(properties).orderBy(properties.sortOrder, properties.id);
			return Promise.all(
				rows.map(async (row) => ({
					id: row.id,
					name: row.name,
					revision: row.revision,
					demoClock: `${formatDemoTime(row.demoNow)}, ${serviceDateAt(row.demoNow)}`,
					livePhones: (await check(() => propertyStub(row.id).connectionCount())).value ?? null,
				})),
			);
		}),
		check(async () => {
			const open = await db().select({ id: accessRequests.id }).from(accessRequests).where(inArray(accessRequests.status, ["pending", "reviewing"]));
			const connected = await Promise.all(open.slice(0, MAX_REQUESTS_ASKED).map((r) => accessRequestStub(r.id).isConnected().catch(() => false)));
			return { open: open.length, connected: connected.filter(Boolean).length };
		}),
	]);
	return {
		ok: counts.ok && writes.ok && durableObject.ok && hotels.ok,
		time: Date.now(),
		version: { name: VERSION, id: env.CF_VERSION?.id ?? "", deployedAt: env.CF_VERSION?.timestamp ?? "" },
		database: without(counts),
		/** Reads can work while changes are refused (the storage's daily allowance of written rows); then nothing in the demo can be saved. */
		writes: without(writes),
		durableObject: without(durableObject),
		seeded: (counts.value?.properties ?? 0) > 0,
		hotels: hotels.value ?? [],
		requests: requests.value ?? null,
		counts: counts.value ?? null,
	};
}
