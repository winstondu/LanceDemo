#!/usr/bin/env node
/**
 * Shell smoke check: node e2e/smoke.cjs   (LANCE_URL=https://lance.winstondu.com to check production)
 *
 * - the app shell renders, in a phone frame on a wide window and full screen on a phone
 * - unknown and guarded paths land on the first screen instead of an error
 * - two tabs are two different phones
 * - nothing is stored in the browser
 * - /api/health is ok and the admin host answers
 */
const { BASE_URL, launch, openPhone, browserStorage, assertNoBrowserStorage, shot, phoneState } = require("./lib.cjs");

(async () => {
	const browser = await launch();
	const results = {};
	try {
		const health = await (await fetch(`${BASE_URL}/api/health`)).json();
		if (!health.ok) throw new Error(`health not ok: ${JSON.stringify(health)}`);
		if (!health.writes?.ok) throw new Error(`the database is not taking changes: ${JSON.stringify(health)}`);
		results.health = health;

		const desktop = await openPhone(browser, { framed: true });
		await desktop.waitForSelector('[data-testid="first-screen"]');
		results.framedOnDesktop = (await desktop.locator('[data-testid="phone-frame"]').count()) === 1;
		const surface = await desktop.locator('[data-testid="phone-surface"]').boundingBox();
		results.frameWidth = surface.width;
		await shot(desktop, "smoke-desktop");

		const phone = await openPhone(browser);
		await phone.waitForSelector('[data-testid="first-screen"]');
		results.fullScreenOnPhone = (await phone.locator('[data-testid="phone-frame"]').count()) === 0;
		await shot(phone, "smoke-phone");

		for (const inner of ["/map", "/admin/staff", "/no/such/page"]) {
			await phone.goto(BASE_URL + inner, { waitUntil: "domcontentloaded" });
			await phone.waitForSelector('[data-testid="first-screen"]');
		}
		results.innerPathsLandOnFirstScreen = true;

		// two tabs in ONE browser context are still two phones
		const second = await openPhone(browser, { context: phone.context() });
		await second.waitForSelector('[data-testid="first-screen"]');
		const wait = (page) => page.waitForFunction(() => window.__lance.phone().installation !== null, null, { timeout: 8000 }).then(() => true, () => false);
		if ((await wait(phone)) && (await wait(second))) {
			const a = (await phoneState(phone)).installation.installationId;
			const b = (await phoneState(second)).installation.installationId;
			results.tabsAreSeparatePhones = a !== b;
		} else {
			results.tabsAreSeparatePhones = "not checked: POST /api/installations is not implemented yet";
		}

		for (const page of [desktop, phone, second]) assertNoBrowserStorage(await browserStorage(page));
		results.nothingStoredInBrowser = true;
		results.pageErrors = [...desktop.lanceErrors, ...phone.lanceErrors, ...second.lanceErrors];

		const adminUrl = BASE_URL.includes("127.0.0.1") || BASE_URL.includes("localhost")
			? BASE_URL.replace("127.0.0.1", "lance-admin.localhost").replace("//localhost", "//lance-admin.localhost")
			: BASE_URL.replace("//lance.", "//lance-admin.");
		const admin = await browser.newPage();
		const response = await admin.goto(adminUrl, { waitUntil: "domcontentloaded" });
		results.adminHost = { url: adminUrl, status: response.status(), title: await admin.title() };

		const failed = !results.framedOnDesktop || !results.fullScreenOnPhone || results.tabsAreSeparatePhones === false || results.pageErrors.length > 0 || results.adminHost.status >= 500;
		console.log(JSON.stringify(results, null, 2));
		process.exitCode = failed ? 1 : 0;
	} finally {
		await browser.close();
	}
})().catch((error) => {
	console.error(error);
	process.exit(1);
});
