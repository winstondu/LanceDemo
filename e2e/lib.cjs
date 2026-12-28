/**
 * Helpers for browser checks (Playwright is preinstalled: require("playwright") works anywhere;
 * never run "playwright install"). OWNER: foundation. Streams add their own files under e2e/<stream>/.
 *
 *   const { launch, openPhone } = require("../lib.cjs");
 *   const browser = await launch();
 *   const jordan = await openPhone(browser);              // one tab = one separate phone
 *   const maya = await openPhone(browser, { framed: true });
 *
 * LANCE_URL selects the target (default http://127.0.0.1:8787). Use 127.0.0.1 rather than
 * "localhost" for local stacks: the dev server listens on IPv4 only.
 */
const { chromium } = require("playwright");
const path = require("node:path");
const fs = require("node:fs");

const BASE_URL = (process.env.LANCE_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const OUT_DIR = process.env.LANCE_E2E_OUT || path.join(__dirname, "out");

async function launch() {
	return chromium.launch();
}

/**
 * Open the app as a new phone. Every phone gets its own browser context, but even two pages in
 * one context are separate phones, because the app keeps everything in JavaScript memory.
 * framed: true gives a desktop-sized window (the app sits in the phone frame).
 */
async function openPhone(browser, { framed = false, path: startPath = "/", context } = {}) {
	const ctx = context ?? (await browser.newContext({ viewport: framed ? { width: 1280, height: 900 } : { width: 390, height: 844 } }));
	const page = await ctx.newPage();
	page.lanceErrors = [];
	page.on("pageerror", (error) => page.lanceErrors.push(String(error)));
	await page.goto(BASE_URL + startPath, { waitUntil: "domcontentloaded" });
	await page.waitForSelector('[data-testid="phone-surface"]');
	return page;
}

/** What the page has stored in the browser. Everything must be empty (user decision: memory only). */
async function browserStorage(page) {
	const inPage = await page.evaluate(async () => ({
		localStorage: localStorage.length,
		sessionStorage: sessionStorage.length,
		cookies: document.cookie,
		indexedDB: (await indexedDB.databases()).length,
		caches: (await caches.keys()).length,
	}));
	return { ...inPage, contextCookies: (await page.context().cookies()).length };
}

function assertNoBrowserStorage(storage) {
	const used = Object.entries(storage).filter(([, value]) => value !== 0 && value !== "");
	if (used.length > 0) throw new Error(`The app stored data in the browser: ${JSON.stringify(Object.fromEntries(used))}`);
}

async function shot(page, name) {
	fs.mkdirSync(OUT_DIR, { recursive: true });
	const file = path.join(OUT_DIR, `${name}.png`);
	await page.screenshot({ path: file });
	return file;
}

/** The app's in-memory state handle (apps/mobile/src/state/debug.ts). */
const phoneState = (page) => page.evaluate(() => window.__lance.phone());

module.exports = { BASE_URL, OUT_DIR, launch, openPhone, browserStorage, assertNoBrowserStorage, shot, phoneState };
