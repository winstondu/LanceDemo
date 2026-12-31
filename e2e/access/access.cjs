#!/usr/bin/env node
/**
 * Access flows end to end in real browser tabs: node e2e/access/access.cjs
 *   LANCE_URL  target (default http://127.0.0.1:8787)
 *   ONLY=scan,reset   run some of the groups
 *
 * It RESETS THE DEMO at the start and at the end. IDs in brackets are checks from VERIFICATIONS.md.
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");
const { BASE_URL, OUT_DIR, launch, openPhone, browserStorage, assertNoBrowserStorage, shot, phoneState } = require("../lib.cjs");

const id = (testId) => `[data-testid="${testId}"]`;
const passed = [];
const failed = [];
const phones = [];
const ok = (condition, name, detail = "") => {
	(condition ? passed : failed).push(name);
	console.log(`${condition ? "ok  " : "FAIL"} ${name}${condition ? "" : ` ${detail}`}`);
};
const seen = async (page, testId, timeout = 10_000) => page.locator(`${id(testId)}:visible`).first().waitFor({ timeout });
const tap = async (page, testId) => page.locator(`${id(testId)}:visible`).last().click();
const fill = async (page, testId, value) => page.locator(`${id(testId)}:visible`).last().fill(value);
const text = async (page, testId) => (await page.locator(`${id(testId)}:visible`).last().innerText()).trim();
const bodyHas = async (page, value, timeout = 10_000) =>
	page.locator(`text=${value}`).locator("visible=true").first().waitFor({ timeout }).then(() => true, () => false);
const enterPin = async (page, pin) => {
	for (const digit of pin) await tap(page, `pin-key-${digit}`);
};
const post = async (route, body, headers = {}) => {
	const response = await fetch(`${BASE_URL}/api${route}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body ?? {}) });
	return { status: response.status, json: await response.json() };
};
const resetDemo = () => post("/demo/reset", { scope: "all" });

let browser;
let info;
async function phone(options) {
	const page = await openPhone(browser, options);
	phones.push(page);
	await seen(page, "first-screen");
	await page.waitForFunction(() => window.__lance.phone().installation !== null);
	return page;
}
async function adminLogin(page, password = info.admin.password) {
	await fill(page, "admin-username", info.admin.username);
	await fill(page, "admin-password", password);
	await tap(page, "admin-login-submit");
}
/** Bind a phone to a hotel by logging in as admin. Stays in the admin panel. */
async function bindAsAdmin(page, propertyId) {
	await tap(page, "bind-new-property");
	await tap(page, "bind-admin");
	await adminLogin(page);
	await seen(page, "admin-choose-hotel");
	await tap(page, `choose-hotel-${propertyId}`);
	await seen(page, "admin-panel");
}
/** A phone bound to `propertyId`, on the first screen. */
async function boundPhone(propertyId, options) {
	const page = await phone(options);
	await bindAsAdmin(page, propertyId);
	await tap(page, "admin-logout");
	await seen(page, `property-${propertyId}`);
	return page;
}
async function openRequest(admin, code) {
	await tap(admin, "admin-approve");
	await Promise.race([seen(admin, "approve-type"), seen(admin, "approve-scan")]);
	if (await admin.locator(`${id("enter-code-instead")}:visible`).count()) await tap(admin, "enter-code-instead").catch(() => {});
	await seen(admin, "approve-type");
	await fill(admin, "request-code-input", code);
	await tap(admin, "request-code-submit");
	await seen(admin, "review-request");
}
async function signUpForm(page, name, role) {
	await seen(page, "signup-form");
	await fill(page, "person-name", name);
	await tap(page, `role-${role}`);
	await tap(page, "signup-submit");
	await seen(page, "request-code");
	return text(page, "request-code");
}

const groups = {
	/**
	 * The database can refuse changes while reads still work (D1's daily write limit did, on the
	 * deployed demo). The server then answers 503 STORAGE_UNAVAILABLE with a plain sentence
	 * (apps/api/test/foundation.test.ts); here: the app shows a plain sentence whatever arrives,
	 * never the database's own words, and the same tap works once changes are accepted again.
	 */
	async refused(ctx) {
		const page = await phone();
		await tap(page, "bind-new-property");
		await tap(page, "bind-admin");
		await adminLogin(page);
		await seen(page, "admin-choose-hotel");
		const raw = "D1_ERROR: Your account has exceeded D1's free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue. See https://developers.cloudflare.com/d1/platform/limits/ for more details.";
		const answers = [
			{ status: 503, error: { code: "STORAGE_UNAVAILABLE", message: "The server can't save changes right now. Try again later." }, shows: "The server can't save changes right now. Try again later." },
			// what the server used to send; a future unexpected failure must not be shown as it is either
			{ status: 500, error: { code: "INTERNAL", message: raw }, shows: "Something went wrong on the server. Try again." },
		];
		for (const answer of answers) {
			const bind = (route) => route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify({ error: answer.error }) });
			await page.route("**/api/admin/properties/*/bind", bind);
			await tap(page, `choose-hotel-${ctx.hotel.id}`);
			ok(await bodyHas(page, answer.shows), `a refused bind (${answer.error.code}) is explained in plain words`);
			const shown = await page.locator("body").innerText();
			ok(!/D1_ERROR|free tier|cloudflare|paid plan/i.test(shown), `and nothing of the database's own message is shown (${answer.error.code})`, shown.slice(0, 300));
			if (answer === answers[0]) await shot(page, "access-00-bind-refused");
			await page.unroute("**/api/admin/properties/*/bind", bind);
		}
		ok((await phoneState(page)).installation !== null && !(await page.locator(`${id("admin-panel")}:visible`).count()), "the phone stays on the hotel list, not bound");
		await tap(page, `choose-hotel-${ctx.hotel.id}`);
		await seen(page, "admin-panel");
		ok(true, "the same tap binds the phone once changes are accepted again");
		await page.close();
	},

	async binding(ctx) {
		const page = await phone();
		await seen(page, "no-properties");
		ok(true, "[A1] a new tab has no properties and offers to bind one");
		await shot(page, "access-01-first");
		await tap(page, "bind-new-property");
		await seen(page, "bind-choice");
		await shot(page, "access-02-bind");
		await tap(page, "bind-admin");
		await adminLogin(page, "wrong");
		ok(await bodyHas(page, "That username or password isn't right."), "[A3] a wrong admin password is explained");
		ok((await phoneState(page)).session === null, "[A3] and nobody is logged in");
		await shot(page, "access-03-admin-login");
		await adminLogin(page);
		await seen(page, "admin-choose-hotel");
		await shot(page, "access-04-choose-hotel");
		await tap(page, `choose-hotel-${ctx.hotel.id}`);
		await seen(page, "admin-panel");
		ok((await text(page, "admin-hotel")) === ctx.hotel.name, "[A2] the admin chooses a hotel and the phone is bound to it");
		await shot(page, "access-05-admin-panel");

		// second hotel on the same phone
		await tap(page, "admin-change-hotel");
		await seen(page, "hotel-sheet");
		await shot(page, "access-06-change-hotel");
		await tap(page, `choose-hotel-${ctx.other.id}`);
		await page.waitForFunction((name) => [...document.querySelectorAll('[data-testid="admin-hotel"]')].some((e) => e.textContent === name), ctx.other.name);
		await tap(page, "admin-bind-phone");
		await page.locator(id("admin-bind-phone")).waitFor({ state: "detached" });
		await tap(page, "admin-logout");
		await seen(page, `property-${ctx.hotel.id}`);
		await seen(page, `property-${ctx.other.id}`);
		await shot(page, "access-07-two-properties");
		const names = async (hotel) => {
			await tap(page, `property-${hotel.id}`);
			await seen(page, `staff-${hotel.staff[0].id}`);
			const shown = await page.locator('[data-testid^="staff-"]:visible').count();
			await tap(page, "header-back");
			await seen(page, "first-screen");
			return shown;
		};
		ok((await names(ctx.hotel)) === ctx.hotel.staff.length && (await names(ctx.other)) === ctx.other.staff.length, "[A5] two hotels on one phone, each with only its own staff");
	},

	async requests(ctx) {
		const admin = await phone();
		await bindAsAdmin(admin, ctx.hotel.id);

		// [A4] phone only
		const phoneOnly = await phone();
		await tap(phoneOnly, "bind-new-property");
		await tap(phoneOnly, "bind-phone");
		await seen(phoneOnly, "request-code");
		const code = await text(phoneOnly, "request-code");
		ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code), "a typed code is shown");
		ok(
			(await bodyHas(phoneOnly, "Show this code to your admin")) &&
				(await bodyHas(phoneOnly, "Keep the app open and your phone on until you're approved. If you close the app, you'll need a new code.")),
			"the exact message is shown with the code",
		);
		await shot(phoneOnly, "access-10-request-code");

		await tap(admin, "admin-approve");
		await seen(admin, "approve-type");
		ok(await bodyHas(admin, "Type the code instead."), "[B8] without a camera the admin gets the typing screen");
		await fill(admin, "request-code-input", "zzzz9999");
		await tap(admin, "request-code-submit");
		ok(await bodyHas(admin, "No open request has that code."), "[B9] an invalid code is explained");
		await shot(admin, "access-11-invalid-code");
		await fill(admin, "request-code-input", code.toLowerCase().replace("-", ""));
		await tap(admin, "request-code-submit");
		await seen(admin, "review-request");
		ok((await text(admin, "review-hotel")) === ctx.hotel.name, "the review names the hotel");
		ok((await admin.locator(`${id("review-phone")}:visible`).count()) === 1 && (await admin.locator(`${id("review-person")}:visible`).count()) === 0, "[A4] a phone request shows only the phone");
		ok((await admin.locator(`${id("review-approve-phone")}:visible`).count()) === 0, "and only Approve and Reject");
		await seen(phoneOnly, "request-reviewing");
		ok(await bodyHas(phoneOnly, "Your admin is reviewing this."), "[B6] the requester sees that it is being reviewed");
		await shot(phoneOnly, "access-12-reviewing");

		// leaving the review and coming back to it
		await tap(admin, "header-back");
		await seen(admin, "admin-open-review");
		await tap(admin, "admin-open-review");
		await seen(admin, "review-request");
		ok(true, "an unfinished review can be reopened from the panel");

		await tap(admin, "review-approve");
		await seen(admin, "admin-panel");
		await seen(phoneOnly, "request-phone-approved");
		await shot(phoneOnly, "access-13-phone-approved");
		await tap(phoneOnly, "request-action-0");
		await seen(phoneOnly, "property-entry");
		await seen(phoneOnly, `staff-${ctx.hotel.staff[0].id}`);
		ok((await phoneOnly.locator('[data-testid^="staff-"]:visible').count()) === ctx.hotel.staff.length, "[A4] the hotel is added and no account was created");
		await tap(phoneOnly, "header-back");
		await seen(phoneOnly, `property-${ctx.hotel.id}`);

		// [B2] both, approved
		const both = await phone();
		await tap(both, "bind-new-property");
		await tap(both, "bind-signup");
		const bothCode = await signUpForm(both, "Nina Reyes", "housekeeper");
		await openRequest(admin, bothCode);
		ok((await admin.locator(`${id("review-phone")}:visible`).count()) === 1 && /Nina Reyes/.test(await text(admin, "review-person")) && /Housekeeper/.test(await text(admin, "review-person")), "[B2] a combined request shows the phone and the person");
		ok((await admin.locator('[data-testid^="review-approve"]:visible, [data-testid="review-reject"]:visible').count()) === 3 && !(await bodyHas(admin, "Approve only the person", 300)), "[B4] approving only the person is not offered");
		await shot(admin, "access-14-review-both");
		await tap(admin, "review-approve");
		await seen(both, "create-pin");
		ok(true, "approving both moves the requester to PIN creation without a refresh");
		await shot(both, "access-15-create-pin");
		await enterPin(both, "2468");
		await both.locator("text=Enter the same 4 digits again.").waitFor();
		await enterPin(both, "2469");
		await seen(both, "create-pin-error");
		ok((await phoneState(both)).session === null, "[C2] different PINs: asked again, nothing saved");
		await enterPin(both, "2468");
		await both.locator("text=Enter the same 4 digits again.").waitFor();
		await enterPin(both, "2468");
		await seen(both, "tab-work");
		ok((await phoneState(both)).session.staff.name === "Nina Reyes", "the new person is signed on and lands on My work");
		await shot(both, "access-16-signed-on");

		// [B3] both, only the phone approved
		const partly = await phone();
		await tap(partly, "bind-new-property");
		await tap(partly, "bind-signup");
		await openRequest(admin, await signUpForm(partly, "Omar Diaz", "maintenance"));
		await tap(admin, "review-approve-phone");
		await seen(partly, "request-person-rejected");
		ok(await bodyHas(partly, "Not approved"), "[B3] only the phone approved: the person sees Not approved");
		await shot(partly, "access-17-person-rejected");
		await tap(partly, "request-action-0");
		// ... and starts again, now as a person-only request ([B1])
		const userCode = await signUpForm(partly, "Omar Diaz", "maintenance");
		await openRequest(admin, userCode);
		ok((await admin.locator(`${id("review-phone")}:visible`).count()) === 0 && /Omar Diaz/.test(await text(admin, "review-person")), "[B1] signing up on a bound phone shows a new person only");
		await tap(admin, "review-reject");
		await seen(partly, "request-rejected");
		ok(true, "[B5] a rejected request says Not approved");
		await tap(partly, "request-action-0");
		await seen(partly, "signup-form");
		ok((await partly.locator(`${id("person-name")}:visible`).inputValue()) === "Omar Diaz", "[B5] and can start again with the details kept");

		// [B14] switch hotels, then open a request
		const elsewhere = await phone();
		await tap(elsewhere, "bind-new-property");
		await tap(elsewhere, "bind-phone");
		await seen(elsewhere, "request-code");
		await tap(admin, "admin-change-hotel");
		await tap(admin, `choose-hotel-${ctx.other.id}`);
		await admin.waitForFunction((name) => [...document.querySelectorAll('[data-testid="admin-hotel"]')].some((e) => e.textContent === name), ctx.other.name);
		await admin.locator(id("hotel-sheet")).waitFor({ state: "detached" });
		await openRequest(admin, await text(elsewhere, "request-code"));
		ok((await text(admin, "review-hotel")) === ctx.other.name, "[B14] after switching hotels the review names the new one");
		await tap(admin, "review-reject");
		await seen(elsewhere, "request-rejected");
	},

	async closing(ctx) {
		const admin = await phone();
		await bindAsAdmin(admin, ctx.hotel.id);
		const start = async () => {
			const page = await phone();
			await tap(page, "bind-new-property");
			await tap(page, "bind-phone");
			await seen(page, "request-code");
			// the socket is up once the server's first state has arrived
			await page.waitForTimeout(800);
			return page;
		};
		// [B11] reload while the admin is reviewing
		const reloaded = await start();
		await openRequest(admin, await text(reloaded, "request-code"));
		await reloaded.reload();
		await seen(reloaded, "first-screen");
		await seen(reloaded, "no-properties");
		await admin.waitForTimeout(500);
		await tap(admin, "review-approve");
		await seen(admin, "review-closed");
		ok(true, "[B11] reloading the requester's tab cancels the request at once, and approval is refused");
		await shot(admin, "access-20-review-closed");
		await tap(admin, "header-back");
		await seen(admin, "admin-panel");
		ok((await admin.locator(`${id("admin-open-review")}:visible`).count()) === 0, "and the panel no longer offers that review");

		// closing the tab
		const closed = await start();
		const closedCode = await text(closed, "request-code");
		await closed.close({ runBeforeUnload: true });
		await admin.waitForTimeout(800);
		await tap(admin, "admin-approve");
		await seen(admin, "approve-type");
		await fill(admin, "request-code-input", closedCode);
		await tap(admin, "request-code-submit");
		ok(await admin.locator("text=/no longer open|No open request/").first().waitFor({ timeout: 5000 }).then(() => true, () => false), "[B11] closing the tab voids the code");

		// [B12] a short drop survives
		const dropped = await start();
		await dropped.context().setOffline(true);
		await dropped.waitForTimeout(500);
		await dropped.context().setOffline(false);
		await dropped.waitForTimeout(1500);
		await fill(admin, "request-code-input", await text(dropped, "request-code"));
		await tap(admin, "request-code-submit");
		await seen(admin, "review-request");
		await seen(dropped, "request-reviewing");
		await tap(admin, "review-approve");
		await seen(dropped, "request-phone-approved");
		ok(true, "[B12] going offline briefly does not end the request");

		// leaving the screen with the back button
		const left = await start();
		const leftCode = await text(left, "request-code");
		await tap(left, "header-back");
		await seen(left, "bind-choice");
		await admin.waitForTimeout(800);
		await tap(admin, "admin-approve");
		await seen(admin, "approve-type");
		await fill(admin, "request-code-input", leftCode);
		await tap(admin, "request-code-submit");
		ok(await admin.locator("text=/no longer open|No open request/").first().waitFor({ timeout: 5000 }).then(() => true, () => false), "leaving the code screen cancels the request");
		await tap(admin, "header-back");
		await seen(admin, "admin-panel");

		// [C10] approved, but the tab is reloaded before a PIN is created
		const interrupted = await phone();
		await tap(interrupted, "bind-new-property");
		await tap(interrupted, "bind-signup");
		await openRequest(admin, await signUpForm(interrupted, "Ivy Stone", "housekeeper"));
		await tap(admin, "review-approve");
		await seen(interrupted, "create-pin");
		await interrupted.reload();
		await seen(interrupted, "no-properties");
		ok(true, "reloading on PIN creation gives a new phone on the first screen");
		await seen(admin, "admin-panel");
		await tap(admin, "admin-staff");
		await admin.locator('[data-testid^="admin-staff-"]:visible', { hasText: "Ivy Stone" }).last().click();
		await tap(admin, "issue-code");
		await seen(admin, "issued-code");
		const code = await text(admin, "issued-code");
		const other = await boundPhone(ctx.hotel.id);
		await tap(other, `property-${ctx.hotel.id}`);
		await tap(other, "open-code");
		await fill(other, "code-input", code);
		await tap(other, "code-submit");
		await seen(other, "create-pin");
		await enterPin(other, "8080");
		await other.locator("text=Enter the same 4 digits again.").waitFor();
		await enterPin(other, "8080");
		await seen(other, "tab-work");
		ok((await phoneState(other)).session.staff.name === "Ivy Stone", "[C10] a code from the admin lets them finish");
	},

	async pins(ctx) {
		const page = await boundPhone(ctx.hotel.id);
		const [maya, victim] = ctx.hotel.staff.filter((s) => s.role === "housekeeper" && s.pin);
		const supervisor = ctx.hotel.staff.find((s) => s.role === "supervisor");
		const open = async (person) => {
			await tap(page, `property-${ctx.hotel.id}`);
			await tap(page, `staff-${person.id}`);
			await tap(page, "continue-as");
		};
		await tap(page, `property-${ctx.hotel.id}`);
		await tap(page, `staff-${maya.id}`);
		await shot(page, "access-30-who-are-you");
		await tap(page, "continue-as");
		await seen(page, "pin-entry");
		await enterPin(page, maya.pin.slice(0, 2));
		await shot(page, "access-31-pin");
		await page.keyboard.type(maya.pin.slice(2)); // a real keyboard works too
		await seen(page, "tab-work");
		ok((await phoneState(page)).session.staff.id === maya.id, `[C1] ${maya.name} signs on with the PIN and lands on My work`);
		await page.evaluate(() => window.__lance.clearSession());
		await seen(page, "first-screen");
		await open(supervisor);
		await enterPin(page, supervisor.pin);
		await seen(page, "tab-work");
		ok((await phoneState(page)).session.staff.role === "supervisor", `[C1] ${supervisor.name} signs on as supervisor`);
		await page.evaluate(() => window.__lance.clearSession());
		await seen(page, "first-screen");

		// [C3] lock
		await open(victim);
		const wrong = victim.pin === "0000" ? "1111" : "0000";
		await enterPin(page, wrong);
		await seen(page, "pin-error");
		ok(/4 tries left/.test(await text(page, "pin-error")), "a wrong PIN says how many tries are left");
		await shot(page, "access-32-wrong-pin");
		for (let i = 0; i < 4; i++) {
			const answered = page.waitForResponse((r) => r.url().endsWith("/api/auth/pin"));
			await enterPin(page, wrong);
			await answered;
			await page.waitForTimeout(150);
		}
		await seen(page, "pin-locked");
		ok(true, "[C3] five wrong PINs lock the account");
		await shot(page, "access-33-locked");

		// [C4] reset code from the admin
		const admin = await phone();
		await bindAsAdmin(admin, ctx.hotel.id);
		await tap(admin, "admin-staff");
		await seen(admin, `admin-staff-${victim.id}`);
		await shot(admin, "access-34-staff-list");
		await tap(admin, `admin-staff-${victim.id}`);
		await tap(admin, "issue-code");
		await seen(admin, "issued-code");
		await shot(admin, "access-35-reset-code");
		const resetCode = await text(admin, "issued-code");
		await tap(admin, "staff-code-done");
		await tap(admin, "header-back");
		await seen(admin, "admin-panel");
		await tap(page, "pin-have-code");
		await seen(page, "code-entry");
		await fill(page, "code-input", "ABCDEFGH");
		await tap(page, "code-submit");
		ok(await bodyHas(page, "That code isn't recognised."), "a wrong staff code is explained");
		await shot(page, "access-36-code-entry");
		await fill(page, "code-input", resetCode);
		await tap(page, "code-submit");
		await seen(page, "create-pin");
		await enterPin(page, "7391");
		await page.locator("text=Enter the same 4 digits again.").waitFor();
		await enterPin(page, "7391");
		await seen(page, "tab-work");
		ok((await phoneState(page)).session.staff.id === victim.id, "[C4] the reset code lets them create a new PIN, unlocks and signs on");

		// [C5] the admin creates the account first
		await page.evaluate(() => window.__lance.clearSession());
		await seen(page, "first-screen");
		await tap(admin, "admin-new-staff");
		await fill(admin, "person-name", "Lena Brandt");
		await tap(admin, "role-supervisor");
		await shot(admin, "access-37-new-staff");
		await tap(admin, "new-staff-submit");
		await seen(admin, "issued-code");
		await shot(admin, "access-38-pre-approval-code");
		const firstCode = await text(admin, "issued-code");
		await tap(admin, "new-staff-done");
		await tap(page, `property-${ctx.hotel.id}`);
		await tap(page, "open-code");
		await fill(page, "code-input", firstCode);
		await page.keyboard.press("Enter");
		await seen(page, "create-pin");
		await enterPin(page, "1357");
		await page.locator("text=Enter the same 4 digits again.").waitFor();
		await enterPin(page, "1357");
		await seen(page, "tab-work");
		ok((await phoneState(page)).session.staff.name === "Lena Brandt", "[C5] a pre-approval code is enough to create a PIN and sign on");

		// [C6] the code works once
		await page.evaluate(() => window.__lance.clearSession());
		await seen(page, "first-screen");
		await tap(page, `property-${ctx.hotel.id}`);
		await tap(page, "open-code");
		await fill(page, "code-input", firstCode);
		await tap(page, "code-submit");
		ok(await bodyHas(page, "That code has already been used."), "[C6] a used code is refused");

		// admin login from a bound hotel starts with it selected
		await tap(page, "header-back");
		await tap(page, "entry-admin");
		await adminLogin(page);
		await seen(page, "admin-panel");
		ok((await text(page, "admin-hotel")) === ctx.hotel.name, "admin login on a bound hotel starts with that hotel selected");
	},

	/**
	 * [C7] [C8] [C9] "I have a code" on an unbound phone. A code from an admin needs no approval:
	 * the PIN is created, the phone is bound, and the admin is only told (the bell), and answers
	 * with Ok or Revoke. [C11] [C12] [C13] "Review codes": every code issued, and revoking them.
	 */
	async bindcode(ctx) {
		const admin = await phone();
		await bindAsAdmin(admin, ctx.hotel.id);
		const newStaff = async (name) => {
			await tap(admin, "admin-new-staff");
			await fill(admin, "person-name", name);
			await tap(admin, "role-housekeeper");
			await tap(admin, "new-staff-submit");
			await seen(admin, "issued-code");
			const code = await text(admin, "issued-code");
			await tap(admin, "new-staff-done");
			await seen(admin, "admin-panel");
			return code;
		};
		const createPin = async (page, pin) => {
			await enterPin(page, pin);
			await page.locator("text=Enter the same 4 digits again.").waitFor();
			await enterPin(page, pin);
			await seen(page, "tab-work");
		};
		const count = (page, testId) => page.locator(`${id(testId)}:visible`).count();
		/** The number on the bell, or 0 when there is no badge. Waits for `expected` to show. */
		const bell = async (expected) => {
			await admin
				.waitForFunction(
					(n) => {
						const badges = [...document.querySelectorAll('[data-testid="admin-bell-count"]')].filter((el) => el.offsetParent !== null);
						return (badges.length === 0 ? 0 : Number(badges.at(-1).textContent)) === n;
					},
					expected,
					{ timeout: 15_000 },
				)
				.catch(() => {});
			return (await count(admin, "admin-bell-count")) === 0 ? 0 : Number(await text(admin, "admin-bell-count"));
		};
		const backToPanel = async () => {
			await tap(admin, "header-back");
			await seen(admin, "admin-panel");
		};
		const hotelsOf = (page) =>
			page.evaluate(async () => {
				const { installationId, secret } = window.__lance.phone().installation;
				const response = await fetch("/api/installations/me/properties", { headers: { "X-Lance-Installation": `${installationId}.${secret}` } });
				return (await response.json()).properties.map((p) => p.id);
			});
		/** "I have a code" on a brand-new, unbound phone, through to signed on. */
		const setUpWithCode = async (code, pin) => {
			const page = await phone();
			await tap(page, "bind-new-property");
			await tap(page, "bind-code");
			await fill(page, "bind-code-input", code);
			await tap(page, "bind-code-submit");
			await seen(page, "create-pin");
			await createPin(page, pin);
			return page;
		};

		const staffCode = await newStaff("Nora Quist");
		ok((await count(admin, "admin-bell")) === 1 && (await bell(0)) === 0, "[C9] the admin panel has a bell at the top right, with no count while there is nothing new");
		ok((await count(admin, "admin-notifications")) === 0, "notifications are no longer listed on the panel itself");
		await tap(admin, "admin-bell");
		await seen(admin, "admin-notifications");
		ok(new URL(admin.url()).pathname === "/admin/notifications" && (await count(admin, "header-back")) === 1, "[C9] the bell opens the notifications as their own screen, with a way back");
		ok((await count(admin, "admin-notifications-empty")) === 1 && (await bodyHas(admin, "No notifications")), "an empty list says so");
		await backToPanel();

		// a wrong code is explained on the spot; nothing is bound and no request is made
		const fresh = await phone();
		await tap(fresh, "bind-new-property");
		ok(await bodyHas(fresh, "Enter it and create your PIN."), "the option no longer mentions approval");
		await tap(fresh, "bind-code");
		await seen(fresh, "bind-code-entry");
		await fill(fresh, "bind-code-input", "ABCDEFGH");
		await tap(fresh, "bind-code-submit");
		ok(await bodyHas(fresh, "That code isn't recognised."), "[C8] a wrong code is explained on the code screen");
		ok((await count(fresh, "request-code")) === 0, "no request code is shown: there is nothing to approve");

		// [C7] the right code is checked at once, but checking alone binds nothing
		await fill(fresh, "bind-code-input", staffCode);
		await shot(fresh, "access-50-bind-code-entry");
		await tap(fresh, "bind-code-submit");
		await seen(fresh, "create-pin");
		ok((await bodyHas(fresh, "Welcome, Nora")) && (await bodyHas(fresh, `This phone will be set up for ${ctx.hotel.name}.`)), "[C8] the code is checked at once: it names the person and the hotel");
		await shot(fresh, "access-51-bind-code-create-pin");
		ok((await hotelsOf(fresh)).length === 0, "[C7] checking a code alone does not bind the phone");
		await admin.waitForTimeout(6500);
		ok((await bell(0)) === 0, "[C7] and the admin is not told yet");

		// creating the PIN binds the phone and signs on, with no admin action
		await createPin(fresh, "2468");
		const nora = (await phoneState(fresh)).session.staff;
		ok(nora.name === "Nora Quist", "[C8] I have a code on an unbound phone: PIN created and signed on with no approval");
		ok((await hotelsOf(fresh)).includes(ctx.hotel.id), "[C7] creating the PIN is what binds the phone");

		// [C9] the admin is only told: the bell counts it
		ok((await bell(1)) === 1, "[C9] the bell shows 1 without a refresh");

		// a code used on a phone that is already bound tells nobody
		const otherCode = await newStaff("Omar Reyes");
		const bound = await boundPhone(ctx.hotel.id);
		await tap(bound, `property-${ctx.hotel.id}`);
		await tap(bound, "open-code");
		await fill(bound, "code-input", otherCode);
		await tap(bound, "code-submit");
		await seen(bound, "create-pin");
		await createPin(bound, "1357");
		await admin.waitForTimeout(6500);
		ok((await bell(1)) === 1, "[C9] a code used on an already-bound phone produces no notification");

		// a second new phone, to have one notification for Ok and one for Revoke
		const piaCode = await newStaff("Pia Stone");
		const piaPhone = await setUpWithCode(piaCode, "8642");
		const pia = (await phoneState(piaPhone)).session.staff;
		ok((await bell(2)) === 2, "[C9] a second phone set up with a code makes it 2");
		await shot(admin, "access-52-admin-panel-bell");
		ok((await count(admin, "admin-approve")) === 1 && (await count(admin, "admin-new-staff")) === 1 && (await count(admin, "admin-staff")) === 1 && (await count(admin, "admin-codes-open")) === 1, "[C11] Review codes is the fourth action on the panel");

		// the list: newest first, each with Ok and Revoke
		await tap(admin, "admin-bell");
		await seen(admin, `admin-notification-${nora.id}`);
		const order = await admin.$$eval('[data-testid^="admin-notification-staff"]', (els) => els.filter((el) => el.offsetParent !== null).map((el) => el.dataset.testid.replace("admin-notification-", "")));
		ok(order.length === 2 && order[0] === pia.id && order[1] === nora.id, "[C9] the list names each phone set up with a code, newest first", JSON.stringify(order));
		ok((await bodyHas(admin, "Nora Quist set up a new phone with their code")) && (await bodyHas(admin, "Pia Stone set up a new phone with their code")), "[C9] each says who and that no approval was needed");
		ok((await count(admin, `admin-notification-ok-${nora.id}`)) === 1 && (await count(admin, `admin-notification-revoke-${nora.id}`)) === 1, "[C9] each has Ok and Revoke");
		await shot(admin, "access-53-notifications-list");

		// Ok: seen and fine. It stays listed, quieter; the phone keeps working; Revoke stays possible
		await tap(admin, `admin-notification-ok-${pia.id}`);
		await admin.locator(`${id(`admin-notification-ok-${pia.id}`)}:visible`).waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
		ok((await count(admin, `admin-notification-ok-${pia.id}`)) === 0 && (await admin.locator(`${id(`admin-notification-${pia.id}`)}:visible`).innerText()).includes("Ok'd"), "[C9] Ok marks it as Ok'd and removes the Ok button");
		ok((await count(admin, `admin-notification-revoke-${pia.id}`)) === 1, "[C9] an Ok'd notification can still be revoked");
		ok((await phoneState(piaPhone)).session?.staff.id === pia.id && (await hotelsOf(piaPhone)).includes(ctx.hotel.id), "[C9] Ok changes nothing on the phone");

		// Revoke: the phone goes back to the first screen without the hotel
		await tap(admin, `admin-notification-revoke-${nora.id}`);
		await seen(admin, "admin-revoke-sheet");
		await shot(admin, "access-53b-revoke-phone-confirm");
		await tap(admin, "admin-revoke-confirm");
		await seen(fresh, "first-screen", 15_000);
		await fresh.locator(`${id(`property-${ctx.hotel.id}`)}:visible`).waitFor({ state: "detached", timeout: 15_000 }).catch(() => {});
		ok((await count(fresh, `property-${ctx.hotel.id}`)) === 0 && (await hotelsOf(fresh)).length === 0, "[C9] Revoke sends that phone back to the first screen with no hotel");
		ok((await admin.locator(`${id(`admin-notification-${nora.id}`)}:visible`).innerText()).includes("Revoked") && (await count(admin, `admin-notification-revoke-${nora.id}`)) === 0 && (await count(admin, `admin-notification-ok-${nora.id}`)) === 0, "[C9] the notification shows as revoked and has no actions");
		await shot(admin, "access-54-notifications-okd-and-revoked");
		await backToPanel();
		ok((await bell(0)) === 0, "[C9] with one Ok'd and one revoked, the bell has no count");

		// Ok is kept on the server: a second admin login on another phone sees no count either
		const secondAdmin = await phone();
		await bindAsAdmin(secondAdmin, ctx.hotel.id);
		await secondAdmin.waitForTimeout(1500);
		ok((await count(secondAdmin, "admin-bell")) === 1 && (await count(secondAdmin, "admin-bell-count")) === 0, "[C9] Ok is stored on the server: another admin login shows no count");
		await tap(secondAdmin, "admin-bell");
		await seen(secondAdmin, `admin-notification-${pia.id}`);
		ok((await secondAdmin.locator(`${id(`admin-notification-${pia.id}`)}:visible`).innerText()).includes("Ok'd"), "[C9] and lists it as Ok'd");

		// the account and the PIN stay: Nora signs on from the other bound phone
		await bound.evaluate(() => window.__lance.clearSession());
		await seen(bound, "first-screen");
		await tap(bound, `property-${ctx.hotel.id}`);
		await tap(bound, `staff-${nora.id}`);
		await tap(bound, "continue-as");
		await seen(bound, "pin-entry");
		await enterPin(bound, "2468");
		await seen(bound, "tab-work");
		ok((await phoneState(bound)).session.staff.id === nora.id, "[C9] the account and its PIN stay after the phone is revoked");

		// ───── Review codes ─────
		const quinnCode = await newStaff("Quinn Vale");
		await tap(admin, "admin-codes-open");
		await seen(admin, "admin-codes");
		ok(new URL(admin.url()).pathname === "/admin/codes" && (await count(admin, "header-back")) === 1, "[C11] Review codes opens as its own screen, with a way back");
		const rows = () =>
			admin.$$eval('[data-testid^="admin-code-person-"]', (els) =>
				els
					.filter((el) => el.offsetParent !== null)
					.map((el) => {
						const codeId = el.dataset.testid.replace("admin-code-person-", "");
						const card = document.querySelector(`[data-testid="admin-code-${codeId}"]`);
						return {
							id: codeId,
							name: el.textContent.trim(),
							state: document.querySelector(`[data-testid="admin-code-state-${codeId}"]`).textContent.trim(),
							detail: document.querySelector(`[data-testid="admin-code-detail-${codeId}"]`).textContent.trim(),
							all: card.textContent,
							canRevoke: document.querySelector(`[data-testid="admin-code-revoke-${codeId}"]`) !== null,
						};
					}),
			);
		const row = async (name) => (await rows()).find((r) => r.name === name);
		// wait for the list to arrive (the live site answers later than a local stack)
		await admin.locator('[data-testid^="admin-code-person-"]:visible').nth(3).waitFor({ timeout: 15_000 }).catch(() => {});
		const listed = await rows();
		ok(listed.map((r) => r.name).join(", ") === "Quinn Vale, Pia Stone, Omar Reyes, Nora Quist", "[C11] every code issued at the hotel is listed, newest first", listed.map((r) => r.name).join(", "));
		ok(listed[0].state === "Unused" && /expires in 7 days/.test(listed[0].detail) && /First sign-on code/.test(listed[0].all) && /Issued .* by /.test(listed[0].all), "[C11] an unused code shows its purpose, who issued it and when it expires", JSON.stringify(listed[0]));
		ok(listed[1].state === "Used" && /set up a new phone/.test(listed[1].detail) && listed[2].state === "Used" && !/set up a new phone/.test(listed[2].detail), "[C11] a used code says when, and whether it set up a new phone", JSON.stringify(listed.slice(1, 3)));
		const page = await admin.locator(id("admin-codes")).innerText();
		ok(![staffCode, otherCode, piaCode, quinnCode].some((code) => page.includes(code) || page.includes(code.replace("-", ""))), "[C11] the codes themselves are never shown");
		ok(listed.every((r) => r.canRevoke), "[C11] unused and used codes can be revoked");
		await shot(admin, "access-55-review-codes");

		// [C12] an unused code: it stops working, and the person is told why
		const quinn = await row("Quinn Vale");
		await tap(admin, `admin-code-revoke-${quinn.id}`);
		await seen(admin, "admin-code-revoke-sheet");
		ok((await bodyHas(admin, "The code stops working.")) && (await bodyHas(admin, "Quinn's account is kept.")), "[C12] the confirmation says the code stops working and the account is kept");
		await shot(admin, "access-56-revoke-unused-confirm");
		await tap(admin, "admin-code-revoke-confirm");
		await admin.locator(`${id(`admin-code-revoke-${quinn.id}`)}:visible`).waitFor({ state: "detached", timeout: 10_000 }).catch(() => {});
		let quinnAfter = await row("Quinn Vale");
		for (let i = 0; i < 30 && quinnAfter.state !== "Revoked"; i++) {
			await admin.waitForTimeout(500);
			quinnAfter = await row("Quinn Vale");
		}
		ok(quinnAfter.state === "Revoked" && !quinnAfter.canRevoke && /never used/.test(quinnAfter.detail), "[C12] the code shows as revoked and cannot be revoked again", JSON.stringify(quinnAfter));
		const late = await phone();
		await tap(late, "bind-new-property");
		await tap(late, "bind-code");
		await fill(late, "bind-code-input", quinnCode);
		await tap(late, "bind-code-submit");
		ok((await bodyHas(late, "That code was revoked. Ask an admin for a new one.")) && (await count(late, "create-pin")) === 0, "[C12] a revoked code is refused on the code screen, with the reason");
		ok((await hotelsOf(late)).length === 0, "[C12] and the phone stays unbound");
		await shot(late, "access-57-revoked-code-refused");

		// [C13] a used code: the PIN it created and the phone it set up are taken back
		const piaRow = await row("Pia Stone");
		await tap(admin, `admin-code-revoke-${piaRow.id}`);
		await seen(admin, "admin-code-revoke-sheet");
		ok(
			(await bodyHas(admin, "The PIN Pia created with this code is removed, and Pia is signed off everywhere.")) &&
				(await bodyHas(admin, `The phone this code set up is removed from ${ctx.hotel.name} and signed off.`)) &&
				(await bodyHas(admin, "Pia's account is kept.")),
			"[C13] the confirmation for a used code says exactly what is undone",
		);
		await shot(admin, "access-58-revoke-used-confirm");
		await tap(admin, "admin-code-revoke-confirm");
		await seen(piaPhone, "first-screen", 15_000);
		await piaPhone.locator(`${id(`property-${ctx.hotel.id}`)}:visible`).waitFor({ state: "detached", timeout: 15_000 }).catch(() => {});
		ok((await phoneState(piaPhone)).session === null && (await hotelsOf(piaPhone)).length === 0, "[C13] revoking a used code signs the person off and removes the hotel from the phone it set up");
		// the list refreshes when the revoke answers, which on the live site is after the phone has already been sent home
		let piaAfter = await row("Pia Stone");
		for (let i = 0; i < 30 && piaAfter.state !== "Revoked"; i++) {
			await admin.waitForTimeout(500);
			piaAfter = await row("Pia Stone");
		}
		ok(piaAfter.state === "Revoked" && !piaAfter.canRevoke && /had been used and set up a new phone/.test(piaAfter.detail), "[C13] the code shows as revoked, and what it had done", JSON.stringify(piaAfter));
		await shot(admin, "access-59-review-codes-after");
		// the PIN is gone: on a bound phone Pia is asked for a code again; the account is still listed
		await bound.evaluate(() => window.__lance.clearSession());
		await seen(bound, "first-screen");
		await tap(bound, `property-${ctx.hotel.id}`);
		await tap(bound, `staff-${pia.id}`);
		await tap(bound, "continue-as");
		// someone without a PIN is taken straight to "I have a code"
		await seen(bound, "code-entry");
		ok((await count(bound, "pin-entry")) === 0 && (await phoneState(bound)).session === null, "[C13] the PIN it created is removed: the account is kept, and Pia is asked for a new code instead of a PIN");
		// and the notification about that phone now reads Revoked
		await backToPanel();
		await tap(admin, "admin-bell");
		await seen(admin, `admin-notification-${pia.id}`);
		ok((await admin.locator(`${id(`admin-notification-${pia.id}`)}:visible`).innerText()).includes("Revoked"), "[C13] the notification about that phone shows as revoked");

		// Nora's code was used and its phone already revoked; a later PIN would be kept. Her PIN is still from this code.
		await backToPanel();
		await tap(admin, "admin-codes-open");
		await seen(admin, "admin-codes");
		const noraRow = await row("Nora Quist");
		await tap(admin, `admin-code-revoke-${noraRow.id}`);
		await seen(admin, "admin-code-revoke-sheet");
		ok(await bodyHas(admin, "The phone this code set up has already been removed."), "[C13] a code whose phone was already revoked says so");
		await tap(admin, "sheet-close").catch(() => admin.keyboard.press("Escape"));
	},

	/** [B7] in software: a second browser whose fake camera films the QR code on the requester's screen. */
	async scan(ctx) {
		const requester = await phone({ framed: true });
		await tap(requester, "bind-new-property");
		await tap(requester, "bind-phone");
		await seen(requester, "request-code");
		await requester.waitForTimeout(500);
		const picture = path.join(OUT_DIR, "scan-qr.png");
		fs.mkdirSync(OUT_DIR, { recursive: true });
		await requester.locator(id("request-qr")).screenshot({ path: picture });
		const video = path.join(OUT_DIR, "scan-qr.mjpeg");
		execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-loop", "1", "-i", picture, "-vf", "scale=300:300,pad=640:480:(ow-iw)/2:(oh-ih)/2:color=gray", "-t", "2", "-r", "10", "-pix_fmt", "yuvj420p", video]);
		const camera = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${video}`] });
		try {
			const admin = await openPhone(camera);
			const outside = [];
			admin.on("request", (request) => {
				if (/^https?:/.test(request.url()) && !request.url().startsWith(BASE_URL)) outside.push(request.url());
			});
			await seen(admin, "first-screen");
			await bindAsAdmin(admin, ctx.hotel.id);
			await tap(admin, "admin-approve");
			await seen(admin, "review-request", 20_000);
			await seen(requester, "request-reviewing");
			ok(true, "[B7] scanning the QR code opens the same review");
			ok(outside.length === 0, "the scanner loads nothing from other sites", outside.join(", "));
			await shot(admin, "access-41-scanned-review");
			await tap(admin, "review-approve");
			await seen(requester, "request-phone-approved");
			await shot(requester, "access-42-approved-framed");
			// the camera still sees the same code, which is finished now
			await seen(admin, "admin-panel");
			await tap(admin, "admin-approve");
			await seen(admin, "scan-error");
			ok(/no longer open|No open request/.test(await text(admin, "scan-error")), "[B9] scanning a finished code is explained");
			await shot(admin, "access-43-scan-error");
			await tap(admin, "scan-again");
			await seen(admin, "scan-error");
			assertNoBrowserStorage(await browserStorage(admin));
		} finally {
			await camera.close();
		}

		// a camera with nothing to read: the scanner stays open and typing is one tap away
		const blank = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
		try {
			const admin = await openPhone(blank);
			await seen(admin, "first-screen");
			await bindAsAdmin(admin, ctx.hotel.id);
			await tap(admin, "admin-approve");
			await seen(admin, "approve-scan");
			ok(await admin.waitForFunction(() => [...document.querySelectorAll("video")].some((v) => v.videoWidth > 0 && !v.paused)).then(() => true, () => false), "the camera picture is shown");
			await shot(admin, "access-40-scanner");
			await tap(admin, "enter-code-instead");
			await seen(admin, "approve-type");
			ok(true, "Enter request code instead opens the typing screen");
		} finally {
			await blank.close();
		}
	},

	async reset(ctx) {
		const signedOn = await boundPhone(ctx.hotel.id);
		const person = ctx.hotel.staff.find((s) => s.pin);
		await tap(signedOn, `property-${ctx.hotel.id}`);
		await tap(signedOn, `staff-${person.id}`);
		await tap(signedOn, "continue-as");
		await enterPin(signedOn, person.pin);
		await seen(signedOn, "tab-work");
		await signedOn.waitForFunction(() => window.__lance.liveStatus() === "open");
		const atSignOn = await boundPhone(ctx.hotel.id);
		const requesting = await phone();
		await tap(requesting, "bind-new-property");
		await tap(requesting, "bind-phone");
		await seen(requesting, "request-code");
		await requesting.waitForTimeout(500);
		const admin = await phone();
		await bindAsAdmin(admin, ctx.hotel.id);

		const menu = await phone();
		await tap(menu, "open-demo-menu");
		await seen(menu, "demo-admin");
		const listed = await menu.locator(id("demo-menu")).innerText();
		ok(listed.includes(info.admin.username) && ctx.hotel.staff.filter((s) => s.pin).every((s) => listed.includes(s.name) && listed.includes(s.pin)), "the demo menu lists the admin sign-in and the PINs");
		await shot(menu, "access-50-demo-menu");
		await tap(menu, "demo-reset");
		await seen(menu, "demo-reset-sheet");
		await shot(menu, "access-51-reset-sheet");
		await tap(menu, "demo-reset-confirm");
		await seen(menu, "first-screen", 30_000);
		ok(true, "Reset demo returns to the first screen");
		await shot(menu, "access-52-after-reset");
		for (const [name, page] of [["a signed-on phone", signedOn], ["a phone showing a request code", requesting], ["a phone on the first screen", atSignOn], ["an admin's phone", admin]]) {
			const back = await seen(page, "no-properties", 25_000).then(() => true, () => false);
			ok(back, `after a reset ${name} returns to an empty first screen`, page.url());
			if (!back) await shot(page, `access-59-stuck-${name.replace(/\W+/g, "-")}`);
		}
	},
};

(async () => {
	browser = await launch();
	const only = process.env.ONLY?.split(",");
	try {
		const reset = await resetDemo();
		if (reset.status !== 200) throw new Error(`demo reset failed: ${JSON.stringify(reset)}`);
		info = await (await fetch(`${BASE_URL}/api/demo/info`)).json();
		const hotels = info.properties.map(({ property, staff }) => ({ ...property, staff }));
		const ctx = { hotel: hotels[0], other: hotels[1] };
		for (const [name, run] of Object.entries(groups)) {
			if (only && !only.includes(name)) continue;
			console.log(`\n# ${name}`);
			try {
				await run(ctx);
			} catch (error) {
				failed.push(name);
				console.log(`FAIL ${name} stopped: ${String(error).split("\n").slice(0, 6).join("\n")}\n${String(error.stack).match(/access\.cjs:\d+/g)?.join(" < ")}`);
				for (const [i, page] of phones.entries()) if (!page.isClosed()) await shot(page, `stopped-${name}-${i}`).catch(() => {});
			}
			for (const page of phones) if (!page.isClosed()) assertNoBrowserStorage(await browserStorage(page));
			ok(true, `nothing stored in the browser (${name})`);
			const errors = phones.flatMap((page) => page.lanceErrors);
			ok(errors.length === 0, `no page errors (${name})`, errors.join("\n"));
			for (const page of phones.splice(0)) if (!page.isClosed()) await page.context().close();
			await resetDemo();
		}
	} finally {
		await browser.close();
	}
	console.log(`\n${passed.length} passed, ${failed.length} failed${failed.length ? `: ${failed.join("; ")}` : ""}`);
	process.exit(failed.length ? 1 : 0);
})();
