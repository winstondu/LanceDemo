#!/usr/bin/env node
/**
 * Acceptance suite: the P0 checks of VERIFICATIONS.md the way the demo is used, with every phone
 * a TAB OF THE SAME BROWSER CONTEXT. Phones are bound and signed on by tapping the real screens.
 *
 *   LANCE_URL=http://127.0.0.1:8920 LANCE_ADMIN_URL=http://lance-admin.localhost:8920 node e2e/tabs/tabs.cjs
 *   LANCE_URL=https://lance.winstondu.com LANCE_ADMIN_URL=https://lance-admin.winstondu.com node e2e/tabs/tabs.cjs
 *
 *   ONLY=story,map       some groups: story, access, map, assign, work, double, live, storage, admin, reset, cpu, look
 *   LANCE_SHOTS_DIR=dir  where the pictures go (default: LANCE_E2E_OUT or e2e/out)
 *
 * It RESETS THE DEMO before every group and at the end. IDs in brackets are rows of
 * VERIFICATIONS.md; room numbers come from docs/DEMO_DATA.md. Results also go to results-tabs.json.
 */
const fs = require("node:fs");
const path = require("node:path");
const { BASE_URL, OUT_DIR, launch, openPhone, browserStorage } = require("../lib.cjs");
const { roomData } = require("../map/lib.cjs");

const ADMIN_URL = (process.env.LANCE_ADMIN_URL || BASE_URL.replace("127.0.0.1", "lance-admin.localhost").replace("//lance.", "//lance-admin.")).replace(/\/$/, "");
const SHOTS = process.env.LANCE_SHOTS_DIR || OUT_DIR;
const CONSOLE_PASSWORD = process.env.LANCE_ADMIN_PASSWORD || "winstonlance";
const HOTEL = "prop_demo_hotel";
const PHONE = { width: 390, height: 844 };

const results = [];
let group = "";
function ok(condition, name, detail = "") {
	results.push({ group, name, ok: !!condition, detail: condition ? "" : String(detail) });
	console.log(`${condition ? "ok  " : "FAIL"} ${name}${condition || detail === "" ? "" : `  → ${detail}`}`);
	return !!condition;
}
const id = (testId) => `[data-testid="${testId}"]:visible`;
const loc = (page, testId) => page.locator(id(testId)).last();
const seen = (page, testId, timeout = 15_000) => page.locator(id(testId)).first().waitFor({ timeout });
const shows = (page, testId, timeout = 6000) => seen(page, testId, timeout).then(() => true, () => false);
const here = async (page, testId) => (await page.locator(id(testId)).count()) > 0;
const tap = (page, testId) => loc(page, testId).click({ timeout: 10_000 });
const fill = (page, testId, value) => loc(page, testId).fill(value);
const text = async (page, testId) => (await loc(page, testId).innerText()).replace(/\s+/g, " ").trim();
const says = (page, value, timeout = 8000) => page.getByText(value).locator("visible=true").first().waitFor({ timeout }).then(() => true, () => false);
const until = async (fn, timeout = 8000) => {
	const end = Date.now() + timeout;
	for (;;) {
		const value = await fn().catch(() => false);
		if (value || Date.now() > end) return value;
		await new Promise((r) => setTimeout(r, 100));
	}
};
const enterPin = async (page, pin) => {
	for (const digit of pin) await tap(page, `pin-key-${digit}`);
};
const seconds = (label) => (label.match(/\d+(:\d\d)+/)?.[0] ?? "0").split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

let browser;
let context;
let info;
let tabs = [];
let slowestLogout = 0;

/** Resets the target. A 503 (the Worker's CPU limit) is retried a few times so the run can go on, but counts as an I6 failure. */
const refusedResets = [];
async function resetDemo(scope = "all") {
	for (let attempt = 1; ; attempt++) {
		const res = await fetch(`${BASE_URL}/api/demo/reset`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scope }) });
		if (res.ok) return;
		const body = await res.text();
		const reason = body.match(/<title>([^<|]*)/)?.[1].trim() ?? body.slice(0, 200);
		if (res.status !== 503 || attempt === 5) throw new Error(`Reset failed: ${res.status} ${reason}`);
		refusedResets.push(`HTTP 503 ${reason}`);
		await new Promise((r) => setTimeout(r, 5000));
	}
}
async function shot(page, name, fullPage = false) {
	fs.mkdirSync(SHOTS, { recursive: true });
	await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage });
}
/** A new phone: one more tab in the shared browser context. */
async function tab() {
	const page = await openPhone(browser, { context });
	tabs.push(page);
	await seen(page, "first-screen");
	await page.waitForFunction(() => window.__lance.phone().installation !== null, null, { timeout: 15_000 });
	return page;
}
async function adminLogin(page, password = info.admin.password) {
	await fill(page, "admin-username", info.admin.username);
	await fill(page, "admin-password", password);
	await tap(page, "admin-login-submit");
}
async function adminTab() {
	const page = await tab();
	await tap(page, "bind-new-property");
	await tap(page, "bind-admin");
	await adminLogin(page);
	await seen(page, "admin-choose-hotel");
	await tap(page, `choose-hotel-${HOTEL}`);
	await seen(page, "admin-panel");
	return page;
}
async function boundTab() {
	const page = await adminTab();
	await tap(page, "admin-logout");
	const began = Date.now();
	await seen(page, `property-${HOTEL}`, 30_000);
	slowestLogout = Math.max(slowestLogout, Date.now() - began);
	return page;
}
const seeded = (first) => info.properties[0].staff.find((s) => s.name.startsWith(first));
async function choosePerson(page, first) {
	if (await here(page, `property-${HOTEL}`)) await tap(page, `property-${HOTEL}`);
	await tap(page, `staff-${seeded(first).id}`);
	await tap(page, "continue-as");
	await seen(page, "pin-entry");
}
async function signedOn(first, on) {
	const page = on ?? (await boundTab());
	await choosePerson(page, first);
	await enterPin(page, seeded(first).pin);
	await seen(page, "work-screen");
	await page.waitForFunction(() => window.__lance.liveStatus() === "open", null, { timeout: 15_000 });
	return page;
}
async function mapTab(on) {
	const page = on ?? (await signedOn("Jordan"));
	await tap(page, "tab-more");
	await tap(page, "more-map");
	await seen(page, "map-viewport");
	await page.locator('[data-testid^="map-room-"][data-status]').first().waitFor();
	await page.waitForTimeout(300);
	return page;
}
/** Call the API with this tab's own credentials. */
const call = (page, method, route, body) =>
	page.evaluate(
		async ([method, route, body]) => {
			const { installation, session } = window.__lance.phone();
			const headers = { "Content-Type": "application/json", "X-Lance-Installation": `${installation.installationId}.${installation.secret}` };
			if (session) headers.Authorization = `Bearer ${session.token}`;
			const res = await fetch(`/api${route}`, { method, headers, credentials: "omit", body: body ? JSON.stringify(body) : undefined });
			return { status: res.status, json: await res.json() };
		},
		[method, route, body],
	);
const board = async (page) => (await call(page, "GET", `/properties/${HOTEL}/board`)).json;
const cleanOf = (b, number) => b.rooms.find((r) => r.number === number).jobs.find((j) => j.kind === "clean");
const workerOf = (b, first) => b.workers.find((w) => w.name.startsWith(first));
let requests = 0;
const assignBody = (b, number, first, action = "assign") => ({ action, roomId: b.rooms.find((r) => r.number === number).id, workerId: workerOf(b, first).id, version: cleanOf(b, number)?.version ?? 0, requestId: `tabs-${Date.now()}-${requests++}` });

// ───────── the map in screen coordinates ─────────
const inside = ([x, y], poly) => {
	let hit = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, yi] = poly[i], [xj, yj] = poly[j];
		if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
	}
	return hit;
};
const edgeDistance = ([px, py], poly) => Math.min(...poly.map(([ax, ay], i) => {
	const [bx, by] = poly[(i + 1) % poly.length];
	const l = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
	const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / l));
	return Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay));
}));
/** Where the plan is drawn right now, read from the screen. */
const drawn = (page, plan) => page.locator(id("map-viewport")).evaluate((view, width) => {
	const p = view.firstElementChild.getBoundingClientRect();
	const v = view.getBoundingClientRect();
	return { scale: p.width / width, x: p.left, y: p.top, view: { left: v.left, top: v.top, right: v.right, bottom: v.bottom } };
}, plan.width);
const onScreen = (d, [x, y]) => [d.x + x * d.scale, d.y + y * d.scale];
/** True when a press there reaches the plan (not a button on top, not outside). */
const reaches = (page, [x, y]) => page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid="map-viewport"]'), [x, y]);
const selected = (page) => page.$$eval('[data-testid^="map-room-"][data-selected="true"]', (els) => els.map((el) => el.dataset.testid.replace("map-room-", "")));
async function floor(page, number) {
	await tap(page, `map-floor-${number}`);
	await page.locator(`[data-testid^="map-room-${number}"][data-status]`).first().waitFor();
	await page.waitForTimeout(350);
}
async function tapRoom(page, number) {
	if (!(await page.locator(`[data-testid="map-room-${number}"]`).count())) await floor(page, number[0]);
	const box = await page.locator(`[data-testid="map-room-${number}"]`).boundingBox();
	await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
async function pick(page, first) {
	if (await here(page, "map-worker-change")) await tap(page, "map-worker-change");
	else await tap(page, "map-tool-assign");
	await seen(page, "map-find-worker");
	await tap(page, `map-worker-option-${seeded(first).id}`);
	await until(async () => (await text(page, "map-worker-name")).startsWith(first));
	await page.waitForTimeout(350);
}
const bars = async (page) => Object.fromEntries(await Promise.all(["time", "rooms", "checkouts", "floors"].map(async (k) => [k, (await here(page, `map-bar-${k}-value`)) ? await text(page, `map-bar-${k}-value`) : null])));
const assignee = async (page, number) => (await roomData(page, number)).assignee;

async function requestTab(kind, name, on) {
	const page = on ?? (await tab());
	if (kind === "user") {
		await tap(page, `property-${HOTEL}`);
		await tap(page, "open-signup");
	} else {
		await tap(page, "bind-new-property");
		await tap(page, kind === "phone" ? "bind-phone" : "bind-signup");
	}
	if (kind !== "phone") {
		await seen(page, "signup-form");
		await fill(page, "person-name", name);
		await tap(page, "role-housekeeper");
		await tap(page, "signup-submit");
	}
	await seen(page, "request-code");
	return { page, code: await text(page, "request-code") };
}
async function typeCode(admin, code) {
	if (!(await here(admin, "approve-type"))) {
		await tap(admin, "admin-approve");
		await Promise.race([seen(admin, "approve-type"), seen(admin, "approve-scan")]);
		// without a camera the scanner gives way to typing by itself, perhaps while we press
		if (await here(admin, "enter-code-instead")) await loc(admin, "enter-code-instead").click({ timeout: 2000 }).catch(() => {});
		await seen(admin, "approve-type");
	}
	await fill(admin, "request-code-input", code);
	await tap(admin, "request-code-submit");
}
async function createPin(page, pin) {
	await seen(page, "create-pin");
	await enterPin(page, pin);
	await says(page, "Enter the same 4 digits again.");
	await enterPin(page, pin);
	await seen(page, "work-screen");
}

const groups = {
	/** The nine steps of "The main story". */
	async story() {
		const p1 = await adminTab();
		ok((await text(p1, "admin-hotel")) === "Demo Hotel", "[story 1] phone 1: admin login binds the phone to Demo Hotel");
		const { page: p2, code } = await requestTab("both", "Nina Reyes");
		ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code) && (await p2.locator(`${id("request-qr")} svg`).count()) > 0, "[story 2] phone 2: a QR code and a typed code appear", code);
		await typeCode(p1, code);
		await seen(p1, "review-request");
		ok((await text(p1, "review-hotel")) === "Demo Hotel" && (await here(p1, "review-phone")) && /Nina Reyes.*Housekeeper/i.test(await text(p1, "review-person")), "[story 3] the review names the hotel, the phone and the person");
		await tap(p1, "review-approve");
		ok(await shows(p2, "create-pin", 10_000), "[story 4] approve both: phone 2 moves to PIN creation without a refresh");
		await createPin(p2, "2468");
		ok((await p2.locator('[data-testid^="work-job-"]:visible').count()) === 0, "[story 5] the new housekeeper lands on My work with no rooms");
		const p3 = await mapTab();
		await floor(p3, 2);
		const rooms = await p3.$$eval('[data-testid^="map-room-"][data-status]', (els) => els.map((el) => ({ ...el.dataset })));
		ok(rooms.length === 14 && rooms.every((r) => r.status && r.assignee), "[story 6] phone 3: Jordan's map shows every room's status and assignee");
		await pick(p3, "Priya");
		const before = await bars(p3);
		await tapRoom(p3, "207");
		const priya = seeded("Priya").id;
		const went = await until(async () => (await assignee(p3, "207")) === priya && (await bars(p3)).rooms !== before.rooms);
		ok(went, "[story 7] Assign, Priya, 207: the room shows Priya and the workload panel goes up", JSON.stringify([before, await bars(p3)]));
		const p4 = await signedOn("Priya");
		const card = p4.locator('[data-testid="work-job-job_clean_207"]:visible');
		ok(await until(async () => (await card.count()) > 0), "[story 8] phone 4: 207 is in Priya's My work");
		await card.click();
		await tap(p4, "work-start");
		ok(await until(async () => (await roomData(p3, "207")).cleaning === "true"), "[story 9] Priya starts: Jordan's map shows in cleaning, no refresh");
		await tap(p4, "work-complete");
		ok(await until(async () => { const r = await roomData(p3, "207"); return r.cleaning === "false" && r.status === "VC"; }), "[story 9] Priya completes: Jordan's map shows clean, no refresh", JSON.stringify(await roomData(p3, "207")));
		const who = await Promise.all([p1, p2, p3, p4].map((p) => p.evaluate(() => { const s = window.__lance.phone().session; return s.staff?.name ?? s.admin?.name ?? s.kind; })));
		ok(new Set(who).size === 4, `[I3] four tabs of one browser stay signed in as four people: ${who.join(", ")}`, who.join(", "));

		// the person who just signed up can be given work (the open question of VERIFICATIONS.md)
		await tap(p3, "map-worker-change");
		await fill(p3, "map-worker-search", "nina");
		await p3.locator('[data-testid^="map-worker-option-"]:visible').first().click();
		await p3.waitForTimeout(400);
		await tapRoom(p3, "210");
		ok(await until(async () => (await p2.locator('[data-testid="work-job-job_clean_210"]:visible').count()) > 0), "someone who just signed up can be assigned a room, and it appears on their phone");
	},

	async access() {
		const fresh = await tab();
		ok((await shows(fresh, "no-properties")) && (await here(fresh, "bind-new-property")), "[A1] a first open lists no properties and offers Bind a new property");
		await tap(fresh, "bind-new-property");
		await tap(fresh, "bind-admin");
		await adminLogin(fresh, "wrong");
		ok((await says(fresh, "That username or password isn't right.")) && (await fresh.evaluate(() => window.__lance.phone().session)) === null, "[A3] a wrong admin password is explained");
		ok((await call(fresh, "GET", "/installations/me/properties")).json.properties.length === 0, "[A3] the phone stays unbound");
		await adminLogin(fresh);
		await seen(fresh, "admin-choose-hotel");
		ok((await fresh.locator('[data-testid^="choose-hotel-"]:visible').count()) === 2, "[A2] the admin chooses between the two hotels");
		await tap(fresh, `choose-hotel-${HOTEL}`);
		await seen(fresh, "admin-panel");
		ok((await call(fresh, "GET", "/installations/me/properties")).json.properties.length === 1, "[A2] and the phone is bound to the chosen one");
		const admin = fresh;

		const phoneOnly = await requestTab("phone");
		await typeCode(admin, "ZZZZ9999");
		ok(await says(admin, "No open request has that code."), "[B9] an invalid code is explained, and the admin can retry");
		await typeCode(admin, phoneOnly.code);
		await seen(admin, "review-request");
		ok(await says(phoneOnly.page, "Your admin is reviewing this."), "[B6] the requester sees that it is being reviewed");
		await tap(admin, "review-approve");
		ok(await shows(phoneOnly.page, "request-phone-approved"), "[A4] a phone-only request is approved without a refresh");
		await tap(phoneOnly.page, "request-action-0");
		await seen(phoneOnly.page, "property-entry");
		await until(async () => (await phoneOnly.page.locator('[data-testid^="staff-"]:visible').count()) > 0);
		ok((await phoneOnly.page.locator('[data-testid^="staff-"]:visible').count()) === info.properties[0].staff.length, "[A4] the property is on the phone and no account was created");
		await tap(phoneOnly.page, "header-back");
		await seen(admin, "admin-panel");

		const user = await requestTab("user", "Omar Diaz", phoneOnly.page);
		await typeCode(admin, user.code);
		await seen(admin, "review-request");
		ok(!(await here(admin, "review-phone")) && /Omar Diaz/.test(await text(admin, "review-person")), "[B1] signing up on a bound phone: the review shows a new user only");
		await tap(admin, "review-reject");
		ok((await shows(user.page, "request-rejected")) && (await says(user.page, "Not approved")), "[B5] a rejected requester sees Not approved");
		await tap(user.page, "request-action-0");
		ok(await shows(user.page, "signup-form"), "[B5] and can start again");

		const both = await requestTab("both", "Ivy Stone");
		await seen(admin, "admin-panel");
		await typeCode(admin, both.code);
		await seen(admin, "review-request");
		ok((await here(admin, "review-phone")) && /Ivy Stone/.test(await text(admin, "review-person")), "[B2] signing up on an unbound phone: the review shows a phone and a user");
		await both.page.reload();
		await seen(both.page, "no-properties");
		await admin.waitForTimeout(500);
		await tap(admin, "review-approve");
		ok(await shows(admin, "review-closed"), "[B11] reloading the requester's tab cancels the request at once, and approval is refused");
		await tap(admin, "header-back");
		await seen(admin, "admin-panel");
		const closing = await requestTab("phone");
		await closing.page.waitForTimeout(600);
		await closing.page.close({ runBeforeUnload: true });
		await admin.waitForTimeout(800);
		await typeCode(admin, closing.code);
		ok(await says(admin, /no longer open|No open request/), "[B11] closing the requester's tab voids the code");
		await tap(admin, "header-back");
		await seen(admin, "admin-panel");

		const jordan = await signedOn("Jordan");
		const asSupervisor = await call(jordan, "POST", "/access-requests/resolve", { code: "ABCD2345" });
		await tap(jordan, "tab-more");
		ok(asSupervisor.status === 403 && !(await here(jordan, "admin-approve")), "[B15] a supervisor cannot open requests: refused by the server, not offered in the app", asSupervisor.status);

		// PINs
		const shared = await boundTab();
		await choosePerson(shared, "Maya");
		for (let i = 0; i < 5; i++) {
			const answered = shared.waitForResponse((r) => r.url().endsWith("/api/auth/pin"));
			await enterPin(shared, "0000");
			await answered;
			await shared.waitForTimeout(200);
		}
		ok(await shows(shared, "pin-locked"), "[C3] five wrong PINs lock the account");
		const correct = await call(shared, "POST", "/auth/pin", { propertyId: HOTEL, staffId: seeded("Maya").id, pin: "1111" });
		ok(correct.status === 403 && correct.json.error.code === "PIN_LOCKED", "[C3] the correct PIN no longer works", JSON.stringify(correct));
		await tap(admin, "admin-staff");
		await tap(admin, `admin-staff-${seeded("Maya").id}`);
		await tap(admin, "issue-code");
		await seen(admin, "issued-code");
		const resetCode = await text(admin, "issued-code");
		await tap(admin, "staff-code-done");
		await tap(admin, "header-back");
		await tap(shared, "pin-have-code");
		await fill(shared, "code-input", resetCode);
		await tap(shared, "code-submit");
		await createPin(shared, "7391");
		ok((await shared.evaluate(() => window.__lance.phone().session.staff.name)) === "Maya Chen", "[C4] an admin's reset code: new PIN, unlocked, signed on");
		const signOff = async () => {
			await tap(shared, "tab-more");
			await tap(shared, "more-sign-off");
			await seen(shared, "first-screen");
			const began = Date.now();
			const quick = await shows(shared, `property-${HOTEL}`, 3000);
			if (!quick) await shot(shared, "15-stuck-after-sign-off");
			await seen(shared, `property-${HOTEL}`, 30_000);
			return [quick, Date.now() - began];
		};
		const [quick, waited] = await signOff();
		ok(quick, "after Sign off the first screen lists the phone's hotel within 3 s", `a spinner for ${waited} ms`);
		await tap(shared, `property-${HOTEL}`);
		await tap(shared, `staff-${seeded("Maya").id}`);
		await tap(shared, "continue-as");
		await enterPin(shared, "7391");
		ok(await shows(shared, "work-screen"), "[C1] signing on with the new PIN lands on My work");
		await signOff();

		await tap(admin, "admin-new-staff");
		await fill(admin, "person-name", "Lena Brandt");
		await tap(admin, "role-housekeeper");
		await tap(admin, "new-staff-submit");
		await seen(admin, "issued-code");
		const firstCode = await text(admin, "issued-code");
		await tap(shared, `property-${HOTEL}`);
		await tap(shared, "open-code");
		await fill(shared, "code-input", firstCode);
		await tap(shared, "code-submit");
		await createPin(shared, "1357");
		ok((await shared.evaluate(() => window.__lance.phone().session.staff.name)) === "Lena Brandt", "[C5] a pre-approval code: create a PIN and sign on without further approval");
		const elsewhere = await call(shared, "GET", "/properties/prop_harbor_inn/board");
		ok(elsewhere.status === 403, "[I5] reading the other hotel's data is refused", elsewhere.status);
	},

	async map() {
		const page = await mapTab();
		const b = await board(page);
		for (const f of [...b.floors].sort((x, y) => x.number - y.number)) {
			await floor(page, f.number);
			const expected = b.rooms.filter((r) => r.floorId === f.id);
			const shown = await page.$$eval('[data-testid^="map-room-"][data-status]', (els) => els.map((el) => ({ number: el.dataset.testid.slice(9), ...el.dataset })));
			ok(shown.length === expected.length && expected.every((r) => shown.some((s) => s.number === r.number)), `[D1] ${f.name}: the plan has its ${expected.length} rooms`, shown.map((s) => s.number).join());
			const wrong = expected.filter((r) => { const s = shown.find((x) => x.number === r.number); return !s || s.status !== r.statusCode || s.cleaning !== String(r.inCleaning) || s.ooo !== String(r.outOfOrder); });
			ok(wrong.length === 0, `[D6] ${f.name}: every room matches the data`, wrong.map((r) => r.number).join());

			const { plan } = (await call(page, "GET", `/floors/${f.id}/plan`)).json;
			const spaces = plan.spaces.filter((s) => s.roomId);
			const numberOf = (s) => b.rooms.find((r) => r.id === s.roomId).number;
			// a point well inside every room, at three zoom levels
			const missed = [];
			let taps = 0;
			for (const zoom of [0, 500, 2000]) for (const s of spaces) {
				if (zoom) {
					await tap(page, "map-zoom-fit");
					await page.waitForTimeout(230);
					const [x, y] = onScreen(await drawn(page, plan), [s.labelX, s.labelY]);
					await page.mouse.move(x, y);
					await page.mouse.wheel(0, -zoom);
					await page.waitForTimeout(60);
				}
				const at = onScreen(await drawn(page, plan), [s.labelX, s.labelY]);
				if (!(await reaches(page, at))) { missed.push(`${numberOf(s)}@${zoom} covered`); continue; }
				await page.mouse.click(...at);
				taps++;
				if (!(await until(async () => (await selected(page)).join() === numberOf(s), 700))) missed.push(`${numberOf(s)}@${zoom} → ${await selected(page)}`);
			}
			ok(missed.length === 0, `[D2] ${f.name}: a tap in each room outlines only that room, at 3 zoom levels (${taps} taps)`, missed.join("; "));

			// near every corner, just inside; and in the notch of the bounding box, just outside
			await tap(page, "map-zoom-fit");
			await page.waitForTimeout(250);
			const d = await drawn(page, plan);
			const bad = [];
			let edgeTaps = 0;
			for (const s of spaces) {
				const poly = s.polygon;
				const irregular = poly.length > 4 || poly.some((p, i) => { const q = poly[(i + 1) % poly.length]; return Math.abs(p[0] - q[0]) > 1 && Math.abs(p[1] - q[1]) > 1; });
				if (!irregular) continue;
				const probe = async (point, want) => {
					const at = onScreen(d, point);
					if (!(await reaches(page, at))) return;
					edgeTaps++;
					await page.mouse.click(...at);
					await page.waitForTimeout(40);
					const got = await selected(page);
					if (want ? got.join() !== numberOf(s) : got.includes(numberOf(s))) bad.push(`${numberOf(s)} ${want ? "inside" : "outside"} (${point.map(Math.round)}) → ${got}`);
				};
				for (const [x, y] of poly) for (const t of [0.08, 0.16, 0.24]) {
					const p = [x + (s.labelX - x) * t, y + (s.labelY - y) * t];
					if (inside(p, poly) && edgeDistance(p, poly) * d.scale >= 1.5) { await probe(p, true); break; }
				}
				const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
				for (const p of [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)], [Math.min(...xs), Math.max(...ys)]]) if (!inside(p, poly) && edgeDistance(p, poly) * d.scale > 12) await probe(p, false);
			}
			ok(bad.length === 0 && (edgeTaps > 0 || f.number === 1), `[D3] ${f.name}: taps near the edges of irregular rooms follow the real shape (${edgeTaps} taps)`, bad.join("; "));
			const corridor = plan.spaces.find((s) => !s.roomId);
			if (corridor) {
				await tapRoom(page, numberOf(spaces[0]));
				await page.mouse.click(...onScreen(d, [corridor.labelX, corridor.labelY]));
				await page.waitForTimeout(100);
				ok((await selected(page)).length === 0, `[D4] ${f.name}: a tap in the ${corridor.kind} selects no room`, await selected(page));
			}
		}

		const tapped = await board(page);
		ok(tapped.revision === b.revision, "[E3] hundreds of taps with Select changed nothing", `${b.revision} → ${tapped.revision}`);

		// drag, wheel, buttons, touch
		const { plan } = (await call(page, "GET", `/floors/${b.floors.find((f) => f.number === 5).id}/plan`)).json;
		await tap(page, "map-zoom-in");
		await tap(page, "map-zoom-in");
		await page.waitForTimeout(300);
		const v = (await drawn(page, plan)).view;
		const mid = [(v.left + v.right) / 2, (v.top + v.bottom) / 2];
		let from = await drawn(page, plan);
		await page.mouse.move(...mid);
		await page.mouse.down();
		await page.mouse.move(mid[0] - 70, mid[1] - 40, { steps: 8 });
		await page.mouse.up();
		await page.waitForTimeout(150);
		let to = await drawn(page, plan);
		ok(Math.abs(to.x - from.x) > 30 && (await selected(page)).length === 0, "[D5] a mouse drag moves the map and taps no room", JSON.stringify([from.x, to.x, await selected(page)]));
		await page.mouse.wheel(0, 300);
		await page.waitForTimeout(150);
		ok((await drawn(page, plan)).scale < to.scale, "[D5] the wheel zooms");
		const cdp = await context.newCDPSession(page);
		await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
		const touch = (type, ...points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], i) => ({ x, y, id: i })) });
		from = await drawn(page, plan);
		await touch("touchStart", mid);
		for (let i = 1; i <= 8; i++) await touch("touchMove", [mid[0] + i * 7, mid[1] + i * 3]);
		await touch("touchEnd");
		await page.waitForTimeout(200);
		to = await drawn(page, plan);
		ok(Math.abs(to.x - from.x) > 15 && (await selected(page)).length === 0, "[D5] a finger drag moves the map and taps no room", JSON.stringify([from, to]));
		// symmetric pinches (the midpoint stays put), at the speed of a flick and of a slow spread
		const pinch = async (stepMs) => {
			await touch("touchStart", [mid[0] - 30, mid[1]], [mid[0] + 30, mid[1]]);
			for (let i = 1; i <= 8; i++) {
				await page.waitForTimeout(stepMs);
				await touch("touchMove", [mid[0] - 30 - i * 7, mid[1]], [mid[0] + 30 + i * 7, mid[1]]);
			}
			await touch("touchEnd");
			await page.waitForTimeout(300);
		};
		for (const [speed, stepMs] of [["slow", 90], ["quick", 20]]) {
			await tap(page, "map-zoom-fit");
			await page.waitForTimeout(300);
			const was = (await drawn(page, plan)).scale;
			const began = Date.now();
			await pinch(stepMs);
			const ms = Date.now() - began - 300;
			ok((await drawn(page, plan)).scale > was * 1.2 && (await selected(page)).length === 0, `[D5] a ${speed} pinch zooms and taps no room`, `${ms} ms, scale ${was} → ${(await drawn(page, plan)).scale}, selected: ${await selected(page)}`);
		}
		// the same quick pinch with the Assign tool must not change an assignment
		await pick(page, "Dana");
		await tap(page, "map-zoom-fit");
		await page.waitForTimeout(300);
		const target = plan.spaces.find((x) => x.roomId === "room_505");
		const at = onScreen(await drawn(page, plan), [target.labelX, target.labelY]);
		mid[0] = at[0];
		mid[1] = at[1];
		const quiet = (await board(page)).revision;
		await pinch(20);
		await page.waitForTimeout(700);
		const popup = await here(page, "map-cant-assign");
		if (!ok((await board(page)).revision === quiet && !popup, "[D5] a quick pinch over 505 with Assign (Dana) assigns nothing", `505 → ${await assignee(page, "505")}, popup: ${popup}`)) await shot(page, "14-pinch-assigned-a-room");
		await resetDemo("work");
		await tap(page, "map-tool-select");
		await page.waitForTimeout(500);
		await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });

		// Select tool
		const before = await board(page);
		await tapRoom(page, "104");
		const panel = await text(page, "map-room-panel");
		ok(/104/.test(panel) && /Maya/.test(panel) && (await here(page, "map-room-note")), "[E1] Select 104: details, worker and note", panel);
		await tapRoom(page, "207");
		ok(/unassigned|nobody/i.test(await text(page, "map-room-panel")), "[E2] Select 207: nobody is assigned", await text(page, "map-room-panel"));
		await tapRoom(page, "402");
		await seen(page, "map-room-in-cleaning");
		const t1 = seconds(await text(page, "map-room-panel"));
		await page.waitForTimeout(1500);
		ok(seconds(await text(page, "map-room-panel")) > t1 && t1 >= 760, "[E4] Select 402: the timer runs", t1);
		const owners = (x) => JSON.stringify(x.rooms.map((r) => [r.number, r.jobs.map((j) => [j.id, j.assigneeId])]));
		const after = await board(page);
		ok(owners(after) === owners(before) && after.revision === before.revision, "[E3] all those taps with Select changed no assignment");
	},

	async assign() {
		const page = await mapTab();
		await tap(page, "map-tool-assign");
		await seen(page, "map-find-worker");
		const b0 = await board(page);
		await loc(page, "sheet-close").click();
		await page.waitForTimeout(400);
		await tapRoom(page, "207");
		await page.waitForTimeout(500);
		ok((await assignee(page, "207")) === "unassigned" && (await board(page)).revision === b0.revision, "[F1] Assign opens Find a worker; without a worker a tap assigns nothing");

		const undoable = async (label, worker, number, message, during) => {
			await pick(page, worker);
			if (!(await page.locator(`[data-testid="map-room-${number}"]`).count())) await floor(page, number[0]);
			const was = [await assignee(page, number), JSON.stringify(await bars(page))];
			await tapRoom(page, number);
			const done = await until(async () => (await assignee(page, number)) === during && (await text(page, "banner-title")) === message);
			const now = await bars(page);
			const b = await board(page);
			const w = workerOf(b, worker);
			const same = now.rooms === `${w.workload.rooms}/${w.limits.maxRooms}` && now.time === `${w.workload.plannedMinutes}/${w.workload.minutesLeft} min` && now.checkouts.startsWith(`${w.workload.checkouts}/`);
			ok(done && JSON.stringify(now) !== was[1] && same, `[${label}] ${worker} + ${number}: "${message}", bars follow (${was[1]} → ${JSON.stringify(now)})`, `${await text(page, "banner-title").catch(() => "no banner")}; ${await assignee(page, number)}; ${JSON.stringify(now)}; ${JSON.stringify(w.workload)}`);
			await tap(page, "banner-action");
			ok(await until(async () => (await assignee(page, number)) === was[0] && JSON.stringify(await bars(page)) === was[1]), `[F6] Undo after ${label} puts ${number} and the bars back`, `${await assignee(page, number)} ${JSON.stringify(await bars(page))}`);
		};
		await undoable("F3", "Dana", "210", "210 assigned to Dana", seeded("Dana").id);
		await undoable("F4", "Dana", "208", "208 unassigned from Dana", "unassigned");
		await undoable("F5", "Dana", "204", "204 moved from Priya to Dana", seeded("Dana").id);

		// every reason, in the order of docs/DEMO_DATA.md
		const steps = [
			["F8 rooms", "Grace", "407", "Can't assign: Grace is at 10 of 10 rooms."],
			["F9 exactly at the limit", "Priya", "207", null],
			["F8 checkouts", "Priya", "210", "Can't assign: Priya is at 4 of 4 checkouts."],
			["F8 floors", "Aisha", "303", "Can't assign: Aisha is at 2 of 2 floors."],
			["F9 second floor", "Maya", "303", null],
			["F8 floors, the long way", "Maya", "407", "Can't assign: Maya is at 2 of 2 floors."],
			["F8 time", "Luis", "505", "Can't assign: Luis has 185 of 199 minutes planned, and this needs 30."],
			["F8 time, maintenance", "Sam", "302", "Can't assign: Sam has 175 of 199 minutes planned, and this needs 60."],
			["F12 work order", "Sam", "413", null],
			["F8 time, the long way", "Sam", "501", "Can't assign: Sam has 190 of 199 minutes planned, and this needs 30."],
			["F10 no clean", "Dana", "101", "Can't assign: 101 doesn't need a clean."],
			["F10 no work order", "Ben", "207", "Can't assign: 207 has no open work order."],
			["F10 clean in progress", "Dana", "402", "Can't assign: Aisha is already cleaning 402."],
			["F10 work order in progress", "Ben", "305", "Can't assign: Sam is already working on 305."],
			["F10 clean done", "Dana", "102", "Can't assign: 102 is already cleaned."],
			["F10 work order done", "Ben", "211", "Can't assign: the work order in 211 is done."],
			["F10 out of order", "Dana", "302", "Can't assign: 302 is out of order."],
			["F11 shift ended", "Rosa", "304", "Can't assign: Rosa's shift has ended."],
			["F11 shift not started", "Tomas", "304", "Can't assign: Tomas's shift hasn't started."],
		];
		let current = "";
		for (const [label, worker, number, refusal] of steps) {
			if (current !== worker) await pick(page, worker);
			current = worker;
			if (!(await page.locator(`[data-testid="map-room-${number}"]`).count())) await floor(page, number[0]);
			const was = await assignee(page, number);
			const revision = (await board(page)).revision;
			await tapRoom(page, number);
			if (refusal === null) {
				ok(await until(async () => (await assignee(page, number)) === seeded(worker).id), `[${label}] ${worker} + ${number}: allowed`, await assignee(page, number));
				continue;
			}
			const said = await until(async () => { const m = await text(page, "map-cant-assign-message"); return m === refusal && m; }, 4000);
			const actual = said || (await text(page, "map-cant-assign-message").catch(() => "no popup"));
			ok(said && (await assignee(page, number)) === was && (await board(page)).revision === revision, `[${label}] ${worker} + ${number}: "${refusal}"`, actual);
			// the server refuses it too, not only the app
			if (!["Sam", "Ben"].includes(worker)) {
				const direct = await call(page, "POST", `/properties/${HOTEL}/assignments`, assignBody(await board(page), number, worker));
				ok(direct.status === 409 && direct.json.error.message === refusal, `[${label}] the server refuses it as well`, JSON.stringify(direct));
			}
		}
		const b = await board(page);
		ok(cleanOf(b, "413").assigneeId === null, "[F12] assigning 413's work order left its clean alone");
		ok((await text(page, "map-worker-name")).startsWith("Tomas"), "[F13] the worker and panel stay while switching floors");
	},

	async work() {
		const maya = await signedOn("Maya");
		const jobs = (await call(maya, "GET", "/me/jobs")).json.jobs;
		const list = (section) => maya.$$eval(`[data-testid="work-section-${section}"] [data-testid^="work-job-"]`, (els) => els.map((el) => el.dataset.testid.slice(9)));
		const open = jobs.filter(({ job }) => job.state !== "completed");
		ok((await list("clean")).length === 4 && open.length === 4 && jobs.every(({ job }) => job.assigneeId === seeded("Maya").id) && (await text(maya, "work-section-clean-count")) === "4" && (await list("done")).length === 3, "[G1] My work: Maya's 4 rooms to do and 3 done, with correct counts");
		const map = await mapTab();
		await maya.locator('[data-testid="work-job-job_clean_103"]:visible').click();
		await tap(maya, "work-start");
		await seen(maya, "work-timer");
		const t = seconds(await text(maya, "work-timer"));
		await maya.waitForTimeout(2100);
		const t2 = seconds(await text(maya, "work-timer"));
		const room = await until(async () => { const r = await roomData(map, "103"); return r.cleaning === "true" && r; });
		ok(t2 - t >= 2 && t2 < 60 && room?.status === "VD", "[G2] starting a clean: the timer runs, the room stays dirty and shows in cleaning", `${t} → ${t2}, ${JSON.stringify(room)}`);

		await maya.reload();
		await seen(maya, "no-properties");
		ok(true, "[A6, G3 amended] a reload in the middle of a clean gives a new, unbound phone");
		await maya.close();
		const again = await signedOn("Maya");
		await again.locator('[data-testid="work-job-job_clean_103"]:visible').click();
		ok(seconds(await text(again, "work-timer")) >= t2, "[G3 amended] signing on again, the timer continues from the right time", await text(again, "work-timer"));
		await tap(again, "work-complete");
		await seen(again, "work-screen");
		ok((await until(async () => (await text(again, "work-section-clean-count")) === "3")) && (await again.locator('[data-testid="work-section-done"] [data-testid="work-job-job_clean_103"]').count()) === 1 && (await until(async () => (await roomData(map, "103")).status === "VC")), "[G4] completing it: room clean, moved to Done today, count 4 → 3, map updated");

		const theirs = await call(again, "POST", "/jobs/job_clean_205/start", {});
		ok(theirs.status === 403 && theirs.json.error.code === "NOT_YOUR_JOB", "[G7] another person's job through the API is refused", JSON.stringify(theirs));

		const sam = await signedOn("Sam");
		const before = (await board(map)).rooms.find((r) => r.number === "305");
		await sam.locator('[data-testid="work-job-job_wo_305_ac"]:visible').click();
		await tap(sam, "work-complete");
		await seen(sam, "work-screen");
		const after = (await board(map)).rooms.find((r) => r.number === "305");
		ok((await until(async () => (await sam.locator('[data-testid="work-section-work_order"] [data-testid="work-job-job_wo_305_ac"]').count()) === 0)) && after.jobs.find((j) => j.id === "job_wo_305_ac").state === "completed" && after.statusCode === before.statusCode, "[G6] maintenance completes the 305 work order: it leaves the open list, the room stays dirty");
	},

	/** An impatient double tap must act once and must not show an error. */
	async double() {
		const maya = await signedOn("Maya");
		const falseError = (page) => says(page, /changed on another phone/, 1500);
		await maya.locator('[data-testid="work-job-job_clean_103"]:visible').click();
		await loc(maya, "work-start").dblclick();
		let error = await falseError(maya);
		if (error) await shot(maya, "16-double-tap-start");
		ok(!error && (await here(maya, "work-timer")), "a double tap on Start clean starts it once, without an error", "it started, but the phone says \"This changed on another phone. It's up to date now.\"");
		const sam = await signedOn("Sam");
		await sam.locator('[data-testid="work-job-job_wo_305_ac"]:visible').click();
		await loc(sam, "work-complete").dblclick();
		error = await falseError(sam);
		if (error) await shot(sam, "16b-double-tap-complete");
		ok(!error && (await here(sam, "work-screen")), "a double tap on Complete work order completes it once and returns to My work", "it completed, but the phone stays on the job with \"This changed on another phone. It's up to date now.\"");
	},

	async live() {
		const map = await mapTab();
		const priya = await signedOn("Priya");
		await floor(map, 2);
		await pick(map, "Priya");
		const card = priya.locator('[data-testid="work-job-job_clean_207"]:visible');
		const start = Date.now();
		await tapRoom(map, "207");
		ok(await until(async () => (await card.count()) > 0, 6000), `[H1] a room assigned on Jordan's map appears in Priya's open My work (${Date.now() - start} ms)`);
		await shot(priya, "live-priya-new-room");
		await tapRoom(map, "207");
		ok(await until(async () => (await card.count()) === 0, 6000), "[H1] and unassigning takes it away");

		// H2: Priya has one checkout slot; two supervisors go for it with different rooms
		const other = await signedOn("Jordan");
		let b = await board(map);
		const race = await Promise.all([call(map, "POST", `/properties/${HOTEL}/assignments`, assignBody(b, "207", "Priya")), call(other, "POST", `/properties/${HOTEL}/assignments`, assignBody(b, "210", "Priya"))]);
		ok(race.map((r) => r.status).sort().join() === "200,409", "[H2] two supervisors fill a worker's last slot at once: exactly one succeeds", JSON.stringify(race.map((r) => [r.status, r.json.error?.code])));
		b = await board(map);
		const same = await Promise.all([map, other].map((p) => call(p, "POST", `/properties/${HOTEL}/assignments`, assignBody(b, "209", "Maya"))));
		const maya = seeded("Maya").id;
		ok(same.every((r) => r.status === 200) && cleanOf(await board(map), "209").assigneeId === maya, "[H3] two supervisors tap the same room for the same worker: assigned, not toggled off", JSON.stringify(same.map((r) => [r.status, r.json.error?.code, r.json.outcome])));

		// H4 with stale screens: the start wins, the reassignment is refused
		b = await board(map);
		await call(priya, "POST", "/jobs/job_clean_205/start", {});
		const late = await call(map, "POST", `/properties/${HOTEL}/assignments`, assignBody(b, "205", "Dana"));
		ok(late.status === 409 && late.json.error.code === "WORK_IN_PROGRESS", "[H4] a clean that has just started cannot be reassigned", JSON.stringify(late.json));

		// H6: Priya's tab alone goes offline
		const cdp = await context.newCDPSession(priya);
		const offline = (value) => cdp.send("Network.emulateNetworkConditions", { offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
		await cdp.send("Network.enable");
		await offline(true);
		await priya.evaluate(() => window.__lance.dropLive());
		b = await board(map);
		const moved = await call(map, "POST", `/properties/${HOTEL}/assignments`, assignBody(b, "206", "Dana"));
		const note = await call(map, "POST", "/jobs/job_clean_204/notes", { body: "Left while you were offline" });
		await priya.waitForTimeout(2500);
		ok((await priya.locator('[data-testid="work-job-job_clean_206"]:visible').count()) === 1, "(while offline Priya still sees 206)");
		await shot(priya, "live-priya-offline");
		await offline(false);
		ok(moved.status === 200 && note.status === 200 && (await until(async () => (await priya.locator('[data-testid="work-job-job_clean_206"]:visible').count()) === 0, 40_000)), "[H6] after reconnecting, the phone catches up with what changed", JSON.stringify([moved.status, note.status]));
	},

	/** Decision 1: nothing is stored in the browser; a reload is a new phone. */
	async storage() {
		const first = await tab();
		const admin = await adminTab();
		const priya = await signedOn("Priya");
		await priya.locator('[data-testid="work-job-job_clean_205"]:visible').click();
		await tap(priya, "work-start");
		await fill(priya, "work-note-input", "Storage check");
		await tap(priya, "work-note-save");
		const map = await mapTab();
		await pick(map, "Dana");
		await tapRoom(map, "210");
		const { page: requester } = await requestTab("both", "Kim Lee");
		const all = { "first screen": first, admin, "My work": priya, map, requester };
		const phones = new Set();
		for (const [name, page] of Object.entries(all)) {
			const s = await browserStorage(page);
			ok(Object.values(s).every((v) => v === 0 || v === ""), `nothing stored in the browser (${name})`, JSON.stringify(s));
			phones.add(await page.evaluate(() => window.__lance.phone().installation.installationId));
		}
		ok(phones.size === 5, "[I3] five tabs, five phones");
		for (const [name, page] of Object.entries(all)) {
			await page.reload();
			const fresh = await shows(page, "no-properties", 15_000);
			await page.waitForFunction(() => window.__lance.phone().installation !== null);
			const state = await page.evaluate(() => window.__lance.phone());
			ok(fresh && state.session === null && !phones.has(state.installation.installationId), `[A6, I2 amended] reloading ${name} gives a fresh unbound phone on the first screen`);
			const s = await browserStorage(page);
			ok(Object.values(s).every((v) => v === 0 || v === ""), `still nothing stored after the reload (${name})`, JSON.stringify(s));
		}
	},

	async admin() {
		// something to reset: 207 to Priya, a new person, phones
		const map = await mapTab();
		await floor(map, 2);
		await pick(map, "Priya");
		await tapRoom(map, "207");
		await until(async () => (await assignee(map, "207")) === seeded("Priya").id);
		const priya = await signedOn("Priya");
		const boss = await adminTab();
		const add = () => call(boss, "POST", "/staff", { name: "Console Person", role: "housekeeper" });
		await add();

		const page = await context.newPage();
		await page.setViewportSize({ width: 1360, height: 900 });
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		await page.goto(ADMIN_URL);
		await fill(page, "gate-password", "lance");
		await tap(page, "gate-submit");
		ok((await says(page, "Wrong password.")) && !(await here(page, "console")), "a wrong console password is refused");
		const direct = await fetch(`${BASE_URL}/api/health`).then(() => page.evaluate(async () => (await fetch("/api/tables/staff", { headers: { "X-Admin-Password": "nope" } })).status));
		ok(direct === 401, "and the data endpoints refuse it too", direct);
		await fill(page, "gate-password", CONSOLE_PASSWORD);
		await tap(page, "gate-submit");
		await seen(page, "console");
		await until(async () => (await text(page, "admin-state")) === "Works");
		ok((await text(page, "backend-state")) === "Working", "winstonlance opens the console; status is healthy");
		ok((await text(page, "admin-username")) === "winston@lance.live" && (await text(page, "admin-password")) === "lance" && (await text(page, "admin-state")) === "Works", "it shows the app admin sign-in winston@lance.live / lance, checked against the database");
		const signIns = await text(page, "signins");
		const missing = info.properties.flatMap((p) => p.staff).filter((s) => !signIns.includes(s.name) || (s.pin && !signIns.includes(s.pin)));
		ok(missing.length === 0, "it lists every person's PIN", missing.map((s) => s.name).join());
		await shot(page, "11-admin-console", true);
		for (const name of await page.locator("#tabs button").evaluateAll((all) => all.map((x) => x.dataset.tab))) {
			await tap(page, `tab-${name}`);
			await page.waitForFunction(() => !/^Loading$/.test(document.querySelector("#view").textContent));
			const content = await page.locator("#view").innerText();
			ok(!/could not be loaded/.test(content) && (name === "floors" ? (await page.locator("#view svg polygon").count()) > 58 : content.length > 10), `entity view: ${name}`, content.slice(0, 200));
			if (["rooms", "floors", "staff"].includes(name)) await shot(page, `12-admin-${name}`, name === "floors");
		}
		const press = async (name) => {
			await tap(page, `reset-${name}`);
			await page.getByTestId("confirm").waitFor();
			const asked = await page.locator("#confirm-text").innerText();
			await page.getByTestId("confirm-yes").click();
			await page.waitForFunction(() => /finished at|did not work/.test(document.querySelector("#result").textContent), null, { timeout: 60_000 });
			const said = await text(page, "result");
			await page.locator("#result button").click();
			return { asked, said, fine: !/did not work/.test(said) };
		};
		const row = async (table, words) => {
			await tap(page, `tab-${table}`);
			await page.waitForFunction(() => !/^Loading$/.test(document.querySelector("#view").textContent));
			return (await page.locator("#view tbody tr", { hasText: words }).allInnerTexts()).join(" | ");
		};

		await tap(page, "reset-work");
		await page.getByTestId("confirm-no").click();
		ok((await assignee(map, "207")) === seeded("Priya").id, "cancelling a reset changes nothing");
		let r = await press("work");
		ok(r.fine && (await until(async () => (await assignee(map, "207")) === "unassigned")) && (await until(async () => (await priya.locator('[data-testid="work-job-job_clean_207"]:visible').count()) === 0)) && (await here(priya, "work-screen")), "Reset work: 207 is unassigned again on the open map and on Priya's phone; people stay signed on", r.said);
		ok(/Console Person/.test(await row("staff", "Console Person")), "Reset work keeps the added person");

		r = await press("clear-staff");
		ok(r.fine && (await until(async () => (await row("staff", "Console Person")) === "")) && (await here(priya, "work-screen")), "Clear added users: the added person is gone, Priya stays signed on", r.said);

		await add();
		await call(priya, "POST", "/auth/pin", { propertyId: HOTEL, staffId: seeded("Maya").id, pin: "0000" });
		for (let i = 0; i < 4; i++) await call(priya, "POST", "/auth/pin", { propertyId: HOTEL, staffId: seeded("Maya").id, pin: "0000" });
		r = await press("staff");
		ok(r.fine && (await shows(priya, `property-${HOTEL}`, 10_000)) && (await until(async () => (await row("staff", "Console Person")) === "")), "Reset users: Priya is signed off, her phone stays bound, the added person is gone", r.said);
		await signedOn("Maya", priya);
		ok(true, "Reset users: a person who was locked signs on with the seeded PIN again");
		const grace = await call(priya, "POST", "/auth/pin", { propertyId: HOTEL, staffId: seeded("Grace").id, pin: "9999" });
		ok(!(grace.status === 403 && /unlocked/.test(r.asked)), "the confirmation text of Reset users is true for Grace", `the dialog says "${r.asked}" but Grace is still locked`);

		r = await press("access");
		ok(r.fine && (await shows(priya, "no-properties", 25_000)) && (await shows(boss, "no-properties", 25_000)), "Clear phones and access: every tab goes back to an empty first screen", r.said);
		ok(/Maya Chen/.test(await row("staff", "Maya Chen")), "and staff are kept");

		const again = await boundTab();
		await call(again, "POST", "/access-requests", { wantsPhone: true, wantsUser: false });
		r = await press("all");
		ok(r.fine && (await shows(again, "no-properties", 25_000)), "Reset the whole demo: the tab goes back to the first screen", r.said);
		ok(await until(async () => (await Promise.all(["sessions", "requests", "codes", "bindings"].map((t) => page.locator(`[data-tab="${t}"] span`).innerText()))).every((n) => n === "0")), "and no session, request, code or binding is left");
		const s = await browserStorage(page);
		ok(Object.values(s).every((x) => x === 0 || x === ""), "the console stores nothing in the browser", JSON.stringify(s));
		ok(errors.length === 0, "no page errors in the console", errors.join("; "));
		await page.close();
	},

	async reset() {
		const map = await mapTab();
		await pick(map, "Dana");
		await tapRoom(map, "210");
		const priya = await signedOn("Priya");
		const admin = await adminTab();
		const idle = await boundTab();
		const { page: requester } = await requestTab("both", "Kim Lee");
		const presser = await signedOn("Jordan");
		await tap(presser, "tab-more");
		await tap(presser, "more-demo");
		await tap(presser, "demo-reset");
		await tap(presser, "demo-reset-confirm");
		const start = Date.now();
		const back = await Promise.all(Object.entries({ "the tab that pressed it": presser, "the map": map, "My work": priya, "the admin panel": admin, "a bound phone on the first screen": idle, "a request code": requester }).map(async ([name, page]) => [name, await shows(page, "no-properties", 30_000), Date.now() - start]));
		for (const [name, done, ms] of back) ok(done, `[I4] Reset demo: ${name} returns to the empty first screen (${ms} ms)`);
		const fresh = await mapTab();
		ok((await assignee(await (async () => (await floor(fresh, 2), fresh))(), "210")) === "unassigned", "[I4] the seed data is back");
	},

	/** I6: sign-ins hash a password or PIN; at a person's pace none may hit the Worker's CPU limit (error 1102). */
	async cpu() {
		const gap = Number(process.env.LANCE_SIGNIN_GAP_MS ?? 5000);
		const tries = Number(process.env.LANCE_SIGNIN_TRIES ?? 10);
		const failures = { admin: [], pin: [] };
		let pictured = false;
		const attempt = async (page, kind, route, press, arrived) => {
			const answer = page.waitForResponse((r) => r.url().endsWith(route));
			await press();
			const status = (await answer).status();
			if (status === 200) return seen(page, arrived);
			await page.waitForTimeout(600);
			const words = (await page.locator(`${id("inline-error")}, ${id("error-message")}, ${id("pin-error")}`).allInnerTexts()).join(" ");
			failures[kind].push(`HTTP ${status} "${words}"`);
			if (!pictured) await shot(page, "17-sign-in-cpu-limit");
			pictured = true;
		};
		for (let i = 0; i < tries; i++) {
			const page = await tab();
			await tap(page, "bind-new-property");
			await tap(page, "bind-admin");
			await attempt(page, "admin", "/api/auth/admin", () => adminLogin(page), "admin-choose-hotel");
			await page.waitForTimeout(gap);
			if (await here(page, "admin-choose-hotel")) {
				await tap(page, `choose-hotel-${HOTEL}`);
				await seen(page, "admin-panel");
				await tap(page, "admin-logout");
				await seen(page, `property-${HOTEL}`, 30_000);
				await choosePerson(page, "Jordan");
				await attempt(page, "pin", "/api/auth/pin", () => enterPin(page, seeded("Jordan").pin), "work-screen");
				await page.waitForTimeout(gap);
			}
			await page.close();
		}
		ok(failures.admin.length === 0, `[I6] ${tries} admin logins, ${gap} ms apart: no CPU limit errors`, `${failures.admin.length} failed: ${failures.admin.join("; ")}`);
		ok(failures.pin.length === 0, `[I6] PIN sign-ons, ${gap} ms apart: no CPU limit errors`, `${failures.pin.length} failed: ${failures.pin.join("; ")}`);
	},

	/** Pictures for a person to judge, on fresh data. */
	async look() {
		const first = await tab();
		await shot(first, "01-first-screen");
		const { page: requester } = await requestTab("both", "Nina Reyes");
		await requester.waitForTimeout(400);
		await shot(requester, "03-request-code");
		const admin = await adminTab();
		await shot(admin, "04a-admin-panel");
		await typeCode(admin, await text(requester, "request-code"));
		await seen(admin, "review-request");
		await admin.waitForTimeout(400);
		await shot(admin, "04-admin-review");
		await shot(requester, "03b-being-reviewed");
		const maya = await boundTab();
		await shot(maya, "01b-first-screen-bound");
		await tap(maya, `property-${HOTEL}`);
		await seen(maya, `staff-${seeded("Maya").id}`);
		await tap(maya, `staff-${seeded("Maya").id}`);
		await maya.waitForTimeout(400);
		await shot(maya, "02-sign-on-who-are-you");
		await tap(maya, "continue-as");
		await seen(maya, "pin-entry");
		await enterPin(maya, "11");
		await maya.waitForTimeout(300);
		await shot(maya, "02b-sign-on-pin");
		await enterPin(maya, "11");
		await seen(maya, "work-screen");
		await maya.waitForTimeout(500);
		ok(!(await here(maya, "banner")), "the message about binding the phone does not follow the next person to My work");
		await shot(maya, "05-my-work");
		await maya.locator('[data-testid="work-job-job_clean_103"]:visible').click();
		await tap(maya, "work-start");
		await maya.waitForTimeout(2500);
		await shot(maya, "06-clean-in-progress");
		await tap(maya, "work-complete");
		await seen(maya, "banner");
		await maya.waitForTimeout(500);
		await shot(maya, "06b-clean-completed");
		const map = await mapTab();
		const box = async (testId) => loc(map, testId).boundingBox();
		const tabsInSight = async (width) => {
			for (const n of [1, 2, 3, 4, 5]) {
				const b = await box(`map-floor-${n}`);
				if (!b || b.x < 0 || b.x + b.width > width + 0.5) return false;
			}
			return true;
		};
		ok(await tabsInSight(PHONE.width), "all five floor tabs are in sight on a phone");
		for (const n of [1, 2, 3, 4, 5]) {
			await floor(map, n);
			await shot(map, `07-map-floor-${n}`);
		}
		await floor(map, 4);
		await tapRoom(map, "402");
		await map.waitForTimeout(400);
		await shot(map, "07b-map-select-402");
		await tap(map, "map-tool-assign");
		await map.waitForTimeout(500);
		await shot(map, "08a-find-a-worker");
		await tap(map, `map-worker-option-${seeded("Priya").id}`);
		await floor(map, 2);
		await tapRoom(map, "207");
		await seen(map, "banner");
		await map.waitForTimeout(700);
		const below = async (testId) => (await box(testId)).y >= (await box("map-viewport")).y + (await box("map-viewport")).height - 0.5;
		ok(await below("banner"), "the message with Undo is under the map and covers no room");
		await shot(map, "08-assign-worker-panel");
		await tapRoom(map, "210");
		await seen(map, "map-cant-assign");
		await map.waitForTimeout(500);
		ok((await below("map-cant-assign")) && (await box("map-cant-assign")).y + (await box("map-cant-assign")).height <= (await box("map-tool-assign")).y + 0.5, "Can't assign is under the map and above the tools");
		await shot(map, "09-cant-assign");
		await map.setViewportSize({ width: 1280, height: 900 });
		await map.waitForTimeout(700);
		const state = async () => [await loc(map, "map-floor-2").getAttribute("aria-selected"), await loc(map, "map-tool-assign").getAttribute("aria-selected"), await text(map, "map-worker-name").catch(() => "no worker")].join(" / ");
		ok((await state()) === "true / true / Priya Patel", "widening the window keeps the floor, the tool and the worker", await state());
		await shot(map, "10-desktop-map");
		await first.setViewportSize({ width: 1280, height: 900 });
		await first.waitForTimeout(500);
		await shot(first, "10b-desktop-first");
		await tap(first, "open-demo-menu");
		await seen(first, "demo-admin");
		await first.setViewportSize(PHONE);
		await first.waitForTimeout(400);
		await shot(first, "13-demo-menu");
		// Narrow phone, the smallest common size
		await map.setViewportSize({ width: 360, height: 640 });
		await map.waitForTimeout(600);
		ok((await state()) === "true / true / Priya Patel" && (await tabsInSight(360)), "narrowing it again keeps them too, with all floor tabs in sight", await state());
		// On the smallest phone the plan must stay readable while a message has its line under the map:
		// at the whole-floor view it uses most of the width, and the worker's bars stay in sight.
		const planShare = async () => (await map.locator(`${id("map-viewport")} svg`).first().boundingBox()).width / 360;
		const numberHeight = async () => (await box("map-room-207")).height;
		const barsInSight = async () => (await box("map-bar-floors")).y + (await box("map-bar-floors")).height <= 640.5 && (await box("map-worker-next")).y + (await box("map-worker-next")).height <= 640.5;
		const readable = async (when) => {
			const [share, label] = [await planShare(), await numberHeight()];
			ok(share >= 0.7 && label >= 30, `360 × 640, ${when}: the plan uses most of the width`, `${Math.round(share * 100)}% of the width, room label ${Math.round(label)} px tall`);
		};
		await readable("Assign with its hint line");
		ok(await barsInSight(), "360 × 640: the worker's four bars and next rooms are all in sight");
		await tapRoom(map, "210");
		await seen(map, "map-cant-assign");
		await map.waitForTimeout(500);
		await readable("Can't assign showing");
		ok((await below("map-cant-assign")) && (await barsInSight()), "360 × 640: Can't assign is under the map and the bars are still in sight");
		await shot(map, "10c-map-small-phone");
		await tapRoom(map, "207");
		await seen(map, "banner");
		await map.waitForTimeout(600);
		await readable("a two-line message with Undo showing");
		ok(await below("banner"), "360 × 640: the message with Undo is under the map");
		await shot(map, "10e-map-small-phone-undo");
		await tap(map, "map-tool-select");
		await map.waitForTimeout(500);
		if (await here(map, "banner")) {
			await readable("Select with a message showing");
			ok((await box("map-panel")).height >= 150, "360 × 640: the panel under the message keeps a usable height", `${(await box("map-panel")).height}`);
		}
		await shot(map, "10d-map-small-phone-select");
		for (const [w, h] of [[375, 667], [412, 732]]) {
			await map.setViewportSize({ width: w, height: h });
			await map.waitForTimeout(600);
			const share = (await map.locator(`${id("map-viewport")} svg`).first().boundingBox()).width / w;
			ok(share >= 0.7 && (await tabsInSight(w)), `${w} × ${h}: the plan uses most of the width`, `${Math.round(share * 100)}%`);
		}
	},
};

(async () => {
	browser = await launch();
	const only = process.env.ONLY?.split(",");
	for (const [name, run] of Object.entries(groups)) {
		if (only && !only.includes(name)) continue;
		group = name;
		console.log(`\n# ${name}`);
		const began = Date.now();
		await resetDemo();
		info = await (await fetch(`${BASE_URL}/api/demo/info`)).json();
		context = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2 });
		tabs = [];
		try {
			await run();
		} catch (error) {
			ok(false, `${name} stopped`, `${String(error.message).split("\n").slice(0, 5).join(" ")} at ${String(error.stack).match(/tabs\.cjs:\d+/g)?.join(" < ")}`);
			for (const [i, page] of tabs.entries()) if (!page.isClosed()) await page.screenshot({ path: path.join(OUT_DIR, `stopped-${name}-${i}.png`) }).catch(() => {});
		}
		const errors = tabs.flatMap((p) => p.lanceErrors);
		ok(errors.length === 0, `no page errors (${name})`, errors.join("; "));
		for (const page of tabs) if (!page.isClosed() && name !== "storage") {
			const s = await browserStorage(page).catch((e) => ({ error: String(e) }));
			if (!Object.values(s).every((x) => x === 0 || x === "")) ok(false, "nothing is stored in the browser", JSON.stringify(s));
		}
		await context.close();
		console.log(`  (${((Date.now() - began) / 1000).toFixed(0)} s)`);
	}
	group = "all";
	ok(slowestLogout < 3000, `after an admin logs out, the first screen lists the hotel within 3 s (slowest ${slowestLogout} ms)`);
	await browser.close();
	await resetDemo();
	ok(refusedResets.length === 0, "[I6] every demo reset was accepted at the first try", `${refusedResets.length} refused: ${refusedResets[0]}`);
	fs.mkdirSync(OUT_DIR, { recursive: true });
	fs.writeFileSync(path.join(OUT_DIR, "results-tabs.json"), JSON.stringify(results, null, 1));
	const failed = results.filter((r) => !r.ok);
	console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
	for (const f of failed) console.log(`- [${f.group}] ${f.name}  → ${f.detail}`);
	process.exit(failed.length ? 1 : 0);
})().catch((error) => {
	console.error(error);
	process.exit(1);
});
