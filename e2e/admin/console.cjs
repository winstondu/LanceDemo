/**
 * Browser check of the demo admin console. OWNER: admin-site.
 *
 *   LANCE_ADMIN_URL=http://lance-admin.localhost:8840 LANCE_ALLOW_RESET=1 node e2e/admin/console.cjs
 *
 * Without LANCE_ALLOW_RESET=1 it only reads (safe against production). With it, the script adds
 * test data through the app API (LANCE_URL) and presses every reset. It needs the mock hotels.
 */
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { launch, browserStorage, assertNoBrowserStorage } = require("../lib.cjs");

const ADMIN_URL = (process.env.LANCE_ADMIN_URL || "http://lance-admin.localhost:8787").replace(/\/$/, "");
const APP_URL = (process.env.LANCE_URL || ADMIN_URL.replace("lance-admin.localhost", "127.0.0.1")).replace(/\/$/, "");
const PASSWORD = process.env.LANCE_ADMIN_PASSWORD || "winstonlance";
const RESETS = process.env.LANCE_ALLOW_RESET === "1";
const OUT = process.env.LANCE_E2E_OUT || path.join(__dirname, "../out/admin");

async function api(method, route, { installation, token, body } = {}) {
	const res = await fetch(`${APP_URL}/api${route}`, {
		method,
		headers: { "Content-Type": "application/json", ...(installation ? { "X-Lance-Installation": installation } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
		body: body ? JSON.stringify(body) : undefined,
	});
	const json = await res.json();
	if (!res.ok) throw new Error(`${method} ${route}: ${res.status} ${JSON.stringify(json)}`);
	return json;
}

(async () => {
	fs.mkdirSync(OUT, { recursive: true });
	const browser = await launch();
	const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	page.on("console", (m) => m.type() === "error" && !/401/.test(m.text()) && errors.push(m.text()));
	const id = (name) => page.getByTestId(name);
	const shot = (name, fullPage = false) => page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage });
	const step = (text) => console.log(`ok  ${text}`);

	await page.goto(ADMIN_URL);
	await shot("1-gate");
	await id("gate-password").fill("wrong");
	await id("gate-submit").click();
	await page.waitForFunction(() => document.querySelector("#gate-error").textContent !== "");
	assert.equal(await id("gate-error").textContent(), "Wrong password.");
	assert.equal(await id("console").isVisible(), false);
	step("a wrong password is refused");

	const open = async () => {
		await id("gate-password").fill(PASSWORD);
		await id("gate-submit").click();
		await id("console").waitFor({ state: "visible" });
		await page.waitForFunction(() => /Works|match/.test(document.querySelector('[data-testid="admin-state"]')?.textContent ?? ""));
	};
	await open();
	assert.equal(await id("backend-state").textContent(), "Working");
	// reading is not enough: the database must also take changes (D1 can refuse them when the daily allowance is used up)
	assert.match(await id("writes-state").textContent(), /^Working/);
	assert.equal(await id("admin-username").textContent(), "winston@lance.live");
	assert.equal(await id("admin-password").textContent(), "lance");
	step("the right password opens the console: backend working, app admin sign-in shown");
	// Both links to the app go to the app of this same stack (a local console must not send anyone to production).
	const appLinks = await page.$$eval('#app-link, [data-testid="signins"] dl.credentials a', (links) => links.map((a) => a.href.replace(/\/$/, "")));
	assert.deepEqual(appLinks, [APP_URL, APP_URL]);
	const appHealth = await (await fetch(`${appLinks[0]}/api/health`)).json();
	assert.equal(appHealth.ok, true);
	step(`"Open the app" and the App row link to this stack's app (${APP_URL})`);
	await shot("2-console", true);

	for (const tab of await page.locator("#tabs button").evaluateAll((all) => all.map((b) => b.dataset.tab))) {
		await id(`tab-${tab}`).click();
		await page.waitForFunction(() => !/^Loading$/.test(document.querySelector("#view").textContent));
		assert.doesNotMatch(await id("view").textContent(), /could not be loaded/, tab);
		if (["floors", "jobs", "events", "installations"].includes(tab)) await shot(`3-${tab}`, true);
	}
	step("every table opens");

	await id("tab-floors").click();
	await page.locator("#view svg polygon").first().waitFor();
	step(`floors are drawn (${await page.locator("#view svg").count()} plans, ${await page.locator("#view svg polygon").count()} shapes)`);

	await id("tab-staff").click();
	await page.locator("#view tbody tr").first().waitFor();
	const everyone = await page.locator("#view tbody tr").count();
	await id("search").fill("maya");
	const found = await page.locator("#view tbody tr").count();
	assert.ok(found >= 1 && found < everyone, "search narrows the table");
	await id("search").fill("");
	const firstHotel = () => page.locator("#hotel option").nth(1).getAttribute("value");
	let hotel = await firstHotel();
	await id("hotel-filter").selectOption(hotel);
	assert.ok((await page.locator("#view tbody tr").count()) < everyone, "the hotel filter narrows the table");
	await id("hotel-filter").selectOption("");
	step("search and hotel filter narrow the table");

	assertNoBrowserStorage(await browserStorage(page));
	await page.reload();
	assert.equal(await id("console").isVisible(), false);
	step("nothing is stored in the browser, and a reload asks for the password again");
	await open();

	if (RESETS) {
		const run = async (button, title) => {
			await button.click();
			await id("confirm").waitFor({ state: "visible" });
			await id("confirm-yes").click();
			await page.waitForFunction(() => /finished at|did not work/.test(document.querySelector("#result").textContent), undefined, { timeout: 60_000 });
			const text = await id("result").textContent();
			assert.doesNotMatch(text, /did not work/, title);
			step(`${title}: ${text.replace("Close", "")}`);
			await page.locator("#result button").click();
			const written = /Database rows written: (\d+)/.exec(text);
			return written ? Number(written[1]) : null;
		};
		const count = async (tab) => Number(await page.locator(`[data-tab="${tab}"] span`).textContent());

		/** The page reloads its counts right after an action. */
		const expectCount = (tab, n) =>
			page.waitForFunction(([t, want]) => document.querySelector(`[data-tab="${t}"] span`)?.textContent === String(want), [tab, n], { timeout: 10_000 });

		// cancelling the confirmation does nothing
		await id("reset-all").click();
		await shot("4-confirm");
		await id("confirm-no").click();
		assert.equal(await id("result").isVisible(), false);
		step("cancelling the confirmation runs nothing");

		await run(id("reset-all"), "Reset the whole demo");
		await page.waitForFunction(() => document.querySelector('[data-testid="admin-state"]')?.textContent === "Works");
		await shot("5-after-reset", true);
		hotel = await firstHotel();

		// a phone bound by the admin, a new person, a locked person, an open request
		const phone = await api("POST", "/installations", { body: { label: "Console check" } });
		const installation = `${phone.installationId}.${phone.secret}`;
		const signedOn = await api("POST", "/auth/admin", { installation, body: { username: "winston@lance.live", password: "lance" } });
		const token = signedOn.session.token;
		await api("POST", `/admin/properties/${hotel}/bind`, { installation, token });
		await api("POST", "/staff", { installation, token, body: { name: "Console Added", role: "housekeeper" } });
		const { staff } = await api("GET", `/properties/${hotel}/staff`, { installation });
		const maya = staff.find((s) => s.name === "Maya Chen");
		for (let i = 0; i < 5; i++) await api("POST", "/auth/pin", { installation, body: { propertyId: hotel, staffId: maya.id, pin: "0000" } }).catch(() => undefined);
		await api("POST", "/access-requests", { installation, body: { wantsPhone: true, wantsUser: false } });
		await id("refresh").click();

		const row = (text) => page.locator("#view tbody tr", { hasText: text });
		await id("tab-staff").click();
		await run(row("Maya Chen").getByRole("button", { name: "Unlock" }), "Unlock one person");
		await run(row("Maya Chen").getByRole("button", { name: "Reset PIN" }), "Reset one PIN");
		await id("tab-requests").click();
		await run(row("Pending").first().getByRole("button", { name: "Cancel" }), "Cancel one request");
		await id("tab-sessions").click();
		await run(row("Winston").first().getByRole("button", { name: "End" }), "End one session");
		await id("tab-installations").click();
		await run(row("Console check").first().getByRole("button", { name: "Revoke" }), "Revoke one phone");
		const before = await count("staff");
		await run(id("reset-clear-staff"), "Clear added users");
		await expectCount("staff", before - 1);
		await run(id("reset-staff"), "Reset users");
		await run(id("reset-work"), "Reset work");
		await run(id("reset-access"), "Clear phones and access");
		for (const tab of ["installations", "bindings", "sessions", "requests", "codes"]) await expectCount(tab, 0);
		await run(id("reset-all"), "Reset the whole demo again");
		// A reset writes only what differs from the starting state, so one more costs next to nothing.
		// (Rewriting both hotels cost about 1,500 rows a time and used up D1's daily allowance.)
		const idle = await run(id("reset-all"), "Reset the whole demo a third time, with nothing to change");
		assert.ok(idle !== null && idle < 40, `a reset of an unchanged demo wrote ${idle} rows`);
		const idleWork = await run(id("reset-work"), "Reset work with nothing to change");
		assert.ok(idleWork !== null && idleWork < 40, `a work reset of an unchanged demo wrote ${idleWork} rows`);
	}

	await page.setViewportSize({ width: 390, height: 844 });
	assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no sideways scrolling on a phone");
	await shot("6-narrow", true);
	step("fits a phone-sized window");

	await id("lock").click();
	assert.equal(await id("console").isVisible(), false);
	assert.equal(await id("signins").textContent(), "");
	step("Lock hides the console and clears it");
	assert.deepEqual(errors, []);
	await browser.close();
	console.log(`\nAll good. Screenshots: ${OUT}`);
})().catch((error) => {
	console.error(error);
	process.exit(1);
});
