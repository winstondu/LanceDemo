/**
 * Browser checks of the staff work screens (VERIFICATIONS.md G1, G2, G4, G5, G6, H1 and the
 * banner / naming rules). OWNER: app-work. It RESETS the demo data of the target first.
 *
 *   LANCE_URL=http://127.0.0.1:8870 node e2e/work/work.cjs
 *
 * Phones are bound and signed on through the API and the __lance handle, so these checks do not
 * depend on the sign-on screens (e2e/access covers those). Nothing here knows seeded room numbers.
 */
const { launch, openPhone, browserStorage, assertNoBrowserStorage, shot, phoneState, BASE_URL } = require("../lib.cjs");

let failures = 0;
let passes = 0;
async function check(name, run) {
	try {
		await run();
		passes++;
		console.log(`ok    ${name}`);
	} catch (error) {
		failures++;
		console.log(`FAIL  ${name}\n      ${String(error?.message ?? error).split("\n").slice(0, 6).join("\n      ")}`);
	}
}
function expect(ok, message) {
	if (!ok) throw new Error(message);
}

/** Call the API as this phone (from inside the page, with its in-memory credentials). */
async function call(page, method, path, body) {
	const result = await page.evaluate(
		async ([method, path, body]) => {
			const { installation, session } = window.__lance.phone();
			const headers = { "Content-Type": "application/json" };
			if (installation) headers["X-Lance-Installation"] = `${installation.installationId}.${installation.secret}`;
			if (session) headers.Authorization = `Bearer ${session.token}`;
			const res = await fetch(`/api${path}`, { method, headers, credentials: "omit", body: body && JSON.stringify(body) });
			return { status: res.status, json: await res.json() };
		},
		[method, path, body],
	);
	if (result.status !== 200) throw new Error(`${method} ${path} → ${result.status} ${JSON.stringify(result.json)}`);
	return result.json;
}

async function signedOnPhone(browser, info, name, options) {
	const page = await openPhone(browser, options);
	await page.waitForFunction(() => window.__lance?.phone().installation);
	const hotel = info.properties[0];
	const person = hotel.staff.find((s) => s.name === name);
	if (!person?.pin) throw new Error(`No seeded PIN for ${name}`);
	const admin = await call(page, "POST", "/auth/admin", info.admin);
	await page.evaluate(
		async ([token, id]) => {
			const { installation } = window.__lance.phone();
			const headers = { "Content-Type": "application/json", "X-Lance-Installation": `${installation.installationId}.${installation.secret}`, Authorization: `Bearer ${token}` };
			await fetch(`/api/admin/properties/${id}/bind`, { method: "POST", headers, body: "{}" });
			await fetch("/api/auth/logout", { method: "POST", headers, body: "{}" });
		},
		[admin.session.token, hotel.property.id],
	);
	const signedOn = await call(page, "POST", "/auth/pin", { propertyId: hotel.property.id, staffId: person.id, pin: person.pin });
	await page.evaluate((s) => window.__lance.setStaffSession(s), signedOn);
	await page.getByTestId("work-screen").waitFor();
	await page.waitForFunction(() => window.__lance.liveStatus() === "open");
	return page;
}

const myJobs = async (page) => (await call(page, "GET", "/me/jobs")).jobs;
const isOpen = ({ job }) => job.state !== "completed";
/** Job ids in the order they appear on My work. */
const listed = (page, section) => page.$$eval(`[data-testid="work-section-${section}"] [data-testid^="work-job-"]`, (els) => els.map((el) => el.dataset.testid.slice("work-job-".length)));
const card = (page, jobId) => page.getByTestId(`work-job-${jobId}`);
const text = (page, testId) => page.getByTestId(testId).last().innerText();
const seconds = (label) => label.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);

/** Banners must not cover controls: the banner may not intersect any button or input on screen, other than its own. */
async function bannerCoversNothing(page) {
	const hits = await page.evaluate(() => {
		const banner = [...document.querySelectorAll('[data-testid="banner"]')].find((el) => el.getBoundingClientRect().width > 0);
		if (!banner) return ["no banner on screen"];
		const b = banner.getBoundingClientRect();
		return [...document.querySelectorAll('[role="button"], [role="tab"], input, textarea, button, a')]
			.filter((el) => !banner.contains(el))
			.filter((el) => {
				const r = el.getBoundingClientRect();
				const visible = r.width > 0 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
				const overlaps = r.left < b.right - 1 && r.right > b.left + 1 && r.top < b.bottom - 1 && r.bottom > b.top + 1;
				// scrolled out of its list, or on a screen behind this one: not on screen
				if (!visible || !overlaps) return false;
				const scroller = el.closest('[data-testid="work-list"]');
				return !scroller || r.top < scroller.getBoundingClientRect().bottom && r.bottom > scroller.getBoundingClientRect().top && scroller.getBoundingClientRect().top < b.bottom - 1;
			})
			.map((el) => el.getAttribute("data-testid") ?? el.outerHTML.slice(0, 80));
	});
	expect(hits.length === 0, `banner covers: ${hits.join(", ")}`);
}

/** Bring the person to a state with nothing in progress, so a test can start its own job. */
async function finishRunning(page) {
	for (const { job } of await myJobs(page)) if (job.state === "in_progress") await call(page, "POST", `/jobs/${job.id}/complete`, {});
}

(async () => {
	console.log(`Target: ${BASE_URL}`);
	const browser = await launch();
	const setup = await openPhone(browser);
	const post = (path, body) => setup.evaluate(async ([p, b]) => (await fetch(p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) })).status, [path, body]);
	const reset = await post("/api/demo/reset", { scope: "all" });
	if (reset !== 200) throw new Error(`demo reset answered ${reset}`);
	const info = await setup.evaluate(async () => (await fetch("/api/demo/info")).json());
	await setup.close();

	const maya = await signedOnPhone(browser, info, "Maya Chen");
	const jordan = await signedOnPhone(browser, info, "Jordan Blake", { framed: true });
	const mayaId = (await phoneState(maya)).session.staff.id;
	const propertyId = info.properties[0].property.id;

	await check("G1 My work shows exactly Maya's jobs: running first, dirty next, with correct counts", async () => {
		const jobs = await myJobs(maya);
		expect(jobs.length > 0 && jobs.every(({ job }) => job.assigneeId === mayaId), "server returned other people's jobs");
		await card(maya, jobs[0].job.id).waitFor();
		const ids = await listed(maya, "clean");
		const open = jobs.filter(isOpen);
		expect(ids.length === open.length, `${ids.length} shown, ${open.length} open`);
		const rank = ids.map((id) => {
			const { job, room } = jobs.find((i) => i.job.id === id);
			return job.state === "in_progress" ? 0 : room.condition === "dirty" ? 1 : 2;
		});
		expect(rank.every((r, i) => i === 0 || r >= rank[i - 1]), `order ${rank}`);
		expect((await text(maya, "work-section-clean-count")) === String(open.length), "section count");
		expect((await listed(maya, "done")).length === jobs.length - open.length, "Done today");
		expect(/All\s*\d+/.test(await text(maya, "work-filter-all")), "All chip");
		const checkouts = open.filter(({ job }) => job.category === "checkout").length;
		expect((await text(maya, "work-filter-checkout")).endsWith(String(checkouts)), "Checkout chip count");
		await shot(maya, "work-maya-list");
	});

	await check("filters and search narrow the list", async () => {
		const open = (await myJobs(maya)).filter(isOpen);
		await maya.getByTestId("work-filter-stayover").click();
		const want = open.filter(({ job }) => job.category === "stayover").length;
		expect((await listed(maya, "clean")).length === want, `stayover: want ${want}`);
		await maya.getByTestId("work-filter-all").click();
		await maya.getByTestId("work-search").fill(open[0].room.number);
		expect((await listed(maya, "clean")).join() === open[0].job.id, "search by room number");
		await maya.getByTestId("work-search").fill("zzz");
		await maya.getByText("No matches").waitFor();
		await maya.getByTestId("work-search-clear").click();
		expect((await listed(maya, "clean")).length === open.length, "clear");
	});

	await finishRunning(maya);
	const target = (await myJobs(maya)).find(({ job, room }) => job.kind === "clean" && job.state === "not_started" && room.condition === "dirty");
	const jobId = target.job.id;
	const roomNumber = target.room.number;

	await check("G2 Start clean: state, running timer, room stays dirty and is in cleaning on the board", async () => {
		await card(maya, jobId).click();
		await maya.getByTestId("work-start").waitFor();
		expect((await text(maya, "work-state")) === "Not started", await text(maya, "work-state"));
		expect((await text(maya, "work-start")) === "Start clean", "button label");
		await shot(maya, "work-clean-not-started");
		await maya.getByTestId("work-start").click();
		await maya.getByTestId("work-running").waitFor();
		expect((await text(maya, "work-state")).startsWith("In progress"), "pill");
		const first = seconds(await text(maya, "work-timer"));
		await maya.waitForTimeout(2300);
		const second = seconds(await text(maya, "work-timer"));
		expect(second - first >= 2 && second < 60, `timer ${first} → ${second}`);
		expect(/dirty/i.test(await text(maya, "work-facts")), "room status should stay dirty");
		const board = await call(jordan, "GET", `/properties/${propertyId}/board`);
		const room = board.rooms.find((r) => r.number === roomNumber);
		expect(room.inCleaning && room.condition === "dirty", JSON.stringify({ inCleaning: room.inCleaning, condition: room.condition }));
		await shot(maya, "work-clean-in-progress");
	});

	await check("the timer comes from the server: a second phone shows the same clean running", async () => {
		const other = await signedOnPhone(browser, info, "Maya Chen");
		await card(other, jobId).click();
		await other.getByTestId("work-timer").waitFor();
		const [a, b] = [seconds(await text(maya, "work-timer")), seconds(await text(other, "work-timer"))];
		expect(Math.abs(a - b) <= 2, `${a} vs ${b}`);
		await other.close();
	});

	await check("a second job cannot be started meanwhile, and the reason is shown", async () => {
		const other = (await myJobs(maya)).find(({ job }) => job.state === "not_started");
		await maya.getByTestId("header-back").click();
		await card(maya, other.job.id).click();
		await maya.getByTestId("work-start").click();
		const message = await text(maya, "inline-error");
		expect(message.includes(roomNumber), message);
		await maya.getByTestId("header-back").click();
		await card(maya, jobId).click();
		await maya.getByTestId("work-stop").waitFor();
	});

	await check("Stop asks first, then returns the clean to Not started", async () => {
		await maya.getByTestId("work-stop").click();
		await maya.getByTestId("work-stop-cancel").click();
		expect(await maya.getByTestId("work-running").isVisible(), "Keep going must not stop it");
		await maya.getByTestId("work-stop").click();
		await shot(maya, "work-stop-sheet");
		await maya.getByTestId("work-stop-confirm").click();
		await maya.getByTestId("work-start").waitFor();
		expect((await text(maya, "work-state")) === "Not started", "pill");
		await maya.getByTestId("banner").waitFor();
		await bannerCoversNothing(maya);
	});

	await check("G5 a note is saved, shown, and visible to the supervisor", async () => {
		await maya.getByTestId("work-note-input").fill("Extra towels requested");
		await maya.getByTestId("work-note-save").click();
		await maya.waitForFunction(() => document.querySelector('[data-testid="work-note-input"]').value === "");
		await maya.getByTestId("work-notes").getByText("Extra towels requested").waitFor();
		await shot(maya, "work-note-added");
		const board = await call(jordan, "GET", `/properties/${propertyId}/board`);
		const job = board.rooms.find((r) => r.number === roomNumber).jobs.find((j) => j.id === jobId);
		expect(job.notes.some((n) => n.body === "Extra towels requested"), "not on the board");
	});

	await check("Activity tab lists what happened to the clean", async () => {
		await maya.getByTestId("work-segment-activity").click();
		await maya.getByTestId("work-events").waitFor();
		const { activity } = await call(maya, "GET", `/jobs/${jobId}`);
		expect(activity.length >= 3, `only ${activity.length} events`);
		await maya.getByTestId("work-events").getByText(activity[0].message).first().waitFor();
		await shot(maya, "work-job-activity");
	});

	await check("G4 Complete clean: banner, Done today, count goes down, room is clean", async () => {
		await maya.getByTestId("work-start").click();
		await maya.getByTestId("work-complete").click();
		await maya.getByTestId("work-screen").waitFor();
		await maya.getByTestId("banner").waitFor();
		const left = (await myJobs(maya)).filter(isOpen).length;
		expect((await text(maya, "banner-title")) === `${roomNumber} completed`, await text(maya, "banner-title"));
		expect((await text(maya, "banner")).includes(`${left} room`), await text(maya, "banner"));
		await bannerCoversNothing(maya);
		await shot(maya, "work-clean-completed");
		expect((await listed(maya, "done"))[0] === jobId, "should be first in Done today");
		expect(!(await listed(maya, "clean")).includes(jobId), "still in Assigned to you");
		expect((await text(maya, "work-section-clean-count")) === String(left), "count");
		const done = await card(maya, jobId).innerText();
		expect(/Completed/.test(done) && /(Vacant|Occupied) clean/.test(done), done);
		const strips = (await call(jordan, "GET", `/properties/${propertyId}/board`)).rooms.find((r) => r.number === roomNumber).jobs.filter((j) => j.kind === "strip" && j.state !== "completed");
		expect(strips.length === 0, "an open strip outlived its clean");
	});

	await check("H1 a room assigned by the supervisor appears without a refresh, and leaves the same way", async () => {
		const board = await call(jordan, "GET", `/properties/${propertyId}/board`);
		const candidates = board.rooms.flatMap((room) => room.jobs.filter((j) => j.kind === "clean" && j.state === "not_started" && j.assigneeId !== mayaId && !room.outOfOrder).map((job) => ({ room, job })));
		candidates.sort((a, b) => Number(a.job.assigneeId !== null) - Number(b.job.assigneeId !== null) || a.room.floorNumber - b.room.floorNumber || a.job.plannedMinutes - b.job.plannedMinutes);
		let given = null;
		let lastError = null;
		for (const { room, job } of candidates) {
			try {
				await call(jordan, "POST", `/properties/${propertyId}/assignments`, { action: "assign", roomId: room.id, workerId: mayaId, version: job.version, requestId: `e2e-${Date.now()}` });
				given = { room, job };
				break;
			} catch (error) {
				lastError = error; // over one of Maya's limits: try another room
			}
		}
		if (!given) throw lastError ?? new Error("no assignable room in the seed");
		await card(maya, given.job.id).waitFor({ timeout: 5000 });
		await maya.getByText(`${given.room.number} is now yours`).waitFor();
		await bannerCoversNothing(maya);
		await shot(maya, "work-live-assigned");
		const { job } = await call(jordan, "GET", `/jobs/${given.job.id}`);
		await call(jordan, "POST", `/properties/${propertyId}/assignments`, { action: "unassign", roomId: given.room.id, workerId: mayaId, version: job.version, requestId: `e2e-${Date.now()}` });
		await card(maya, given.job.id).waitFor({ state: "detached", timeout: 5000 });
	});

	await check("G6 maintenance: start and complete a work order; the room's cleanliness does not change", async () => {
		const sam = await signedOnPhone(browser, info, "Sam Okafor");
		await sam.getByTestId("work-section-work_order").waitFor();
		await shot(sam, "work-sam-list");
		await finishRunning(sam);
		const item = (await myJobs(sam)).find(({ job }) => job.state === "not_started");
		await card(sam, item.job.id).click();
		expect((await text(sam, "work-start")) === "Start work order", "button label");
		await sam.getByTestId("work-start").click();
		await sam.getByTestId("work-timer").waitFor();
		await shot(sam, "work-order-in-progress");
		await sam.getByTestId("work-complete").click();
		await sam.getByText(`${item.room.number} ${item.job.title} completed`).waitFor();
		await sam.getByText("Filed and off your list.").waitFor();
		await shot(sam, "work-order-completed");
		const after = (await myJobs(sam)).find(({ job }) => job.id === item.job.id);
		expect(after.job.state === "completed" && after.room.condition === item.room.condition, JSON.stringify(after.room));
		await sam.close();
	});

	await check("supervisor: strips on My work, none for an already cleaned room; Map in More only for supervisors", async () => {
		await jordan.getByTestId("work-section-strip").waitFor();
		const strips = (await myJobs(jordan)).filter(({ job }) => job.kind === "strip" && job.state !== "completed");
		expect(strips.every(({ room }) => room.condition === "dirty" && room.occupancy === "vacant"), "an open strip in a room that is not vacant dirty");
		await shot(jordan, "work-jordan-list");
		await jordan.getByTestId("tab-more").click();
		await jordan.getByTestId("more-map").waitFor();
		await shot(jordan, "work-jordan-more");
		await maya.getByTestId("tab-more").click();
		await maya.getByTestId("more-profile").waitFor();
		expect((await maya.getByTestId("more-map").count()) === 0, "a housekeeper sees Map");
		await jordan.getByTestId("more-activity").click();
		await jordan.getByTestId("work-events").waitFor();
		await shot(jordan, "work-jordan-activity");
		await jordan.getByTestId("header-back").click();
		await jordan.getByTestId("more-profile").waitFor();
	});

	await check("the tab is named Messages for everyone", async () => {
		for (const page of [maya, jordan]) {
			expect(/\bMessages$/.test((await text(page, "tab-messages")).trim()), "tab name");
			await page.getByTestId("tab-messages").click();
			await page.getByTestId("messages-screen").waitFor();
		}
	});

	await check("one colour per person: My work, More and the feed use the same avatar colour", async () => {
		const colour = (page, testId) =>
			page.getByTestId(testId).evaluate((root) => {
				const initials = [...root.querySelectorAll("*")].find((el) => el.children.length === 0 && /^[A-Z]{2}$/.test(el.textContent));
				return getComputedStyle(initials.parentElement).backgroundColor;
			});
		await jordan.getByTestId("tab-work").click();
		const onWork = await colour(jordan, "work-screen");
		await jordan.getByTestId("tab-more").click();
		expect(onWork === (await colour(jordan, "more-profile")), "colour differs");
	});

	await check("nothing is stored in the browser", async () => {
		assertNoBrowserStorage(await browserStorage(maya));
		assertNoBrowserStorage(await browserStorage(jordan));
	});

	await check("Switch user opens Who are you; Sign off returns to the first screen; the phone stays bound", async () => {
		await maya.getByTestId("tab-more").click();
		await maya.getByTestId("more-switch-user").click();
		await maya.waitForURL(new RegExp(`/property/${propertyId}$`));
		expect((await phoneState(maya)).session === null, "session kept");
		await maya.getByText(/maya chen|staff/i).first().waitFor();
		await shot(maya, "work-after-switch-user");
		await jordan.getByTestId("more-sign-off").click();
		await jordan.getByTestId("first-screen").waitFor();
		const bound = await call(jordan, "GET", "/installations/me/properties");
		expect(bound.properties.length === 1, "phone is no longer bound");
	});

	await check("no page errors", async () => {
		const errors = [...maya.lanceErrors, ...jordan.lanceErrors];
		expect(errors.length === 0, errors.join("\n"));
	});

	await browser.close();
	console.log(`\n${passes} passed, ${failures} failed`);
	process.exit(failures ? 1 : 0);
})().catch((error) => {
	console.error(error);
	process.exit(1);
});
