import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { LIVE_CLOSE, REQUEST_CODE_TTL_MS, REQUEST_RECONNECT_GRACE_MS, endpoints, AccessRequestStateSchema } from "@lance/shared";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { accessRequests, installationProperties, shifts, staff, staffCodes } from "../../src/db/schema";
import { codeHash } from "../../src/lib/crypto";
import { db } from "../../src/lib/db";
import { cancelAccessRequest } from "../../src/lib/live";
import { call, openSocket, record } from "../helpers";
import { OTHER_ADMIN, PINS, adminOn, boundPhone, connect, loadFixture, newPhone, openRequest, requestRow, requestStub, until, untilStatus, type Phone } from "./fixture";

beforeAll(loadFixture);

/** An admin signed on at their own phone with a hotel selected. */
async function admin(propertyId = "p1", who?: typeof OTHER_ADMIN) {
	const phone = await newPhone("admin phone");
	const token = await adminOn(phone, { bind: propertyId, admin: who });
	const auth = { installation: phone.installation, token };
	return {
		auth,
		resolve: (code: string) => call("POST", "/api/access-requests/resolve", { ...auth, body: { code } }),
		decide: (requestId: string, phone: string | null, user: string | null) =>
			call("POST", `/api/access-requests/${requestId}/decision`, { ...auth, body: { phone, user } }),
	};
}
/** The object has noticed the dropped connection and started the grace period. */
const untilDropped = (requestId: string) =>
	until(() => runInDurableObject(requestStub(requestId), (_instance, state) => state.storage.get<number>("disconnectedAt")), "grace period");
const myProperties = async (phone: Phone) =>
	(await call("GET", "/api/installations/me/properties", { installation: phone.installation })).json.properties.map((p: any) => p.id);

describe("creating a request (Flow A)", () => {
	it("shows a code, stores only its hash, and names no hotel", async () => {
		const phone = await newPhone("Front desk iPhone");
		const before = Date.now();
		const res = await call("POST", "/api/access-requests", { installation: phone.installation, body: { wantsPhone: true, wantsUser: false } });
		expect(res.status).toBe(200);
		expect(endpoints.createAccessRequest.response.safeParse(res.json).success).toBe(true);
		const { state, connectSecret } = res.json;
		expect(state).toMatchObject({ status: "pending", wantsPhone: true, wantsUser: false, phoneDecision: null, userDecision: null, property: null, staff: null, setupCode: null });
		expect(state.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
		expect(state.codeExpiresAt).toBeGreaterThanOrEqual(before + REQUEST_CODE_TTL_MS);
		const row = (await requestRow(state.requestId))!;
		expect(row.codeHash).toBe(await codeHash(state.code));
		expect(JSON.stringify(row)).not.toContain(state.code.replace("-", ""));
		expect(JSON.stringify(row)).not.toContain(connectSecret);
		expect(row.reviewedPropertyId).toBeNull();
	});
	it("validates the three kinds", async () => {
		const phone = await newPhone();
		const post = (body: unknown) => call("POST", "/api/access-requests", { installation: phone.installation, body });
		expect((await post({ wantsPhone: false, wantsUser: false })).json.error.code).toBe("VALIDATION");
		expect((await post({ wantsPhone: true, wantsUser: true })).json.error.code).toBe("VALIDATION"); // sign-up needs name and role
		expect((await post({ wantsPhone: true, wantsUser: true, name: "Ana", role: "admin" })).json.error.code).toBe("VALIDATION");
		expect((await call("POST", "/api/access-requests", { body: { wantsPhone: true, wantsUser: false } })).json.error.code).toBe("INSTALLATION_REQUIRED");
	});
	it("sends the state over the socket after auth, and refuses a wrong secret or another phone", async () => {
		const phone = await newPhone();
		const request = await openRequest(phone, { wantsPhone: true, wantsUser: false });
		expect(AccessRequestStateSchema.safeParse(request.state).success).toBe(true);
		expect(request.state).toMatchObject({ requestId: request.requestId, status: "pending" });
		expect(await requestStub(request.requestId).isConnected()).toBe(true);

		const wrongSecret = await connect(phone, request.requestId, "not-the-secret");
		expect((await wrongSecret.log.closed).code).toBe(LIVE_CLOSE.UNAUTHENTICATED);
		const otherPhone = await connect(await newPhone(), request.requestId, request.connectSecret);
		expect((await otherPhone.log.closed).code).toBe(LIVE_CLOSE.UNAUTHENTICATED);
		const garbage = await openSocket(`/api/live/request/${request.requestId}`);
		const garbageLog = record(garbage);
		garbage.send("hello");
		expect((await garbageLog.closed).code).toBe(LIVE_CLOSE.UNAUTHENTICATED);
		// none of that disturbed the real requester
		expect(await requestStub(request.requestId).isConnected()).toBe(true);
		expect((await requestRow(request.requestId))?.status).toBe("pending");

		const unknown = await connect(phone, "req_does_not_exist", request.connectSecret);
		expect((await unknown.log.closed).code).toBe(LIVE_CLOSE.REQUEST_FINISHED);
	});
	it("cancels the phone's earlier request when it starts a new one", async () => {
		const phone = await newPhone();
		const first = await openRequest(phone, { wantsPhone: true, wantsUser: false });
		const second = await openRequest(phone, { wantsPhone: true, wantsUser: false });
		expect(await first.log.next()).toMatchObject({ type: "request.state", state: { status: "cancelled", code: null } });
		expect((await first.log.closed).code).toBe(LIVE_CLOSE.REQUEST_FINISHED);
		expect((await requestRow(first.requestId))?.status).toBe("cancelled");
		expect((await requestRow(second.requestId))?.status).toBe("pending");
		const a = await admin();
		expect((await a.resolve(first.state.code)).json.error.code).toBe("REQUEST_CLOSED");
	});
});

describe("reviewing a request (Flow B)", () => {
	it("opens the review for the admin's selected hotel and tells the requester", async () => {
		const phone = await newPhone("Lobby tablet");
		const request = await openRequest(phone, { wantsPhone: true, wantsUser: true, name: "Ana Lima", role: "housekeeper" });
		const a = await admin("p1");
		const res = await a.resolve(request.state.code.toLowerCase().replace("-", ""));
		expect(res.status).toBe(200);
		expect(res.json.review).toEqual({
			requestId: request.requestId,
			status: "reviewing",
			property: { id: "p1", name: "Demo Hotel", timezone: "America/New_York", floorCount: 2, roomCount: 3 },
			wantsPhone: true,
			wantsUser: true,
			name: "Ana Lima",
			role: "housekeeper",
			phoneLabel: "Lobby tablet",
			phoneAlreadyBound: false,
			requesterConnected: true,
		});
		expect(await request.log.next()).toMatchObject({ type: "request.state", state: { status: "reviewing", code: null, codeExpiresAt: null } });
		expect(await requestRow(request.requestId)).toMatchObject({ status: "reviewing", reviewedPropertyId: "p1", reviewedBy: "a1", codeExpiresAt: null });

		// resolving again is allowed while reviewing, and re-targets the review to the caller's selected hotel
		const other = await admin("p2", OTHER_ADMIN);
		const again = await other.resolve(request.state.code);
		expect(again.json.review).toMatchObject({ status: "reviewing", property: { id: "p2" } });
		expect(await requestRow(request.requestId)).toMatchObject({ reviewedPropertyId: "p2", reviewedBy: "a2" });
		// the first admin's review is now stale: their decision is refused rather than applied to the wrong hotel
		const stale = await a.decide(request.requestId, "approved", "approved");
		expect(stale.status).toBe(403);
		expect(stale.json.error.code).toBe("WRONG_PROPERTY");
		expect(await myProperties(phone)).toEqual([]);
	});
	it("explains unknown, replaced and closed codes", async () => {
		const a = await admin();
		const unknown = await a.resolve("ZZZZ-ZZZZ");
		expect(unknown.status).toBe(404);
		expect(unknown.json.error.code).toBe("CODE_INVALID");

		const request = await openRequest(await newPhone(), { wantsPhone: true, wantsUser: false });
		request.socket.close(LIVE_CLOSE.CLIENT_CLOSED);
		await untilStatus(request.requestId, "cancelled");
		const closed = await a.resolve(request.state.code);
		expect(closed.status).toBe(409);
		expect(closed.json.error.code).toBe("REQUEST_CLOSED");
		const decided = await a.decide(request.requestId, "approved", null);
		expect(decided.json.error.code).toBe("REQUEST_CLOSED");
		expect((await a.decide("req_does_not_exist", "approved", null)).status).toBe(404);
	});
	it("refuses a user-only request from a phone that is not bound to the admin's hotel", async () => {
		const phone = await boundPhone("p2");
		const request = await openRequest(phone, { wantsPhone: false, wantsUser: true, name: "Ana Lima", role: "housekeeper" });
		const a = await admin("p1");
		const res = await a.resolve(request.state.code);
		expect(res.status).toBe(409);
		expect(res.json.error.code).toBe("PHONE_NOT_BOUND_TO_HOTEL");
		// the request is untouched and can still be reviewed for the right hotel
		expect((await requestRow(request.requestId))?.status).toBe("pending");
		const right = await admin("p2");
		expect((await right.resolve(request.state.code)).json.review).toMatchObject({ property: { id: "p2" }, phoneAlreadyBound: true, wantsPhone: false });
	});
	it("needs an admin with a selected hotel", async () => {
		const request = await openRequest(await newPhone(), { wantsPhone: true, wantsUser: false });
		const phone = await newPhone();
		const token = await adminOn(phone); // nothing selected
		const res = await call("POST", "/api/access-requests/resolve", { installation: phone.installation, token, body: { code: request.state.code } });
		expect(res.json.error.code).toBe("NO_PROPERTY_SELECTED");
		const staffPhone = await boundPhone("p1");
		const supervisor = await call("POST", "/api/auth/pin", { installation: staffPhone.installation, body: { propertyId: "p1", staffId: "s_sup", pin: PINS.s_sup } });
		const refused = await call("POST", "/api/access-requests/resolve", { installation: staffPhone.installation, token: supervisor.json.session.token, body: { code: request.state.code } });
		expect(refused.json.error.code).toBe("ADMIN_REQUIRED");
		expect((await requestRow(request.requestId))?.status).toBe("pending");
	});
});

describe("decisions", () => {
	it("new phone: approval binds the phone", async () => {
		const phone = await newPhone();
		const request = await openRequest(phone, { wantsPhone: true, wantsUser: false });
		const a = await admin("p1");
		await a.resolve(request.state.code);
		await request.log.next(); // reviewing

		// the decision must cover exactly what was requested
		for (const [p, u] of [[null, null], ["approved", "approved"], [null, "approved"], ["approved", "rejected"]] as const) {
			const res = await a.decide(request.requestId, p, u);
			expect(res.status).toBe(409);
			expect(res.json.error.code).toBe("DECISION_MISMATCH");
		}
		expect(await myProperties(phone)).toEqual([]);

		const res = await a.decide(request.requestId, "approved", null);
		expect(res.status).toBe(200);
		expect(res.json).toMatchObject({ requestId: request.requestId, phoneDecision: "approved", userDecision: null, property: { id: "p1" }, staff: null });
		const message = await request.log.next();
		expect(message.state).toMatchObject({ status: "decided", phoneDecision: "approved", userDecision: null, property: { id: "p1", name: "Demo Hotel" }, staff: null, setupCode: null, code: null });
		expect((await request.log.closed).code).toBe(LIVE_CLOSE.REQUEST_FINISHED);
		expect(await myProperties(phone)).toEqual(["p1"]);
		expect(await db().query.installationProperties.findFirst({ where: eq(installationProperties.installationId, phone.installationId) })).toMatchObject({ propertyId: "p1", boundByAdminId: "a1", revokedAt: null });
		// the phone can now see who works here and sign people on
		expect((await call("POST", "/api/auth/pin", { installation: phone.installation, body: { propertyId: "p1", staffId: "s_maya", pin: PINS.s_maya } })).status).toBe(200);

		// decided once
		expect((await a.decide(request.requestId, "rejected", null)).json.error.code).toBe("REQUEST_CLOSED");
		expect((await a.resolve(request.state.code)).json.error.code).toBe("REQUEST_CLOSED");
	});

	it("new phone: rejection binds nothing and the person can start again", async () => {
		const phone = await newPhone();
		const request = await openRequest(phone, { wantsPhone: true, wantsUser: false });
		const a = await admin("p1");
		await a.resolve(request.state.code);
		const res = await a.decide(request.requestId, "rejected", null);
		expect(res.json).toMatchObject({ phoneDecision: "rejected", staff: null });
		await request.log.next();
		expect((await request.log.next()).state).toMatchObject({ status: "decided", phoneDecision: "rejected", property: null });
		expect(await myProperties(phone)).toEqual([]);
		const again = await openRequest(phone, { wantsPhone: true, wantsUser: false });
		expect(again.state.status).toBe("pending");
	});

	it("new user on a bound phone: approval creates the account, and the setup code creates the PIN", async () => {
		const phone = await boundPhone("p1");
		const request = await openRequest(phone, { wantsPhone: false, wantsUser: true, name: "Ana Lima", role: "housekeeper" });
		const a = await admin("p1");
		expect((await a.resolve(request.state.code)).json.review).toMatchObject({ phoneAlreadyBound: true, name: "Ana Lima", role: "housekeeper" });
		expect((await a.decide(request.requestId, "approved", "approved")).json.error.code).toBe("DECISION_MISMATCH");
		const res = await a.decide(request.requestId, null, "approved");
		expect(res.status).toBe(200);
		expect(endpoints.decideAccessRequest.response.safeParse(res.json).success).toBe(true);
		expect(res.json).toMatchObject({ phoneDecision: null, userDecision: "approved", staff: { name: "Ana Lima", role: "housekeeper", hasPin: false, onShift: true } });
		const staffId = res.json.staff.id;

		await request.log.next(); // reviewing
		const { state } = await request.log.next();
		expect(state).toMatchObject({ status: "decided", userDecision: "approved", phoneDecision: null, property: { id: "p1" }, staff: { id: staffId, name: "Ana Lima", role: "housekeeper" } });
		expect(state.setupCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
		expect((await request.log.closed).code).toBe(LIVE_CLOSE.REQUEST_FINISHED);

		// account without PIN, a shift for the service date, a hashed first-login code
		expect(await db().query.staff.findFirst({ where: eq(staff.id, staffId) })).toMatchObject({ propertyId: "p1", pinHash: null, seeded: false, status: "active" });
		expect(await db().query.shifts.findFirst({ where: eq(shifts.staffId, staffId) })).toMatchObject({ date: "2026-10-22" });
		const codes = await db().select().from(staffCodes).where(eq(staffCodes.staffId, staffId));
		expect(codes).toHaveLength(1);
		expect(codes[0]).toMatchObject({ purpose: "first_login", usedAt: null, codeHash: await codeHash(state.setupCode) });
		expect(await requestRow(request.requestId)).toMatchObject({ status: "decided", createdStaffId: staffId, userDecision: "approved", reviewedBy: "a1" });

		// the person creates a PIN and is signed on
		const created = await call("POST", "/api/auth/pin/create", { installation: phone.installation, body: { propertyId: "p1", code: state.setupCode, pin: "4321" } });
		expect(created.status).toBe(200);
		expect(created.json.staff).toMatchObject({ id: staffId, hasPin: true });
		expect((await call("GET", "/api/properties/p1/staff", { installation: phone.installation })).json.staff.map((s: any) => s.id)).toContain(staffId);
	});

	it("new phone and new user: approve both, reject both, or the phone only, never the person only", async () => {
		const a = await admin("p1");
		const start = async () => {
			const phone = await newPhone();
			const request = await openRequest(phone, { wantsPhone: true, wantsUser: true, name: "Ben Ito", role: "maintenance" });
			await a.resolve(request.state.code);
			await request.log.next(); // reviewing
			return { phone, request };
		};
		const peopleNamedBen = async () => (await db().select().from(staff).where(and(eq(staff.name, "Ben Ito"), eq(staff.propertyId, "p1")))).length;

		// never the person only
		const personOnly = await start();
		for (const p of ["rejected", null] as const) {
			const res = await a.decide(personOnly.request.requestId, p, "approved");
			expect(res.status).toBe(409);
			expect(res.json.error.code).toBe(p === null ? "DECISION_MISMATCH" : "USER_REQUIRES_PHONE");
		}
		expect((await a.decide(personOnly.request.requestId, "approved", null)).json.error.code).toBe("DECISION_MISMATCH");
		expect(await peopleNamedBen()).toBe(0);
		expect((await requestRow(personOnly.request.requestId))?.status).toBe("reviewing");

		// reject both
		const none = await a.decide(personOnly.request.requestId, "rejected", "rejected");
		expect(none.json).toMatchObject({ phoneDecision: "rejected", userDecision: "rejected", staff: null });
		expect((await personOnly.request.log.next()).state).toMatchObject({ status: "decided", property: null, staff: null, setupCode: null });
		expect(await myProperties(personOnly.phone)).toEqual([]);
		expect(await peopleNamedBen()).toBe(0);

		// phone only
		const phoneOnly = await start();
		const half = await a.decide(phoneOnly.request.requestId, "approved", "rejected");
		expect(half.json).toMatchObject({ phoneDecision: "approved", userDecision: "rejected", staff: null });
		expect((await phoneOnly.request.log.next()).state).toMatchObject({ status: "decided", phoneDecision: "approved", userDecision: "rejected", property: { id: "p1" }, staff: null, setupCode: null });
		expect(await myProperties(phoneOnly.phone)).toEqual(["p1"]);
		expect(await peopleNamedBen()).toBe(0);

		// both
		const both = await start();
		const all = await a.decide(both.request.requestId, "approved", "approved");
		expect(all.json).toMatchObject({ phoneDecision: "approved", userDecision: "approved", staff: { name: "Ben Ito", role: "maintenance" } });
		const { state } = await both.request.log.next();
		expect(state).toMatchObject({ status: "decided", property: { id: "p1" }, staff: { name: "Ben Ito" } });
		expect(await myProperties(both.phone)).toEqual(["p1"]);
		expect(await peopleNamedBen()).toBe(1);
		const signedOn = await call("POST", "/api/auth/pin/create", { installation: both.phone.installation, body: { propertyId: "p1", code: state.setupCode, pin: "2468" } });
		expect(signedOn.status).toBe(200);
		expect(signedOn.json.staff.name).toBe("Ben Ito");
	});

	it("approved, but the app closed before a PIN was created: the admin issues a one-time code (edge case)", async () => {
		const phone = await boundPhone("p1");
		const request = await openRequest(phone, { wantsPhone: false, wantsUser: true, name: "Cara Diaz", role: "housekeeper" });
		const a = await admin("p1");
		await a.resolve(request.state.code);
		const staffId = (await a.decide(request.requestId, null, "approved")).json.staff.id;
		request.socket.close(LIVE_CLOSE.CLIENT_CLOSED); // the setup code is lost with the app's memory
		// closing after the decision does not undo it
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect((await requestRow(request.requestId))?.status).toBe("decided");

		// the account exists without a PIN
		const other = await boundPhone("p1");
		const listed = (await call("GET", "/api/properties/p1/staff", { installation: other.installation })).json.staff.find((s: any) => s.id === staffId);
		expect(listed).toMatchObject({ name: "Cara Diaz", hasPin: false });
		expect((await call("POST", "/api/auth/pin", { installation: other.installation, body: { propertyId: "p1", staffId, pin: "1234" } })).json.error.code).toBe("PIN_NOT_SET");
		// the admin sees it and issues a code, as in Flow C
		const adminView = (await call("GET", "/api/admin/staff", a.auth)).json.staff.find((s: any) => s.id === staffId);
		expect(adminView).toMatchObject({ hasPin: false, activeCode: { purpose: "first_login" } });
		const issued = await call("POST", `/api/staff/${staffId}/codes`, a.auth);
		expect(issued.json.code.purpose).toBe("first_login");
		const done = await call("POST", "/api/auth/pin/create", { installation: other.installation, body: { propertyId: "p1", code: issued.json.code.code, pin: "1357" } });
		expect(done.status).toBe(200);
		expect(done.json.staff).toMatchObject({ id: staffId, hasPin: true });
	});
});

describe("closed, dropped, restarted", () => {
	it("cancels at once when the app closes on purpose or the tab goes away", async () => {
		for (const code of [LIVE_CLOSE.CLIENT_CLOSED, LIVE_CLOSE.GOING_AWAY]) {
			const request = await openRequest(await newPhone(), { wantsPhone: true, wantsUser: false });
			const a = await admin();
			await a.resolve(request.state.code); // even while an admin is reviewing
			request.socket.close(code);
			const row = await untilStatus(request.requestId, "cancelled");
			expect(row?.closedAt).toBeGreaterThan(0);
			expect((await a.decide(request.requestId, "approved", null)).json.error.code).toBe("REQUEST_CLOSED");
			expect(await runDurableObjectAlarm(requestStub(request.requestId))).toBe(false);
		}
	});

	it("keeps the request through a dropped connection, refuses approval meanwhile, and lets the app reconnect", async () => {
		const phone = await newPhone();
		const request = await openRequest(phone, { wantsPhone: true, wantsUser: false });
		const a = await admin();
		await a.resolve(request.state.code);
		request.socket.close(3000); // not a deliberate close
		await untilDropped(request.requestId);
		expect(await requestStub(request.requestId).isConnected()).toBe(false);
		expect((await requestRow(request.requestId))?.status).toBe("reviewing");

		const offline = await a.decide(request.requestId, "approved", null);
		expect(offline.status).toBe(409);
		expect(offline.json.error.code).toBe("REQUESTER_OFFLINE");
		expect((await a.resolve(request.state.code)).json.review.requesterConnected).toBe(false);

		// the alarm before the grace period ends changes nothing
		await runDurableObjectAlarm(requestStub(request.requestId));
		expect((await requestRow(request.requestId))?.status).toBe("reviewing");

		// the running app reconnects with the secret it holds in memory
		const back = await connect(phone, request.requestId, request.connectSecret);
		expect(await back.log.next()).toMatchObject({ type: "request.state", state: { status: "reviewing", code: null } });
		expect((await a.resolve(request.state.code)).json.review.requesterConnected).toBe(true);
		// the grace period is over: an alarm now is only the check-up and cancels nothing
		await runDurableObjectAlarm(requestStub(request.requestId));
		expect((await requestRow(request.requestId))?.status).toBe("reviewing");
		expect((await a.decide(request.requestId, "approved", null)).status).toBe(200);
		expect((await back.log.next()).state).toMatchObject({ status: "decided", phoneDecision: "approved" });
	});

	it("cancels when the app has not come back within the grace period", async () => {
		const request = await openRequest(await newPhone(), { wantsPhone: true, wantsUser: false });
		request.socket.close(3000);
		const stub = requestStub(request.requestId);
		const disconnectedAt = await untilDropped(request.requestId);
		expect(await stub.isConnected()).toBe(false);
		expect(disconnectedAt).toBeGreaterThan(Date.now() - 5_000);
		// one alarm: the earlier of code refresh (10 min) and grace timeout (2 min)
		const alarmAt = await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm());
		expect(alarmAt).toBe(disconnectedAt! + REQUEST_RECONNECT_GRACE_MS);

		await runInDurableObject(stub, (_instance, state) => state.storage.put("disconnectedAt", Date.now() - REQUEST_RECONNECT_GRACE_MS - 1));
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect(await requestRow(request.requestId)).toMatchObject({ status: "cancelled" });
		expect((await (await admin()).resolve(request.state.code)).json.error.code).toBe("REQUEST_CLOSED");
		// a late reconnect learns that it is over
		const late = await connect(await newPhone(), request.requestId, request.connectSecret);
		expect((await late.log.closed).code).toBe(LIVE_CLOSE.UNAUTHENTICATED);
	});

	it("tells a late reconnect that the request was cancelled", async () => {
		const phone = await newPhone();
		const request = await openRequest(phone, { wantsPhone: true, wantsUser: false });
		request.socket.close(3000);
		const stub = requestStub(request.requestId);
		await untilDropped(request.requestId);
		await runInDurableObject(stub, (_instance, state) => state.storage.put("disconnectedAt", Date.now() - REQUEST_RECONNECT_GRACE_MS - 1));
		await runDurableObjectAlarm(stub);
		const late = await connect(phone, request.requestId, request.connectSecret);
		expect(await late.log.next()).toMatchObject({ state: { status: "cancelled", code: null } });
		expect((await late.log.closed).code).toBe(LIVE_CLOSE.REQUEST_FINISHED);
	});

	it("cancels a request whose app never connected", async () => {
		const phone = await newPhone();
		const res = await call("POST", "/api/access-requests", { installation: phone.installation, body: { wantsPhone: true, wantsUser: false } });
		const stub = requestStub(res.json.state.requestId);
		expect(await stub.isConnected()).toBe(false);
		await runInDurableObject(stub, (_instance, state) => state.storage.put("disconnectedAt", Date.now() - REQUEST_RECONNECT_GRACE_MS - 1));
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect((await requestRow(res.json.state.requestId))?.status).toBe("cancelled");
	});
});

describe("code refresh", () => {
	it("replaces an unscanned code after 10 minutes on the same request; the old code stops working", async () => {
		const request = await openRequest(await newPhone(), { wantsPhone: true, wantsUser: false });
		const stub = requestStub(request.requestId);
		// one alarm; while connected it is a check-up at most one grace period away, never later than the code refresh
		const alarmAt = (await runInDurableObject(stub, (_instance, state) => state.storage.getAlarm()))!;
		expect(alarmAt).toBeLessThanOrEqual(Math.min(request.state.codeExpiresAt, Date.now() + REQUEST_RECONNECT_GRACE_MS));
		expect(alarmAt).toBeGreaterThan(Date.now() + REQUEST_RECONNECT_GRACE_MS - 5_000);
		// a check-up changes nothing: same code
		await runDurableObjectAlarm(stub);
		expect((await requestRow(request.requestId))?.codeHash).toBe(await codeHash(request.state.code));
		expect(request.log.messages).toHaveLength(1);

		await db().update(accessRequests).set({ codeExpiresAt: Date.now() - 1 }).where(eq(accessRequests.id, request.requestId));
		const a = await admin();
		// an expired code is refused even before the alarm has replaced it
		expect((await a.resolve(request.state.code)).json.error.code).toBe("CODE_EXPIRED");

		const before = Date.now();
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		const { state } = await request.log.next();
		expect(state).toMatchObject({ requestId: request.requestId, status: "pending" });
		expect(state.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
		expect(state.code).not.toBe(request.state.code);
		expect(state.codeExpiresAt).toBeGreaterThanOrEqual(before + REQUEST_CODE_TTL_MS);

		const old = await a.resolve(request.state.code);
		expect(old.status).toBe(409);
		expect(old.json.error.code).toBe("CODE_EXPIRED");
		expect((await a.resolve(state.code)).json.review.status).toBe("reviewing");
		// once an admin has opened it, it stays pending their decision: no more refreshes
		expect((await request.log.next()).state.status).toBe("reviewing");
		await db().update(accessRequests).set({ codeExpiresAt: Date.now() - 1 }).where(eq(accessRequests.id, request.requestId));
		await runDurableObjectAlarm(stub);
		expect(await requestRow(request.requestId)).toMatchObject({ status: "reviewing", codeHash: await codeHash(state.code) });
	});

	it("survives the object losing its memory: a reconnect gets a fresh code, the request stays", async () => {
		const phone = await newPhone();
		const request = await openRequest(phone, { wantsPhone: true, wantsUser: false });
		const stub = requestStub(request.requestId);
		await evictDurableObject(stub); // hibernation: the socket stays, the plain code is forgotten
		expect(await stub.isConnected()).toBe(true);
		expect(await requestRow(request.requestId)).toMatchObject({ status: "pending", codeHash: await codeHash(request.state.code) });
		request.socket.close(3000);
		await untilDropped(request.requestId);
		const back = await connect(phone, request.requestId, request.connectSecret);
		const { state } = await back.log.next();
		expect(state.status).toBe("pending");
		expect(state.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
		expect(state.code).not.toBe(request.state.code);
		const a = await admin();
		expect((await a.resolve(request.state.code)).json.error.code).toBe("CODE_EXPIRED");
		expect((await a.resolve(state.code)).status).toBe(200);
		// reviewing survives another loss of memory, and the decision still reaches the phone
		await evictDurableObject(stub);
		expect((await a.decide(request.requestId, "approved", null)).status).toBe(200);
		expect((await back.log.next()).state.status).toBe("reviewing");
		expect((await back.log.next()).state).toMatchObject({ status: "decided", phoneDecision: "approved", property: { id: "p1" } });
		expect(await myProperties(phone)).toEqual(["p1"]);
	});

	it("notices a socket that vanished without a close event at the next check-up", async () => {
		const request = await openRequest(await newPhone(), { wantsPhone: true, wantsUser: false });
		const a = await admin();
		await a.resolve(request.state.code);
		const stub = requestStub(request.requestId);
		await evictDurableObject(stub, { webSockets: "close" }); // no webSocketClose is delivered
		expect(await stub.isConnected()).toBe(false);
		expect(await runDurableObjectAlarm(stub)).toBe(true); // the check-up starts the grace period
		expect((await requestRow(request.requestId))?.status).toBe("reviewing");
		await runInDurableObject(stub, (_instance, state) => state.storage.put("disconnectedAt", Date.now() - REQUEST_RECONNECT_GRACE_MS - 1));
		expect(await runDurableObjectAlarm(stub)).toBe(true);
		expect((await requestRow(request.requestId))?.status).toBe("cancelled");
	});
});

describe("removed by a reset", () => {
	it("closes the requester's socket when the request row is gone", async () => {
		const request = await openRequest(await newPhone(), { wantsPhone: true, wantsUser: false });
		await db().delete(accessRequests).where(eq(accessRequests.id, request.requestId));
		await cancelAccessRequest(request.requestId, "demo reset");
		expect((await request.log.closed).code).toBe(LIVE_CLOSE.REQUEST_FINISHED);
		expect(await requestStub(request.requestId).isConnected()).toBe(false);
		// safe for unknown requests and for finished ones
		await cancelAccessRequest("req_never_existed", "demo reset");
		await cancelAccessRequest(request.requestId, "demo reset");
	});
	it("cancels an open request through cancelAccessRequest", async () => {
		const request = await openRequest(await newPhone(), { wantsPhone: true, wantsUser: false });
		await cancelAccessRequest(request.requestId, "cancelled from the admin console");
		expect((await request.log.next()).state.status).toBe("cancelled");
		expect((await request.log.closed).code).toBe(LIVE_CLOSE.REQUEST_FINISHED);
		expect((await requestRow(request.requestId))?.status).toBe("cancelled");
	});
});
