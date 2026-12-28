import { env } from "cloudflare:workers";
import { endpoints, LIVE_CLOSE, type PropertyLiveMessage } from "@lance/shared";
import { describe, expect, it } from "vitest";
import { canonicalAssetRequest } from "../src/app";
import { installations, properties, staff, TABLES_DELETE_ORDER } from "../src/db/schema";
import { createSession, resolveInstallation, resolveSession } from "../src/lib/auth";
import { codeHash, formatCode, hashSecret, keyedHash, normalizeCode, randomCode, randomId, randomToken, verifySecret, CODE_ALPHABET } from "../src/lib/crypto";
import { db } from "../src/lib/db";
import { broadcastToProperty, endPropertySessions } from "../src/lib/live";
import { ADMIN_ORIGIN, call, openSocket, record } from "./helpers";

describe("health and routing", () => {
	it("reports D1 and a Durable Object round trip", async () => {
		const res = await call("GET", "/api/health");
		expect(res.status).toBe(200);
		expect(res.json).toMatchObject({ ok: true, d1: { ok: true, tables: TABLES_DELETE_ORDER.length }, durableObject: { ok: true }, seeded: false });
		expect(endpoints.health.response.safeParse(res.json).success).toBe(true);
	});
	it("routes the admin hostname to the admin console and everything else to the app", async () => {
		const admin = await call("GET", "/", { origin: ADMIN_ORIGIN });
		expect(admin.status).toBe(200);
		expect(String(admin.json)).toContain("Lance demo admin");
		// /api on the admin host is not the app API
		expect((await call("GET", "/api/health", { origin: ADMIN_ORIGIN })).json?.d1).toBeUndefined();
		expect((await call("GET", "/", { origin: "http://localhost:8787", headers: { "X-Lance-Host": "admin" } })).status).toBe(200);
	});
	it("answers unknown API routes with the error envelope", async () => {
		const res = await call("GET", "/api/nope");
		expect(res.status).toBe(404);
		expect(res.json).toMatchObject({ error: { code: "NOT_FOUND" } });
	});
	it("has every endpoint of the contract wired", async () => {
		for (const [name, endpoint] of Object.entries(endpoints)) {
			const path = `/api${endpoint.path.replace(/:[a-z]+/gi, "x")}`;
			const res = await call(endpoint.method, path, endpoint.method === "POST" ? { body: {} } : {});
			expect(res.status, `${name} ${endpoint.method} ${path}`).not.toBe(404);
			if (endpoint.auth !== "none") expect(res.json?.error?.code, name).toBe("INSTALLATION_REQUIRED");
		}
	});
});

describe("static assets", () => {
	it("asks the assets layer for the canonical spelling of a path", () => {
		const path = (url: string) => new URL(canonicalAssetRequest(new Request(url)).url).pathname;
		expect(path("https://lance.test/_expo/static/js/web/+not-found-abc.js")).toBe("/_expo/static/js/web/%2Bnot-found-abc.js");
		expect(path("https://lance.test/_expo/static/js/web/%2Bnot-found-abc.js")).toBe("/_expo/static/js/web/%2Bnot-found-abc.js");
		expect(path("https://lance.test/assets/__node_modules/@expo/vector-icons/Ionicons.ttf")).toBe("/assets/__node_modules/%40expo/vector-icons/Ionicons.ttf");
		expect(path("https://lance.test/property/p1/pin")).toBe("/property/p1/pin");
		expect(path("https://lance.test/bad%zz")).toBe("/bad%zz");
	});
});

describe("crypto", () => {
	it("makes ids, tokens and codes", () => {
		expect(randomId("job")).toMatch(/^job_[0-9a-z]{16}$/);
		expect(randomToken()).toMatch(/^[A-Za-z0-9_-]{43}$/);
		const code = randomCode();
		expect(code).toHaveLength(8);
		expect([...code].every((ch) => CODE_ALPHABET.includes(ch))).toBe(true);
		expect(formatCode("k7m29qxp")).toBe("K7M2-9QXP");
		expect(normalizeCode(" k7m2-9qxp ")).toBe("K7M29QXP");
	});
	it("hashes codes the same however they are typed", async () => {
		expect(await codeHash("k7m2 9qxp")).toBe(await codeHash("K7M2-9QXP"));
		expect(await keyedHash("a")).toMatch(/^[0-9a-f]{64}$/);
		expect(await keyedHash("a")).not.toBe(await keyedHash("b"));
	});
	it("hashes and verifies passwords and PINs with a salt", async () => {
		const stored = await hashSecret("1234");
		expect(stored).toMatch(/^pbkdf2\$\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
		expect(await hashSecret("1234")).not.toBe(stored);
		expect(await verifySecret("1234", stored)).toBe(true);
		expect(await verifySecret("1235", stored)).toBe(false);
		expect(await verifySecret("1234", null)).toBe(false);
		expect(await verifySecret("1234", "garbage")).toBe(false);
	});
});

async function seedMinimal() {
	const now = Date.now();
	await db().insert(properties).values({ id: "p1", name: "Test Hotel", timezone: "America/New_York", demoNow: now, maxRooms: 10, maxCheckouts: 6, maxFloors: 2, revision: 7 }).onConflictDoNothing();
	await db()
		.insert(staff)
		.values([
			{ id: "s_sup", propertyId: "p1", name: "Jordan Blake", role: "supervisor", avatarColor: "sage", createdAt: now },
			{ id: "s_hk", propertyId: "p1", name: "Maya Chen", role: "housekeeper", avatarColor: "mauve", createdAt: now },
		])
		.onConflictDoNothing();
	const secret = randomToken();
	const id = randomId("inst");
	await db().insert(installations).values({ id, secretHash: await keyedHash(secret), label: "test", createdAt: now, lastSeenAt: now });
	return { installationId: id, installation: `${id}.${secret}` };
}

describe("auth", () => {
	it("resolves installations and sessions, and enforces levels", async () => {
		const { installationId, installation } = await seedMinimal();
		expect((await resolveInstallation(installation))?.id).toBe(installationId);
		expect(await resolveInstallation(`${installationId}.wrong`)).toBeNull();
		expect(await resolveInstallation("nonsense")).toBeNull();

		// installation only → the next level asks for a session
		const noSession = await call("GET", "/api/me/jobs", { installation });
		expect(noSession.status).toBe(401);
		expect(noSession.json.error.code).toBe("SESSION_REQUIRED");

		const housekeeper = await createSession({ installationId, propertyId: "p1", staffId: "s_hk" });
		expect((await resolveSession(housekeeper.token, installationId))?.kind).toBe("staff");
		expect(await resolveSession(housekeeper.token, "another-installation")).toBeNull();

		// staff level passes the guard and reaches the handler (api-work implemented it; it was a 501 stub)
		const reached = await call("GET", "/api/me/jobs", { installation, token: housekeeper.token });
		expect(reached.status).toBe(200);
		// supervisor-only and admin-only endpoints refuse a housekeeper
		const assign = await call("POST", "/api/properties/p1/assignments", { installation, token: housekeeper.token, body: {} });
		expect(assign.json.error).toMatchObject({ code: "ROLE_FORBIDDEN", values: { role: "housekeeper" } });
		const resolve = await call("POST", "/api/access-requests/resolve", { installation, token: housekeeper.token, body: { code: "ABCD1234" } });
		expect(resolve.status).toBe(403);
		expect(resolve.json.error.code).toBe("ADMIN_REQUIRED");
	});
});

describe("property live socket", () => {
	it("closes a socket whose first message does not authenticate", async () => {
		await seedMinimal();
		const socket = await openSocket("/api/live/property/p1");
		const { closed } = record(socket);
		socket.send(JSON.stringify({ type: "auth", token: "nope", installation: "nope.nope" }));
		expect((await closed).code).toBe(LIVE_CLOSE.UNAUTHENTICATED);
	});
	it("authenticates, receives broadcasts with the revision, and is closed when the session ends", async () => {
		const { installationId, installation } = await seedMinimal();
		const session = await createSession({ installationId, propertyId: "p1", staffId: "s_sup" });
		const socket = await openSocket("/api/live/property/p1");
		const log = record(socket);
		socket.send(JSON.stringify({ type: "auth", token: session.token, installation }));
		expect(await log.next()).toEqual({ type: "ready", revision: 7 } satisfies PropertyLiveMessage);

		expect(await broadcastToProperty("p1", { type: "board.invalidate", reason: "test" })).toBe(1);
		expect(await log.next()).toEqual({ type: "board.invalidate", reason: "test", revision: 7 });

		// a session of another hotel may not listen
		const other = await openSocket("/api/live/property/p2");
		const otherLog = record(other);
		other.send(JSON.stringify({ type: "auth", token: session.token, installation }));
		expect((await otherLog.closed).code).toBe(LIVE_CLOSE.UNAUTHENTICATED);

		expect(await endPropertySessions("p1", { staffIds: ["s_sup"] }, "signed out")).toBe(1);
		expect(await log.next()).toMatchObject({ type: "session.ended", reason: "signed out" });
		expect((await log.closed).code).toBe(LIVE_CLOSE.SESSION_ENDED);
	});
});

describe("environment", () => {
	it("has the bindings the code relies on", () => {
		expect(env.DB).toBeDefined();
		expect(env.HASH_SECRET).toBeTruthy();
	});
});
