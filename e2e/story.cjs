#!/usr/bin/env node
/**
 * The main story of VERIFICATIONS.md, tapped through the real screens with one browser context
 * per phone: node e2e/story.cjs
 *   LANCE_URL  target (default http://127.0.0.1:8787)
 *
 * It RESETS THE DEMO at the start. Nothing is driven through the API except that reset and the
 * read of /api/demo/info (the sign-ins the Demo menu shows).
 *
 * The app keeps nothing in the browser, so "already bound" phones 3 and 4 are bound the only way
 * a new tab can be: an admin logs in on them once and logs out again.
 */
const { BASE_URL, launch, openPhone, browserStorage, assertNoBrowserStorage, shot } = require("./lib.cjs");
const { roomData, tapRoom } = require("./map/lib.cjs");

const id = (testId) => `[data-testid="${testId}"]`;
const failed = [];
let count = 0;
const ok = (condition, name, detail = "") => {
	count += 1;
	if (!condition) failed.push(name);
	console.log(`${condition ? "ok  " : "FAIL"} ${name}${condition || !detail ? "" : `  → ${detail}`}`);
};
const seen = (page, testId, timeout = 15_000) => page.locator(`${id(testId)}:visible`).first().waitFor({ timeout });
const tap = (page, testId) => page.locator(`${id(testId)}:visible`).last().click();
const fill = (page, testId, value) => page.locator(`${id(testId)}:visible`).last().fill(value);
const text = async (page, testId) => (await page.locator(`${id(testId)}:visible`).last().innerText()).trim();
const shows = (page, testId) => page.locator(`${id(testId)}:visible`).count().then((n) => n > 0);
const enterPin = async (page, pin) => {
	for (const digit of pin) await tap(page, `pin-key-${digit}`);
};
const until = async (fn, timeout = 10_000) => {
	const end = Date.now() + timeout;
	for (;;) {
		const value = await fn().catch(() => false);
		if (value || Date.now() > end) return value;
		await new Promise((r) => setTimeout(r, 150));
	}
};

async function main() {
	const reset = await fetch(`${BASE_URL}/api/demo/reset`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ scope: "all" }) });
	if (!reset.ok) throw new Error(`Reset failed: ${reset.status}`);
	const info = await (await fetch(`${BASE_URL}/api/demo/info`)).json();
	const hotel = info.properties[0];
	const person = (first) => hotel.staff.find((s) => s.name.startsWith(first));
	const jordan = person("Jordan");
	const priya = person("Priya");

	const browser = await launch();
	const phones = [];
	const phone = async (options) => {
		const page = await openPhone(browser, options);
		phones.push(page);
		await seen(page, "first-screen");
		await page.waitForFunction(() => window.__lance.phone().installation !== null);
		return page;
	};
	const adminLogin = async (page) => {
		await tap(page, "bind-new-property");
		await tap(page, "bind-admin");
		await fill(page, "admin-username", info.admin.username);
		await fill(page, "admin-password", info.admin.password);
		await tap(page, "admin-login-submit");
		await seen(page, "admin-choose-hotel");
		await tap(page, `choose-hotel-${hotel.property.id}`);
		await seen(page, "admin-panel");
	};
	const signOn = async (page, staff) => {
		await tap(page, `property-${hotel.property.id}`);
		await seen(page, "property-entry");
		await tap(page, `staff-${staff.id}`);
		await tap(page, "continue-as");
		await seen(page, "pin-entry");
		await enterPin(page, staff.pin);
		await seen(page, "work-screen");
	};

	try {
		// 1
		const p1 = await phone();
		// The empty list arrives after the hotels request, which takes longer over the internet than locally.
		ok(await until(() => shows(p1, "no-properties")), "a new tab is an unbound phone");
		await adminLogin(p1);
		ok((await text(p1, "admin-hotel")) === hotel.property.name, "1  phone 1: admin login binds the phone to Demo Hotel");
		await shot(p1, "story-1-admin");

		// 2
		const p2 = await phone();
		await tap(p2, "bind-new-property");
		await tap(p2, "bind-signup");
		await seen(p2, "signup-form");
		await fill(p2, "person-name", "Nina Reyes");
		await tap(p2, "role-housekeeper");
		await tap(p2, "signup-submit");
		await seen(p2, "request-code");
		const code = await text(p2, "request-code");
		ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code) && (await p2.locator("svg:visible").count()) > 0, "2  phone 2: sign up shows a QR code and a typed code", code);
		await shot(p2, "story-2-code");

		// 3
		await tap(p1, "admin-approve");
		await Promise.race([seen(p1, "approve-type"), seen(p1, "approve-scan")]);
		if (await shows(p1, "enter-code-instead")) await tap(p1, "enter-code-instead");
		await fill(p1, "request-code-input", code);
		await tap(p1, "request-code-submit");
		await seen(p1, "review-request");
		ok(
			(await text(p1, "review-hotel")) === hotel.property.name && (await shows(p1, "review-phone")) && /Nina Reyes/.test(await text(p1, "review-person")),
			"3  phone 1: the review names the hotel, the phone and the person",
		);
		await shot(p1, "story-3-review");

		// 4
		await tap(p1, "review-approve");
		await seen(p2, "create-pin");
		ok(true, "4  approve both: phone 2 moves to PIN creation without a refresh");

		// 5
		await enterPin(p2, "2468");
		await p2.locator("text=Enter the same 4 digits again.").waitFor();
		await enterPin(p2, "2468");
		await seen(p2, "work-screen");
		ok((await p2.locator('[data-testid^="work-job-"]:visible').count()) === 0, "5  phone 2: the new housekeeper lands on My work with no rooms");
		await shot(p2, "story-5-new-housekeeper");

		// 6
		const p3 = await phone();
		await adminLogin(p3);
		await tap(p3, "admin-logout");
		await seen(p3, `property-${hotel.property.id}`);
		await signOn(p3, jordan);
		await tap(p3, "tab-more");
		await tap(p3, "more-map");
		await seen(p3, "map-screen");
		await tap(p3, "map-floor-2");
		await p3.locator(id("map-room-207")).waitFor();
		await p3.waitForTimeout(400);
		const rooms = await p3.$$eval('[data-testid^="map-room-"]', (els) => els.map((el) => ({ ...el.dataset })));
		ok(rooms.length === 14 && rooms.every((r) => r.status && r.assignee), "6  phone 3: Jordan's map shows every room's status and assignee", JSON.stringify(rooms[0]));
		const before = await roomData(p3, "207");
		ok(before.assignee === "unassigned" && before.status === "VD", "   207 is an unassigned dirty room", JSON.stringify(before));
		await shot(p3, "story-6-map");

		// 7
		await tap(p3, "map-tool-assign");
		await tap(p3, `map-worker-option-${priya.id}`);
		await seen(p3, "map-worker-panel");
		const barBefore = await text(p3, "map-bar-rooms-value");
		await tapRoom(p3, "207");
		const assigned = await until(async () => (await roomData(p3, "207")).assignee === priya.id);
		const barAfter = await text(p3, "map-bar-rooms-value");
		ok(assigned && barAfter !== barBefore, "7  Assign, Priya, tap 207: the room shows Priya and her workload goes up", `${barBefore} → ${barAfter}`);
		await shot(p3, "story-7-assigned");

		// The newly approved housekeeper (no shift question): she can be assigned too, see VERIFICATIONS.md.
		// 8
		const p4 = await phone();
		await adminLogin(p4);
		await tap(p4, "admin-logout");
		await signOn(p4, priya);
		const card = p4.locator('[data-testid^="work-job-"]:visible', { hasText: "207" }).first();
		ok(await until(() => card.count().then((n) => n > 0)), "8  phone 4: Priya's My work has room 207");
		await shot(p4, "story-8-my-work");

		// 9
		await card.click();
		await seen(p4, "job-screen");
		await tap(p4, "work-start");
		await seen(p4, "work-timer");
		ok(await until(async () => (await roomData(p3, "207")).cleaning === "true"), "9  Priya starts: Jordan's map shows 207 in cleaning without a refresh");
		await shot(p3, "story-9-in-cleaning");
		await tap(p4, "work-complete");
		const clean = await until(async () => {
			const r = await roomData(p3, "207");
			return r.cleaning === "false" && r.status === "VC";
		});
		ok(clean, "9  Priya completes: Jordan's map shows 207 clean without a refresh", JSON.stringify(await roomData(p3, "207")));
		await shot(p3, "story-9-clean");
		await shot(p4, "story-9-done");

		// two tabs = two phones, nothing kept in the browser
		const states = await Promise.all(phones.map((p) => p.evaluate(() => window.__lance.phone().installation.installationId)));
		ok(new Set(states).size === phones.length, "every tab is its own phone (distinct installations)");
		for (const p of phones) assertNoBrowserStorage(await browserStorage(p));
		ok(true, "nothing is stored in the browser on any phone");
		ok(phones.every((p) => p.lanceErrors.length === 0), "no page errors", JSON.stringify(phones.flatMap((p) => p.lanceErrors)));
		await p4.reload();
		await seen(p4, "first-screen");
		await seen(p4, "no-properties").catch(() => {});
		ok(await shows(p4, "no-properties"), "a reloaded tab is a brand-new unbound phone");
	} finally {
		await browser.close();
	}
	console.log(`\n${count - failed.length} passed, ${failed.length} failed`);
	process.exitCode = failed.length === 0 ? 0 : 1;
}

main().catch((error) => {
	console.error(error);
	process.exitCode = 1;
});
