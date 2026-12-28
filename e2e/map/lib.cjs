/**
 * OWNER: app-map. Helpers for the map's browser checks.
 */
const { BASE_URL } = require("../lib.cjs");

/** Client-side navigation to the map (a page load would make a new, signed-out phone). */
async function goToMap(page) {
	await page.waitForFunction(() => window.__lance.phone().session !== null);
	await page.waitForTimeout(300);
	await page.evaluate(() => {
		window.history.pushState({}, "", "/map");
		window.dispatchEvent(new PopStateEvent("popstate"));
	});
	await page.waitForSelector('[data-testid="map-viewport"]', { timeout: 20_000 });
	await page.waitForSelector('[data-testid^="map-room-"]', { timeout: 20_000 });
	await page.waitForTimeout(250);
}

const room = (page, number) => page.locator(`[data-testid="map-room-${number}"]`);

/** Where a room's label is on screen (always inside the room's shape). */
async function roomPoint(page, number) {
	const box = await room(page, number).boundingBox();
	if (!box) throw new Error(`Room ${number} is not on this floor`);
	return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
}

/** A real pointer tap on a room: goes through the gesture layer and the shared hit test. */
async function tapRoom(page, number) {
	const { x, y } = await roomPoint(page, number);
	await page.mouse.click(x, y);
}

const roomData = (page, number) => room(page, number).evaluate((el) => ({ ...el.dataset, label: el.getAttribute("aria-label") }));
const text = (page, testId) => page.locator(`[data-testid="${testId}"]`).first().innerText();
const click = (page, testId) => page.locator(`[data-testid="${testId}"]`).first().click();
const visible = (page, testId) => page.locator(`[data-testid="${testId}"]`).first().isVisible();

/** Collects pass / fail lines and sets the exit code. */
function checker() {
	const failures = [];
	return {
		check(name, ok, detail = "") {
			console.log(`${ok ? "  ok  " : "  FAIL"}  ${name}${detail && !ok ? `  → ${detail}` : ""}`);
			if (!ok) failures.push(name);
		},
		done() {
			console.log(failures.length === 0 ? "\nAll map checks passed." : `\n${failures.length} check(s) failed:\n- ${failures.join("\n- ")}`);
			process.exitCode = failures.length === 0 ? 0 : 1;
		},
	};
}

module.exports = { goToMap, room, roomPoint, tapRoom, roomData, text, click, visible, checker };
