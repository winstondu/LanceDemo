import { DurableObject } from "cloudflare:workers";
import { fromHex, pbkdf2, toHex } from "./crypto";

/**
 * Base class of both Durable Objects. It carries the two things the foundation needs from
 * "some Durable Object": a round trip for /api/health, and PBKDF2 off the Worker isolate
 * (lib/crypto.ts decides whether hashing runs here). Stream code extends it and must not
 * override these methods.
 */
export class LanceDurableObject extends DurableObject<Env> {
	/** Health round trip: proves the object runs and its SQLite storage works. */
	async ping(): Promise<{ ok: true; now: number; storage: "sqlite"; pings: number }> {
		this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS _health (id INTEGER PRIMARY KEY, pings INTEGER NOT NULL)");
		this.ctx.storage.sql.exec("INSERT INTO _health (id, pings) VALUES (1, 1) ON CONFLICT (id) DO UPDATE SET pings = pings + 1");
		const row = this.ctx.storage.sql.exec<{ pings: number }>("SELECT pings FROM _health WHERE id = 1").one();
		return { ok: true, now: Date.now(), storage: "sqlite", pings: row.pings };
	}

	/** PBKDF2 inside the object. Arguments and result are hex / plain strings so they cross RPC cheaply. */
	async pbkdf2Hex(plain: string, saltHex: string, iterations: number): Promise<string> {
		return toHex(await pbkdf2(plain, fromHex(saltHex), iterations));
	}
}
