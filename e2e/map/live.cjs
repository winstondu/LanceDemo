/**
 * OWNER: app-map. The supervisor map against a REAL stack (seed loaded), with two phones:
 * Jordan's map, and a housekeeper whose work must show up on it without a reload.
 *
 *   LANCE_URL=http://127.0.0.1:8860 node e2e/map/live.cjs
 *
 * It depends only on the contract: sign-ins come from GET /api/demo/info, phones are bound and
 * signed on through the API (the sign-on screens belong to another workstream and have their own
 * checks), and everything on the map is done with real taps. It changes assignments and starts a
 * clean, so run it on a stack you can reset. IDs in check names are rows of VERIFICATIONS.md.
 */
const { launch, openPhone, shot, browserStorage, assertNoBrowserStorage } = require("../lib.cjs");
const { goToMap, roomPoint, tapRoom, roomData, text, click, visible, checker } = require("./lib.cjs");

const wait = (page, ms = 500) => page.waitForTimeout(ms);
const selectedRooms = (page) => page.$$eval('[data-testid^="map-room-"][data-selected="true"]', (els) => els.map((el) => el.dataset.testid.replace("map-room-", "")));
const roomsOnFloor = (page) => page.$$eval('[data-testid^="map-room-"][data-status]', (els) => els.map((el) => ({ number: el.dataset.testid.replace("map-room-", ""), ...el.dataset })));

/** Call the API from inside the page with this phone's own installation (and session, if any). */
function apiCall(page, method, path, { body, token } = {}) {
	return page.evaluate(
		async ([method, path, body, token]) => {
			const phone = window.__lance.phone();
			const headers = { Accept: "application/json" };
			if (phone.installation) headers["X-Lance-Installation"] = `${phone.installation.installationId}.${phone.installation.secret}`;
			const bearer = token ?? phone.session?.token;
			if (bearer) headers.Authorization = `Bearer ${bearer}`;
			if (method === "POST") headers["Content-Type"] = "application/json";
			const response = await fetch(`/api${path}`, { method, headers, body: method === "POST" ? JSON.stringify(body ?? {}) : undefined, credentials: "omit", cache: "no-store" });
			return { status: response.status, json: await response.json().catch(() => null) };
		},
		[method, path, body ?? null, token ?? null],
	);
}

/** Bind this phone to the hotel (as the admin would) and sign on as a staff member with the seeded PIN. */
async function signOn(page, info, hotel, person) {
	await page.waitForFunction(() => window.__lance?.phone().installation !== null, null, { timeout: 20_000 });
	const admin = await apiCall(page, "POST", "/auth/admin", { body: info.admin });
	if (admin.status !== 200) throw new Error(`admin sign-in failed: ${JSON.stringify(admin.json)}`);
	const bound = await apiCall(page, "POST", `/admin/properties/${hotel.property.id}/bind`, { token: admin.json.session.token });
	if (bound.status !== 200) throw new Error(`binding failed: ${JSON.stringify(bound.json)}`);
	await apiCall(page, "POST", "/auth/logout", { token: admin.json.session.token });
	const login = await apiCall(page, "POST", "/auth/pin", { body: { propertyId: hotel.property.id, staffId: person.id, pin: person.pin } });
	if (login.status !== 200) throw new Error(`${person.name} could not sign on: ${JSON.stringify(login.json)}`);
	await page.evaluate((response) => window.__lance.setStaffSession(response), login.json);
	return login.json;
}

(async () => {
	const { check, done } = checker();
	const browser = await launch();
	const jordanPage = await openPhone(browser);
	const info = (await apiCall(jordanPage, "GET", "/demo/info")).json;
	if (!info?.properties?.length) throw new Error("GET /api/demo/info returned no hotels: is the seed loaded?");
	const hotel = info.properties.find((p) => p.staff.some((s) => s.role === "supervisor" && s.pin)) ?? info.properties[0];
	const supervisor = hotel.staff.find((s) => s.role === "supervisor" && s.pin);
	const propertyId = hotel.property.id;

	await signOn(jordanPage, info, hotel, supervisor);
	await goToMap(jordanPage);
	const board = (await apiCall(jordanPage, "GET", `/properties/${propertyId}/board`)).json;
	await shot(jordanPage, "map-live-01-first-floor");

	console.log(`\n${hotel.property.name}: floors and rooms`);
	const expectedProgress = `${board.totals.assignedRoomsDone} of ${board.totals.assignedRooms} assigned rooms done · ${board.totals.unassignedRooms} unassigned`;
	check("the header states progress and unassigned rooms", (await text(jordanPage, "map-progress")) === expectedProgress, await text(jordanPage, "map-progress"));
	const floors = [...board.floors].sort((a, b) => a.number - b.number);
	for (const floor of floors) {
		await click(jordanPage, `map-floor-${floor.number}`);
		await wait(jordanPage, 800);
		const shown = await roomsOnFloor(jordanPage);
		const expected = board.rooms.filter((r) => r.floorId === floor.id);
		check(`D1 ${floor.name} shows its ${expected.length} rooms`, shown.length === expected.length && expected.every((r) => shown.some((s) => s.number === r.number)), `${shown.length} shown`);
		const wrong = expected.filter((r) => {
			const s = shown.find((x) => x.number === r.number);
			return !s || s.status !== r.statusCode || s.cleaning !== String(r.inCleaning) || s.ooo !== String(r.outOfOrder);
		});
		check(`D6 ${floor.name}: every room's status matches the data`, wrong.length === 0, wrong.map((r) => r.number).join(", "));
		let ok = true;
		for (const r of expected) {
			await tapRoom(jordanPage, r.number);
			await wait(jordanPage, 50);
			const selected = await selectedRooms(jordanPage);
			if (selected.length !== 1 || selected[0] !== r.number) ok = false;
		}
		check(`D2 ${floor.name}: a tap inside each room selects that room only`, ok);
		await shot(jordanPage, `map-live-02-floor-${floor.number}`);
	}

	console.log("\nAssign, Undo, Can't assign");
	const workers = board.workers.filter((w) => w.role === "housekeeper" && w.shiftState === "on");
	// someone with room to spare, and a room on any floor that nobody owns and that is not out of order
	const worker = [...workers].sort((a, b) => a.workload.rooms / a.limits.maxRooms - b.workload.rooms / b.limits.maxRooms)[0];
	const candidates = board.rooms.filter((r) => !r.outOfOrder && r.jobs.some((j) => j.kind === "clean" && j.state === "not_started" && j.assigneeId === null));
	const target = candidates.find((r) => worker.workload.floorIds.includes(r.floorId) && r.jobs.find((j) => j.kind === "clean").category !== "checkout") ?? candidates[0];
	if (!worker || !target) throw new Error("the seed has no free housekeeper or no unassigned room to try");
	await click(jordanPage, "map-tool-assign");
	check("F1 Assign opens Find a worker", await visible(jordanPage, "map-find-worker"));
	await shot(jordanPage, "map-live-03-find-a-worker");
	await click(jordanPage, `map-worker-option-${worker.id}`);
	await wait(jordanPage, 300);
	check("the worker panel shows the selected worker", (await text(jordanPage, "map-worker-name")) === worker.name);
	await click(jordanPage, `map-floor-${target.floorNumber}`);
	await wait(jordanPage, 800);
	const roomsBefore = await text(jordanPage, "map-bar-rooms-value");
	await tapRoom(jordanPage, target.number);
	await wait(jordanPage, 1500);
	const refusal = (await visible(jordanPage, "map-cant-assign")) ? await text(jordanPage, "map-cant-assign-message") : null;
	check(`F3 ${target.number} is assigned to ${worker.name}`, (await roomData(jordanPage, target.number)).assignee === worker.id, refusal ?? "");
	check("F3 a message with Undo appears", (await visible(jordanPage, "banner")) && (await text(jordanPage, "banner-title")).startsWith(`${target.number} assigned to`) && (await visible(jordanPage, "banner-action")));
	check("F3 the Rooms bar goes up", (await text(jordanPage, "map-bar-rooms-value")) !== roomsBefore, `${roomsBefore} → ${await text(jordanPage, "map-bar-rooms-value")}`);
	await shot(jordanPage, "map-live-04-assigned");
	await click(jordanPage, "banner-action");
	await wait(jordanPage, 1500);
	check("F6 Undo returns it to unassigned", (await roomData(jordanPage, target.number)).assignee === "unassigned" && (await text(jordanPage, "map-bar-rooms-value")) === roomsBefore);
	await tapRoom(jordanPage, target.number);
	await wait(jordanPage, 1500);
	check("(assigned again for the next steps)", (await roomData(jordanPage, target.number)).assignee === worker.id);

	const offShift = board.workers.find((w) => w.role === "housekeeper" && w.shiftState !== "on");
	if (offShift) {
		await click(jordanPage, "map-worker-panel");
		await click(jordanPage, `map-worker-option-${offShift.id}`);
		await wait(jordanPage, 300);
		const free = (await roomsOnFloor(jordanPage)).find((r) => r.assignee === "unassigned" && r.ooo === "false") ?? (await roomsOnFloor(jordanPage))[0];
		await tapRoom(jordanPage, free.number);
		await wait(jordanPage, 800);
		const said = (await visible(jordanPage, "map-cant-assign")) ? (await text(jordanPage, "map-cant-assign-message")).replace(/\s+/g, " ") : "";
		check("F11 an off-shift worker is refused, naming the shift", /^Can't assign: .*(shift)/.test(said), said);
		await shot(jordanPage, "map-live-05-cant-assign");
	}

	console.log("\nLive: the worker's own phone");
	const person = hotel.staff.find((s) => s.id === worker.id);
	if (!person?.pin) {
		check("(the chosen worker has a seeded PIN to sign on with)", false);
	} else {
		const workerPage = await openPhone(browser);
		await signOn(workerPage, info, hotel, person);
		const mine = (await apiCall(workerPage, "GET", "/me/jobs")).json;
		const job = mine.jobs.find((j) => j.room.number === target.number && j.job.kind === "clean");
		check("H1 the assigned room is on the worker's list", !!job);
		const busy = mine.jobs.find((j) => j.job.state === "in_progress");
		if (busy) await apiCall(workerPage, "POST", `/jobs/${busy.job.id}/stop`);
		if (job) {
			await click(jordanPage, "map-tool-select");
			const started = await apiCall(workerPage, "POST", `/jobs/${job.job.id}/start`);
			await wait(jordanPage, 1500);
			check("the clean starts on the worker's phone", started.status === 200, JSON.stringify(started.json));
			check("Jordan's map shows in cleaning without a reload", (await roomData(jordanPage, target.number)).cleaning === "true");
			await tapRoom(jordanPage, target.number);
			await wait(jordanPage, 300);
			check("E4 the panel shows the running timer", /In progress · \d+:\d\d/.test(await text(jordanPage, "map-room-panel")));
			await shot(jordanPage, "map-live-06-in-cleaning");
			// the connection drops; the clean completes meanwhile; the map catches up on reconnect
			await jordanPage.evaluate(() => window.__lance.dropLive());
			const completed = await apiCall(workerPage, "POST", `/jobs/${job.job.id}/complete`);
			await wait(jordanPage, 4000);
			const after = await roomData(jordanPage, target.number);
			check("after a dropped connection the map reloads: the room is clean", completed.status === 200 && after.cleaning === "false" && (after.status === "VC" || after.status === "OC"), JSON.stringify(after));
			await shot(jordanPage, "map-live-07-clean");
		}
		check("no page errors (worker)", workerPage.lanceErrors.length === 0, workerPage.lanceErrors.join("; "));
	}

	assertNoBrowserStorage(await browserStorage(jordanPage));
	check("nothing is stored in the browser", true);
	check("no page errors (supervisor)", jordanPage.lanceErrors.length === 0, jordanPage.lanceErrors.join("; "));
	await browser.close();
	done();
})().catch((error) => {
	console.error(error);
	process.exit(1);
});
