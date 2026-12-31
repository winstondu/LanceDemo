import { MAX_PIN_FAILURES, STAFF_CODE_TTL_MS, endpoints } from "@lance/shared";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { sessions, staff, staffCodes } from "../../src/db/schema";
import { db } from "../../src/lib/db";
import { call } from "../helpers";
import { ADMIN, OTHER_ADMIN, PINS, adminOn, boundPhone, loadFixture, newPhone } from "./fixture";

beforeAll(loadFixture);

const pin = (phone: { installation: string }, staffId: string, value: string, propertyId = "p1") =>
	call("POST", "/api/auth/pin", { installation: phone.installation, body: { propertyId, staffId, pin: value } });

describe("installations", () => {
	it("registers each phone separately and stores only a hash of its secret", async () => {
		const a = await newPhone("Chrome on macOS");
		const b = await newPhone();
		expect(a.installationId).not.toBe(b.installationId);
		const row = await db().query.installations.findFirst({ where: (t, { eq }) => eq(t.id, a.installationId) });
		expect(row?.label).toBe("Chrome on macOS");
		expect(a.installation).not.toContain(row!.secretHash);
		expect(row!.secretHash).toMatch(/^[0-9a-f]{64}$/);
	});
	it("starts unbound: no properties, and no staff names for any hotel", async () => {
		const phone = await newPhone();
		const mine = await call("GET", "/api/installations/me/properties", { installation: phone.installation });
		expect(mine.json).toEqual({ properties: [] });
		const names = await call("GET", "/api/properties/p1/staff", { installation: phone.installation });
		expect(names.status).toBe(403);
		expect(names.json.error.code).toBe("PHONE_NOT_BOUND");
	});
	it("refuses a wrong installation secret", async () => {
		const phone = await newPhone();
		const res = await call("GET", "/api/installations/me/properties", { installation: `${phone.installationId}.wrong` });
		expect(res.json.error.code).toBe("INSTALLATION_REQUIRED");
	});
});

describe("admin login and binding", () => {
	it("refuses wrong credentials", async () => {
		const phone = await newPhone();
		for (const body of [{ ...ADMIN, password: "nope" }, { username: "nobody@lance.live", password: "lance" }]) {
			const res = await call("POST", "/api/auth/admin", { installation: phone.installation, body });
			expect(res.status).toBe(401);
			expect(res.json.error.code).toBe("WRONG_CREDENTIALS");
		}
	});
	it("logs in on an unbound phone with nothing selected, and the admin chooses which hotel to bind", async () => {
		const phone = await newPhone();
		const login = await call("POST", "/api/auth/admin", { installation: phone.installation, body: { username: " Winston@Lance.live ", password: ADMIN.password } });
		expect(login.status).toBe(200);
		expect(login.json.selectedPropertyId).toBeNull();
		expect(login.json.admin).toEqual({ id: "a1", username: ADMIN.username, name: "Winston" });
		expect(login.json.properties.map((p: any) => [p.id, p.boundToThisPhone, p.floorCount, p.roomCount])).toEqual([
			["p1", false, 2, 3],
			["p2", false, 0, 0],
		]);
		const token = login.json.session.token;
		const auth = { installation: phone.installation, token };

		// nothing is bound by logging in alone
		expect((await call("GET", "/api/installations/me/properties", auth)).json.properties).toEqual([]);
		// hotel-scoped admin tools need a selected hotel
		expect((await call("GET", "/api/admin/staff", auth)).json.error.code).toBe("NO_PROPERTY_SELECTED");
		expect((await call("POST", "/api/staff", { ...auth, body: { name: "X", role: "housekeeper" } })).json.error.code).toBe("NO_PROPERTY_SELECTED");

		const bound = await call("POST", "/api/admin/properties/p2/bind", auth);
		expect(bound.json).toMatchObject({ property: { id: "p2", name: "Annex" }, selectedPropertyId: "p2", boundToThisPhone: true });
		expect((await call("GET", "/api/installations/me/properties", auth)).json.properties.map((p: any) => p.id)).toEqual(["p2"]);
		const me = await call("GET", "/api/auth/me", auth);
		expect(me.json).toMatchObject({ kind: "admin", selectedPropertyId: "p2" });
		expect(endpoints.me.response.safeParse(me.json).success).toBe(true);

		// select another hotel without binding it
		const selected = await call("POST", "/api/admin/properties/p1/select", auth);
		expect(selected.json).toMatchObject({ selectedPropertyId: "p1", boundToThisPhone: false });
		expect((await call("GET", "/api/admin/properties", auth)).json).toMatchObject({
			selectedPropertyId: "p1",
			properties: [{ id: "p1", boundToThisPhone: false }, { id: "p2", boundToThisPhone: true }],
		});
		expect((await call("GET", "/api/installations/me/properties", auth)).json.properties.map((p: any) => p.id)).toEqual(["p2"]);
	});
	it("does not let an admin bind, select or log in to a hotel they do not manage", async () => {
		const phone = await boundPhone("p1");
		const token = await adminOn(phone, { admin: OTHER_ADMIN });
		const auth = { installation: phone.installation, token };
		expect((await call("GET", "/api/admin/properties", auth)).json.properties.map((p: any) => p.id)).toEqual(["p2"]);
		for (const action of ["bind", "select"]) {
			const res = await call("POST", `/api/admin/properties/p1/${action}`, auth);
			expect(res.status).toBe(403);
			expect(res.json.error.code).toBe("WRONG_PROPERTY");
		}
		expect((await call("POST", "/api/admin/properties/nope/bind", auth)).status).toBe(404);
		const login = await call("POST", "/api/auth/admin", { installation: phone.installation, body: { ...OTHER_ADMIN, propertyId: "p1" } });
		expect(login.json.error.code).toBe("WRONG_PROPERTY");
	});
	it("logs in from a bound hotel with that hotel selected, and refuses one this phone is not bound to", async () => {
		const phone = await boundPhone("p1");
		const ok = await call("POST", "/api/auth/admin", { installation: phone.installation, body: { ...ADMIN, propertyId: "p1" } });
		expect(ok.json.selectedPropertyId).toBe("p1");
		const staffList = await call("GET", "/api/admin/staff", { installation: phone.installation, token: ok.json.session.token });
		expect(staffList.status).toBe(200);
		expect(staffList.json.staff.map((s: any) => s.id)).toEqual(["s_sup", "s_maya", "s_sam", "s_nia", "s_gone"]);
		const refused = await call("POST", "/api/auth/admin", { installation: phone.installation, body: { ...ADMIN, propertyId: "p2" } });
		expect(refused.json.error.code).toBe("PHONE_NOT_BOUND");
	});
	it("keeps the session on the phone that created it", async () => {
		const phone = await boundPhone("p1");
		const token = await adminOn(phone);
		const other = await newPhone();
		const res = await call("GET", "/api/admin/properties", { installation: other.installation, token });
		expect(res.json.error.code).toBe("SESSION_REQUIRED");
	});
});

describe("staff names for sign-on", () => {
	it("lists active staff of a bound hotel only", async () => {
		const phone = await boundPhone("p1");
		const res = await call("GET", "/api/properties/p1/staff", { installation: phone.installation });
		expect(res.status).toBe(200);
		expect(res.json.property).toMatchObject({ id: "p1", name: "Demo Hotel", floorCount: 2, roomCount: 3 });
		expect(res.json.staff.map((s: any) => [s.id, s.initials, s.hasPin, s.locked, s.onShift])).toEqual([
			["s_sup", "JB", true, false, true],
			["s_maya", "MC", true, false, true],
			["s_sam", "SO", true, false, false],
			["s_nia", "NB", false, false, false],
		]);
		expect(JSON.stringify(res.json)).not.toContain("pbkdf2");
		const other = await call("GET", "/api/properties/p2/staff", { installation: phone.installation });
		expect(other.json.error.code).toBe("PHONE_NOT_BOUND");
	});
});

describe("PIN sign-on", () => {
	it("signs on with the right PIN and returns the session, the person and the hotel", async () => {
		const phone = await boundPhone("p1");
		const res = await pin(phone, "s_maya", PINS.s_maya);
		expect(res.status).toBe(200);
		expect(endpoints.pinLogin.response.safeParse(res.json).success).toBe(true);
		expect(res.json.staff).toMatchObject({ id: "s_maya", role: "housekeeper", shift: { id: "sh_maya" } });
		expect(res.json.property).toMatchObject({ id: "p1", serviceDate: "2026-10-22" });
		const me = await call("GET", "/api/auth/me", { installation: phone.installation, token: res.json.session.token });
		expect(me.json).toMatchObject({ kind: "staff", staff: { id: "s_maya" }, property: { id: "p1" } });
	});
	it("only works from a phone bound to that hotel, and only for that hotel's staff", async () => {
		const unbound = await newPhone();
		expect((await pin(unbound, "s_maya", PINS.s_maya)).json.error.code).toBe("PHONE_NOT_BOUND");
		const annex = await boundPhone("p2");
		expect((await pin(annex, "s_maya", PINS.s_maya)).json.error.code).toBe("PHONE_NOT_BOUND");
		// Maya is not staff of the Annex, even from a phone bound there
		expect((await pin(annex, "s_maya", PINS.s_maya, "p2")).status).toBe(404);
		expect((await pin(annex, "s2_lee", PINS.s2_lee, "p2")).status).toBe(200);
		const p1 = await boundPhone("p1");
		expect((await pin(p1, "s_gone", "0000")).status).toBe(404);
		expect((await pin(p1, "s_maya", "12")).json.error.code).toBe("VALIDATION");
	});
	it("says so when the account has no PIN yet", async () => {
		const phone = await boundPhone("p1");
		const res = await pin(phone, "s_nia", "0000");
		expect(res.status).toBe(409);
		expect(res.json.error.code).toBe("PIN_NOT_SET");
	});
	it("counts wrong PINs, resets the count on success, and locks on the fifth failure", async () => {
		const phone = await boundPhone("p1");
		const first = await pin(phone, "s_sam", "0000");
		expect(first.status).toBe(401);
		expect(first.json.error).toMatchObject({ code: "WRONG_PIN", values: { attemptsLeft: 4 } });
		expect((await pin(phone, "s_sam", "0000")).json.error.values.attemptsLeft).toBe(3);
		expect((await pin(phone, "s_sam", PINS.s_sam)).status).toBe(200);
		expect((await db().query.staff.findFirst({ where: eq(staff.id, "s_sam") }))?.failedPinCount).toBe(0);

		for (let left = MAX_PIN_FAILURES - 1; left >= 1; left--) {
			expect((await pin(phone, "s_sam", "0000")).json.error).toMatchObject({ code: "WRONG_PIN", values: { attemptsLeft: left } });
		}
		const fifth = await pin(phone, "s_sam", "0000");
		expect(fifth.status).toBe(403);
		expect(fifth.json.error.code).toBe("PIN_LOCKED");
		// the correct PIN no longer works, from any bound phone
		expect((await pin(phone, "s_sam", PINS.s_sam)).json.error.code).toBe("PIN_LOCKED");
		expect((await pin(await boundPhone("p1"), "s_sam", PINS.s_sam)).json.error.code).toBe("PIN_LOCKED");
		const listed = await call("GET", "/api/properties/p1/staff", { installation: phone.installation });
		expect(listed.json.staff.find((s: any) => s.id === "s_sam").locked).toBe(true);
	});
});

describe("logout and roles", () => {
	it("ends the session", async () => {
		const phone = await boundPhone("p1");
		const { token } = (await pin(phone, "s_maya", PINS.s_maya)).json.session;
		const auth = { installation: phone.installation, token };
		expect((await call("POST", "/api/auth/logout", auth)).json).toEqual({});
		expect((await call("GET", "/api/auth/me", auth)).json.error.code).toBe("SESSION_REQUIRED");
		expect(await db().select().from(sessions).where(eq(sessions.installationId, phone.installationId))).toEqual([]);
	});
	it("keeps staff, including supervisors, out of every admin endpoint", async () => {
		const phone = await boundPhone("p1");
		const { token } = (await pin(phone, "s_sup", PINS.s_sup)).json.session;
		const auth = { installation: phone.installation, token };
		const attempts: Array<["GET" | "POST", string, unknown?]> = [
			["GET", "/api/admin/properties"],
			["POST", "/api/admin/properties/p1/bind"],
			["POST", "/api/admin/properties/p1/select"],
			["GET", "/api/admin/staff"],
			["POST", "/api/staff", { name: "X", role: "housekeeper" }],
			["POST", "/api/staff/s_maya/codes"],
			["GET", "/api/admin/notifications"],
			["POST", "/api/admin/notifications/inst_x/revoke"],
			["POST", "/api/admin/notifications/inst_x/ok"],
			["GET", "/api/admin/codes"],
			["POST", "/api/admin/codes/code_x/revoke"],
			["POST", "/api/access-requests/resolve", { code: "ABCD2345" }],
			["POST", "/api/access-requests/req_x/decision", { phone: "approved", user: null }],
		];
		for (const [method, path, body] of attempts) {
			const res = await call(method, path, { ...auth, body: method === "POST" ? (body ?? {}) : undefined });
			expect(res.status, path).toBe(403);
			expect(res.json.error.code, path).toBe("ADMIN_REQUIRED");
		}
	});
});

describe("one-time staff codes (Flows C and D)", () => {
	async function adminAuth() {
		const phone = await boundPhone("p1");
		return { phone, auth: { installation: phone.installation, token: await adminOn(phone, { bind: "p1" }) } };
	}

	it("creates an account ahead of time with a 7-day one-time code, which the person turns into a PIN on a bound phone", async () => {
		const { auth } = await adminAuth();
		const before = Date.now();
		const created = await call("POST", "/api/staff", { ...auth, body: { name: "  Ana Lima ", role: "housekeeper" } });
		expect(created.status).toBe(200);
		expect(endpoints.createStaff.response.safeParse(created.json).success).toBe(true);
		const { staff: person, code } = created.json;
		expect(person).toMatchObject({ name: "Ana Lima", initials: "AL", role: "housekeeper", hasPin: false, onShift: true, activeCode: { purpose: "first_login" } });
		expect(["sage", "mauve", "slate", "clay"]).not.toContain(person.avatarColor); // the next free colour
		expect(code.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
		expect(code.purpose).toBe("first_login");
		expect(code.expiresAt).toBeGreaterThanOrEqual(before + STAFF_CODE_TTL_MS);
		expect(code.expiresAt).toBeLessThanOrEqual(Date.now() + STAFF_CODE_TTL_MS);
		// only the hash is stored
		const stored = await db().select().from(staffCodes).where(eq(staffCodes.staffId, person.id));
		expect(JSON.stringify(stored)).not.toContain(code.code.replace("-", ""));

		// nor does it work at another hotel
		const annex = await boundPhone("p2");
		expect((await call("POST", "/api/auth/code", { installation: annex.installation, body: { propertyId: "p2", code: code.code } })).json.error.code).toBe("CODE_INVALID");

		const phone = await boundPhone("p1");
		expect((await pin(phone, person.id, "5555")).json.error.code).toBe("PIN_NOT_SET");
		const checked = await call("POST", "/api/auth/code", { installation: phone.installation, body: { propertyId: "p1", code: code.code.toLowerCase().replace("-", " ") } });
		expect(endpoints.codeCheck.response.safeParse(checked.json).success).toBe(true);
		expect(checked.json).toMatchObject({ staff: { id: person.id, name: "Ana Lima", role: "housekeeper" }, purpose: "first_login", property: { id: "p1" }, phoneBound: true });
		// checking does not consume it
		const signedOn = await call("POST", "/api/auth/pin/create", { installation: phone.installation, body: { propertyId: "p1", code: code.code, pin: "5555" } });
		expect(signedOn.status).toBe(200);
		expect(signedOn.json.staff).toMatchObject({ id: person.id, hasPin: true });
		expect((await call("GET", "/api/auth/me", { installation: phone.installation, token: signedOn.json.session.token })).json.kind).toBe("staff");

		// one time only
		const again = await call("POST", "/api/auth/pin/create", { installation: phone.installation, body: { propertyId: "p1", code: code.code, pin: "6666" } });
		expect(again.status).toBe(409);
		expect(again.json.error.code).toBe("CODE_USED");
		expect((await call("POST", "/api/auth/code", { installation: phone.installation, body: { propertyId: "p1", code: code.code } })).json.error.code).toBe("CODE_USED");
		expect((await pin(phone, person.id, "5555")).status).toBe(200);
		expect((await pin(phone, person.id, "6666")).json.error.code).toBe("WRONG_PIN");
	});

	it("a code needs no approval: on an unbound phone it finds the hotel, and creating the PIN binds the phone and notifies the admins, who can revoke", async () => {
		const { auth } = await adminAuth();
		const { staff: person, code } = (await call("POST", "/api/staff", { ...auth, body: { name: "Nora Quist", role: "housekeeper" } })).json;
		const notifications = async (who = auth) => (await call("GET", "/api/admin/notifications", who)).json.notifications as any[];
		const hotelsOf = async (phone: { installation: string }) => (await call("GET", "/api/installations/me/properties", { installation: phone.installation })).json.properties.map((p: any) => p.id);
		const before = (await notifications()).length;

		// checking finds the hotel from the code and binds nothing
		const fresh = await newPhone("Nora's phone");
		expect((await call("POST", "/api/auth/code", { installation: fresh.installation, body: { code: "ZZZZ-ZZZZ" } })).json.error.code).toBe("CODE_INVALID");
		const checked = await call("POST", "/api/auth/code", { installation: fresh.installation, body: { code: code.code } });
		expect(checked.status).toBe(200);
		expect(checked.json).toMatchObject({ staff: { id: person.id, name: "Nora Quist" }, purpose: "first_login", property: { id: "p1", name: "Demo Hotel" }, phoneBound: false });
		expect(await hotelsOf(fresh)).toEqual([]);
		expect((await pin(fresh, "s_maya", PINS.s_maya)).json.error.code).toBe("PHONE_NOT_BOUND");
		expect(await notifications()).toHaveLength(before);
		// a code restricted to the wrong hotel is refused
		expect((await call("POST", "/api/auth/pin/create", { installation: fresh.installation, body: { propertyId: "p2", code: code.code, pin: "2468" } })).json.error.code).toBe("CODE_INVALID");

		// creating the PIN consumes the code, binds the phone and signs on, with no admin step
		const signedOn = await call("POST", "/api/auth/pin/create", { installation: fresh.installation, body: { code: code.code, pin: "2468" } });
		expect(signedOn.status).toBe(200);
		expect(signedOn.json).toMatchObject({ staff: { id: person.id, hasPin: true }, property: { id: "p1" } });
		expect(await hotelsOf(fresh)).toEqual(["p1"]);
		const binding = await db().query.installationProperties.findFirst({ where: (t, { eq }) => eq(t.installationId, fresh.installationId) });
		expect(binding).toMatchObject({ propertyId: "p1", boundByAdminId: "a1", boundByCodeStaffId: person.id, revokedAt: null });

		// the hotel's admins are told
		const listed = await notifications();
		expect(endpoints.adminNotifications.response.safeParse({ notifications: listed }).success).toBe(true);
		expect(listed).toHaveLength(before + 1);
		expect(listed[0]).toMatchObject({ id: fresh.installationId, kind: "phone_bound_by_code", staff: { id: person.id }, message: "Nora Quist set up a new phone with their code", phoneLabel: "Nora's phone", revokedAt: null });
		// an admin of another hotel neither sees it nor can revoke it
		const annexPhone = await boundPhone("p2");
		const other = { installation: annexPhone.installation, token: await adminOn(annexPhone, { bind: "p2", admin: OTHER_ADMIN }) };
		expect(await notifications(other)).toEqual([]);
		expect((await call("POST", `/api/admin/notifications/${fresh.installationId}/revoke`, other)).status).toBe(404);
		expect(await hotelsOf(fresh)).toEqual(["p1"]);

		// a code used on a phone that is already bound tells nobody
		const reset = (await call("POST", `/api/staff/${person.id}/codes`, auth)).json.code;
		expect(reset.purpose).toBe("pin_reset");
		const bound = await boundPhone("p1");
		expect((await call("POST", "/api/auth/pin/create", { installation: bound.installation, body: { propertyId: "p1", code: reset.code, pin: "1357" } })).status).toBe(200);
		expect(await notifications()).toHaveLength(before + 1);

		// revoke: the phone loses the hotel and its session; the person and the PIN stay
		const revoked = await call("POST", `/api/admin/notifications/${fresh.installationId}/revoke`, auth);
		expect(revoked.status).toBe(200);
		expect(revoked.json.notification).toMatchObject({ id: fresh.installationId, staff: { id: person.id } });
		expect(revoked.json.notification.revokedAt).toBeGreaterThan(0);
		expect(await hotelsOf(fresh)).toEqual([]);
		expect((await call("GET", "/api/auth/me", { installation: fresh.installation, token: signedOn.json.session.token })).status).toBe(401);
		expect((await pin(bound, person.id, "1357")).status).toBe(200);
		expect((await notifications())[0]).toMatchObject({ id: fresh.installationId, revokedAt: revoked.json.notification.revokedAt });
		// revoking again changes nothing
		expect((await call("POST", `/api/admin/notifications/${fresh.installationId}/revoke`, auth)).json.notification.revokedAt).toBe(revoked.json.notification.revokedAt);

		// a PIN reset code sets a revoked phone up again, and that is a new notification
		const again = (await call("POST", `/api/staff/${person.id}/codes`, auth)).json.code;
		expect((await call("POST", "/api/auth/pin/create", { installation: fresh.installation, body: { code: again.code, pin: "9753" } })).status).toBe(200);
		expect((await notifications())[0]).toMatchObject({ id: fresh.installationId, revokedAt: null });
	});

	it("Ok acknowledges a notification on the server; Revoke stays possible, and a new binding is a new notification", async () => {
		const { auth } = await adminAuth();
		const { staff: person, code } = (await call("POST", "/api/staff", { ...auth, body: { name: "Okay Olsen", role: "housekeeper" } })).json;
		const fresh = await newPhone("Okay's phone");
		expect((await call("POST", "/api/auth/pin/create", { installation: fresh.installation, body: { code: code.code, pin: "2468" } })).status).toBe(200);
		const mine = async (who = auth) => ((await call("GET", "/api/admin/notifications", who)).json.notifications as any[]).find((n) => n.id === fresh.installationId);
		expect(await mine()).toMatchObject({ acknowledgedAt: null, revokedAt: null });

		// another hotel's admin cannot answer it
		const annexPhone = await boundPhone("p2");
		const other = { installation: annexPhone.installation, token: await adminOn(annexPhone, { bind: "p2", admin: OTHER_ADMIN }) };
		expect((await call("POST", `/api/admin/notifications/${fresh.installationId}/ok`, other)).status).toBe(404);
		expect((await call("POST", "/api/admin/notifications/inst_nope/ok", auth)).status).toBe(404);

		const ok = await call("POST", `/api/admin/notifications/${fresh.installationId}/ok`, auth);
		expect(ok.status).toBe(200);
		expect(endpoints.acknowledgeAdminNotification.response.safeParse(ok.json).success).toBe(true);
		expect(ok.json.notification.acknowledgedAt).toBeGreaterThan(0);
		expect(ok.json.notification.revokedAt).toBeNull();
		// it is stored: a second admin login on another phone sees it answered, and Ok again changes nothing
		const elsewhere = await boundPhone("p1");
		const second = { installation: elsewhere.installation, token: await adminOn(elsewhere, { bind: "p1" }) };
		expect((await mine(second)).acknowledgedAt).toBe(ok.json.notification.acknowledgedAt);
		expect((await call("POST", `/api/admin/notifications/${fresh.installationId}/ok`, second)).json.notification.acknowledgedAt).toBe(ok.json.notification.acknowledgedAt);
		const row = await db().query.installationProperties.findFirst({ where: (t, { eq }) => eq(t.installationId, fresh.installationId) });
		expect(row).toMatchObject({ acknowledgedByAdminId: "a1", revokedAt: null });
		// the phone still works, and can still be revoked
		expect((await pin(fresh, person.id, "2468")).status).toBe(200);
		const revoked = await call("POST", `/api/admin/notifications/${fresh.installationId}/revoke`, auth);
		expect(revoked.json.notification.revokedAt).toBeGreaterThan(0);
		expect((await pin(fresh, person.id, "2468")).json.error.code).toBe("PHONE_NOT_BOUND");
		// Ok on a revoked one is a no-op
		expect((await call("POST", `/api/admin/notifications/${fresh.installationId}/ok`, auth)).json.notification.acknowledgedAt).toBe(ok.json.notification.acknowledgedAt);

		// the same phone set up again by a new code: a new, unanswered notification
		const again = (await call("POST", `/api/staff/${person.id}/codes`, auth)).json.code;
		expect((await call("POST", "/api/auth/pin/create", { installation: fresh.installation, body: { code: again.code, pin: "9753" } })).status).toBe(200);
		expect(await mine()).toMatchObject({ acknowledgedAt: null, revokedAt: null });
	});

	it("Review codes: lists every code of the hotel with its state, and an unused code can be revoked", async () => {
		const { auth, phone } = await adminAuth();
		const { staff: person, code } = (await call("POST", "/api/staff", { ...auth, body: { name: "Una Unused", role: "housekeeper" } })).json;
		const codes = async (who = auth) => (await call("GET", "/api/admin/codes", who)).json.codes as any[];
		const listed = await call("GET", "/api/admin/codes", auth);
		expect(listed.status).toBe(200);
		expect(endpoints.adminCodes.response.safeParse(listed.json).success).toBe(true);
		// newest first, and nothing of the code itself or its hash
		expect(listed.json.codes[0]).toMatchObject({ staff: { id: person.id, name: "Una Unused" }, purpose: "first_login", state: "unused", issuedBy: "Winston", usedAt: null, revokedAt: null, boundPhone: false, phoneStillBound: false, pinFromThisCode: false, canRevoke: true });
		expect(JSON.stringify(listed.json)).not.toContain(code.code.replace("-", ""));
		expect(JSON.stringify(listed.json)).not.toMatch(/hash/i);
		const id = listed.json.codes[0].id;

		// only this hotel's
		const annexPhone = await boundPhone("p2");
		const other = { installation: annexPhone.installation, token: await adminOn(annexPhone, { bind: "p2", admin: OTHER_ADMIN }) };
		expect((await codes(other)).some((c) => c.id === id)).toBe(false);
		expect((await call("POST", `/api/admin/codes/${id}/revoke`, other)).status).toBe(404);
		expect((await call("POST", "/api/admin/codes/code_nope/revoke", auth)).status).toBe(404);

		const revoked = await call("POST", `/api/admin/codes/${id}/revoke`, auth);
		expect(revoked.status).toBe(200);
		expect(endpoints.revokeAdminCode.response.safeParse(revoked.json).success).toBe(true);
		expect(revoked.json.code).toMatchObject({ id, state: "revoked", canRevoke: false });
		expect(revoked.json.code.revokedAt).toBeGreaterThan(0);
		// it no longer works, on a bound phone or an unbound one, and the person is told why
		const fresh = await newPhone();
		for (const who of [phone, fresh]) {
			const checked = await call("POST", "/api/auth/code", { installation: who.installation, body: { code: code.code } });
			expect(checked.status).toBe(409);
			expect(checked.json.error.code).toBe("CODE_REVOKED");
			expect((await call("POST", "/api/auth/pin/create", { installation: who.installation, body: { code: code.code, pin: "1234" } })).json.error.code).toBe("CODE_REVOKED");
		}
		// the account is kept, without a PIN and without a usable code
		const staffList = (await call("GET", "/api/admin/staff", auth)).json.staff as any[];
		expect(staffList.find((s) => s.id === person.id)).toMatchObject({ hasPin: false, activeCode: null });
		// revoking again changes nothing
		expect((await call("POST", `/api/admin/codes/${id}/revoke`, auth)).json.code.revokedAt).toBe(revoked.json.code.revokedAt);

		// an expired, unused code is already dead: nothing to revoke
		const late = (await call("POST", `/api/staff/${person.id}/codes`, auth)).json;
		await db().update(staffCodes).set({ expiresAt: Date.now() - 1 }).where(eq(staffCodes.codeHash, (await db().select().from(staffCodes).where(eq(staffCodes.staffId, person.id))).find((r) => r.revokedAt === null)!.codeHash));
		const expired = (await codes()).find((c) => c.staff.id === person.id && c.state === "expired");
		expect(expired).toMatchObject({ canRevoke: false });
		expect((await call("POST", `/api/admin/codes/${expired.id}/revoke`, auth)).json.error.code).toBe("CODE_EXPIRED");
		expect(late.code.purpose).toBe("first_login");
	});

	it("Review codes: revoking a used code removes the PIN it created, signs the person off and unbinds the phone it set up", async () => {
		const { auth } = await adminAuth();
		const { staff: person, code } = (await call("POST", "/api/staff", { ...auth, body: { name: "Rhea Revoked", role: "housekeeper" } })).json;
		const codesOf = async () => ((await call("GET", "/api/admin/codes", auth)).json.codes as any[]).filter((c) => c.staff.id === person.id);
		const hotelsOf = async (who: { installation: string }) => (await call("GET", "/api/installations/me/properties", { installation: who.installation })).json.properties.map((p: any) => p.id);
		const fresh = await newPhone("Rhea's phone");
		const signedOn = await call("POST", "/api/auth/pin/create", { installation: fresh.installation, body: { code: code.code, pin: "2468" } });
		expect(signedOn.status).toBe(200);
		// a second session of the same person on a phone the admin bound
		const bound = await boundPhone("p1");
		const second = await pin(bound, person.id, "2468");
		expect(second.status).toBe(200);

		const [used] = await codesOf();
		expect(used).toMatchObject({ state: "used", boundPhone: true, phoneStillBound: true, pinFromThisCode: true, canRevoke: true });
		expect(used.usedAt).toBeGreaterThan(0);

		const revoked = await call("POST", `/api/admin/codes/${used.id}/revoke`, auth);
		expect(revoked.status).toBe(200);
		expect(revoked.json.code).toMatchObject({ state: "revoked", boundPhone: true, phoneStillBound: false, pinFromThisCode: false, canRevoke: false });
		// the PIN is gone and every session of the person has ended
		expect((await db().query.staff.findFirst({ where: (t, { eq }) => eq(t.id, person.id) }))?.pinHash).toBeNull();
		expect((await pin(bound, person.id, "2468")).json.error.code).toBe("PIN_NOT_SET");
		expect((await call("GET", "/api/auth/me", { installation: bound.installation, token: second.json.session.token })).status).toBe(401);
		expect((await call("GET", "/api/auth/me", { installation: fresh.installation, token: signedOn.json.session.token })).status).toBe(401);
		// the phone it set up is unbound, and the notification shows that
		expect(await hotelsOf(fresh)).toEqual([]);
		expect(await hotelsOf(bound)).toEqual(["p1"]);
		const note = ((await call("GET", "/api/admin/notifications", auth)).json.notifications as any[]).find((n) => n.id === fresh.installationId);
		expect(note.revokedAt).toBeGreaterThan(0);
		// the account is kept and can be given a new code
		const staffList = (await call("GET", "/api/admin/staff", auth)).json.staff as any[];
		expect(staffList.find((s) => s.id === person.id)).toMatchObject({ name: "Rhea Revoked", hasPin: false });
		expect((await call("POST", `/api/staff/${person.id}/codes`, auth)).json.code.purpose).toBe("first_login");
	});

	it("Review codes: revoking an older used code keeps a PIN that a later code created, and only unbinds the phone the older code set up", async () => {
		const { auth } = await adminAuth();
		const { staff: person, code } = (await call("POST", "/api/staff", { ...auth, body: { name: "Nell Newer", role: "housekeeper" } })).json;
		const codesOf = async () => ((await call("GET", "/api/admin/codes", auth)).json.codes as any[]).filter((c) => c.staff.id === person.id);
		const hotelsOf = async (who: { installation: string }) => (await call("GET", "/api/installations/me/properties", { installation: who.installation })).json.properties.map((p: any) => p.id);
		const fresh = await newPhone("Nell's phone");
		expect((await call("POST", "/api/auth/pin/create", { installation: fresh.installation, body: { code: code.code, pin: "2468" } })).status).toBe(200);
		// a later reset code, used on a phone the admin bound, replaces the PIN
		const reset = (await call("POST", `/api/staff/${person.id}/codes`, auth)).json.code;
		const bound = await boundPhone("p1");
		const later = await call("POST", "/api/auth/pin/create", { installation: bound.installation, body: { propertyId: "p1", code: reset.code, pin: "1357" } });
		expect(later.status).toBe(200);

		const [newer, older] = await codesOf();
		expect(newer).toMatchObject({ purpose: "pin_reset", state: "used", boundPhone: false, pinFromThisCode: true });
		expect(older).toMatchObject({ purpose: "first_login", state: "used", boundPhone: true, phoneStillBound: true, pinFromThisCode: false, canRevoke: true });

		expect((await call("POST", `/api/admin/codes/${older.id}/revoke`, auth)).json.code).toMatchObject({ state: "revoked", phoneStillBound: false });
		// the newer PIN and the session it opened are untouched
		expect((await pin(bound, person.id, "1357")).status).toBe(200);
		expect((await call("GET", "/api/auth/me", { installation: bound.installation, token: later.json.session.token })).status).toBe(200);
		// only the phone the older code set up is gone
		expect(await hotelsOf(fresh)).toEqual([]);
		expect(await hotelsOf(bound)).toEqual(["p1"]);
		// and the newer code can still be revoked, which now does remove the PIN
		expect((await call("POST", `/api/admin/codes/${newer.id}/revoke`, auth)).json.code.state).toBe("revoked");
		expect((await pin(bound, person.id, "1357")).json.error.code).toBe("PIN_NOT_SET");
	});

	it("refuses unknown and expired codes", async () => {
		const { auth, phone } = await adminAuth();
		const { staff: person, code } = (await call("POST", "/api/staff", { ...auth, body: { name: "Late Larry", role: "maintenance" } })).json;
		expect((await call("POST", "/api/auth/code", { installation: phone.installation, body: { propertyId: "p1", code: "ZZZZ-ZZZZ" } })).status).toBe(404);
		await db().update(staffCodes).set({ expiresAt: Date.now() - 1 }).where(eq(staffCodes.staffId, person.id));
		for (const [path, body] of [["/api/auth/code", {}], ["/api/auth/pin/create", { pin: "1234" }]] as const) {
			const res = await call("POST", path, { installation: phone.installation, body: { propertyId: "p1", code: code.code, ...body } });
			expect(res.status).toBe(409);
			expect(res.json.error.code).toBe("CODE_EXPIRED");
		}
	});

	it("issues a first-login code while there is no PIN, and a new code voids the earlier one", async () => {
		const { auth, phone } = await adminAuth();
		const first = await call("POST", "/api/staff/s_nia/codes", auth);
		expect(first.json).toMatchObject({ staff: { id: "s_nia", activeCode: { purpose: "first_login" } }, code: { purpose: "first_login" } });
		const second = await call("POST", "/api/staff/s_nia/codes", auth);
		expect(second.json.code.code).not.toBe(first.json.code.code);
		const old = await call("POST", "/api/auth/pin/create", { installation: phone.installation, body: { propertyId: "p1", code: first.json.code.code, pin: "7777" } });
		expect(old.json.error.code).toBe("CODE_EXPIRED");
		const ok = await call("POST", "/api/auth/pin/create", { installation: phone.installation, body: { propertyId: "p1", code: second.json.code.code, pin: "7777" } });
		expect(ok.status).toBe(200);
		const listed = (await call("GET", "/api/admin/staff", auth)).json.staff.find((s: any) => s.id === "s_nia");
		expect(listed).toMatchObject({ hasPin: true, activeCode: null });
	});

	it("unlocks a locked account with a PIN reset code (Flow D)", async () => {
		const { auth, phone } = await adminAuth();
		for (let i = 0; i < MAX_PIN_FAILURES; i++) await pin(phone, "s_sup", "0000");
		expect((await pin(phone, "s_sup", PINS.s_sup)).json.error.code).toBe("PIN_LOCKED");
		const listed = (await call("GET", "/api/admin/staff", auth)).json.staff.find((s: any) => s.id === "s_sup");
		expect(listed).toMatchObject({ locked: true, failedPinCount: MAX_PIN_FAILURES });
		expect(listed.lockedAt).toBeGreaterThan(0);

		const issued = await call("POST", "/api/staff/s_sup/codes", auth);
		expect(issued.json.code.purpose).toBe("pin_reset");
		expect((await call("POST", "/api/auth/code", { installation: phone.installation, body: { propertyId: "p1", code: issued.json.code.code } })).json.purpose).toBe("pin_reset");
		const reset = await call("POST", "/api/auth/pin/create", { installation: phone.installation, body: { propertyId: "p1", code: issued.json.code.code, pin: "9090" } });
		expect(reset.status).toBe(200);
		expect(reset.json.staff).toMatchObject({ id: "s_sup", locked: false });
		expect((await pin(phone, "s_sup", PINS.s_sup)).json.error).toMatchObject({ code: "WRONG_PIN", values: { attemptsLeft: 4 } });
		expect((await pin(phone, "s_sup", "9090")).status).toBe(200);
	});

	it("only issues codes for staff of the admin's selected hotel", async () => {
		const { auth } = await adminAuth();
		expect((await call("POST", "/api/staff/s2_lee/codes", auth)).status).toBe(404);
		expect((await call("POST", "/api/staff/nobody/codes", auth)).status).toBe(404);
		expect((await call("POST", "/api/staff/s_gone/codes", auth)).status).toBe(404);
	});
});
