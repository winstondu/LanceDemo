/* The demo admin console page. Plain JavaScript, no build step. Everything, including the
   password, lives in this script's variables: nothing is written to browser storage. */
"use strict";

let password = "";
let status = null;
let signIns = null;
let pinCheck = null;
let busy = false;
let view = { name: "staff", data: null, json: "" };
/** Bumped on every request for a table, so a slow answer cannot replace a newer one. */
let viewRequest = 0;

const POLL_MS = 10_000;

/** tab → the D1 table whose row count it shows */
const TABS = [
	["staff", "Staff", "staff"],
	["installations", "Phones", "installations"],
	["bindings", "Bindings", "installation_properties"],
	["sessions", "Sessions", "sessions"],
	["requests", "Access requests", "access_requests"],
	["codes", "Staff codes", "staff_codes"],
	["floors", "Floors and plans", "floors"],
	["rooms", "Rooms", "rooms"],
	["shifts", "Shifts", "shifts"],
	["jobs", "Jobs", "jobs"],
	["notes", "Notes", "notes"],
	["events", "Events", "events"],
	["properties", "Hotels", "properties"],
	["admins", "Admins", "admins"],
];

const RESETS = [
	{
		id: "all",
		path: "/api/reset/all",
		title: "Reset the whole demo",
		about: "Wipes everything and loads the starting hotels again.",
		confirm: "Everything done in the demo is lost, in every hotel. Every phone goes back to the first screen.",
		danger: true,
	},
	{
		id: "work",
		path: "/api/reset/work",
		title: "Reset work",
		about: "Rooms, jobs, assignments, notes and events. People stay signed on.",
		confirm: "Rooms, jobs, assignments, notes and events go back to the start in every hotel. People stay signed on.",
	},
	{
		id: "staff",
		path: "/api/reset/staff",
		title: "Reset users",
		about: "Starting staff, PINs and lock states (Grace locked, Tomas without a PIN); added people removed and everyone signed off.",
		confirm: "Staff go back to the starting list, PINs and lock states: Grace is locked again and Tomas has no PIN. People added during the demo are removed. All staff are signed off; phones stay bound.",
	},
	{
		id: "clear-staff",
		path: "/api/staff/clear-added",
		title: "Clear added users",
		about: "Removes only people added during the demo. Their jobs become unassigned.",
		confirm: "People added during the demo are removed with their sessions and codes, and their jobs become unassigned. The starting staff keep their PINs.",
	},
	{
		id: "access",
		path: "/api/reset/access",
		title: "Clear phones and access",
		about: "Phones, bindings, sessions, requests and codes. Every phone starts over.",
		confirm: "All phones, bindings, sessions, access requests and codes are removed. Every phone goes back to the first screen. Staff and work are kept.",
	},
];

// ───────────── helpers ─────────────

const $ = (id) => document.getElementById(id);

/** h("td", { class: "id" }, "text", node): text is always set as text, never as HTML. */
function h(tag, props, ...children) {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(props ?? {})) {
		if (value === undefined || value === null || value === false) continue;
		if (key === "onclick") node.addEventListener("click", value);
		else if (key === "colors") {
			node.style.background = value.bg;
			node.style.color = value.fg;
			if (value.border) node.style.borderColor = value.border;
		} else node.setAttribute(key, value === true ? "" : value);
	}
	node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
	return node;
}
function svg(tag, props, ...children) {
	const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
	for (const [key, value] of Object.entries(props)) if (value !== undefined && value !== null) node.setAttribute(key, value);
	node.append(...children);
	return node;
}

class WrongPassword extends Error {}

async function request(method, path, body) {
	let response;
	try {
		response = await fetch(path, {
			method,
			credentials: "omit",
			cache: "no-store",
			headers: { "X-Admin-Password": password, ...(body ? { "Content-Type": "application/json" } : {}) },
			body: body ? JSON.stringify(body) : undefined,
		});
	} catch {
		throw new Error("The server did not answer. Check the connection and try again.");
	}
	const data = await response.json().catch(() => null);
	if (response.ok) return data;
	const message = data?.error?.message ?? `The server answered with HTTP ${response.status}.`;
	throw data?.error?.code === "ADMIN_CONSOLE_PASSWORD" ? new WrongPassword(message) : new Error(message);
}

const timeFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });
const formatTime = (ms) => timeFormat.format(new Date(ms));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const person = (cell) => h("span", { class: "person" }, h("span", { class: "avatar", colors: cell.color, "aria-hidden": "true" }, cell.initials), cell.person);
const badge = (cell) => h("span", { class: "badge", colors: cell.color, title: cell.label }, cell.code);

// ───────────── status ─────────────

function renderStatus() {
	const fact = (label, value, bad) => h("div", {}, h("dt", {}, label), h("dd", { class: bad ? "bad-text" : undefined }, value));
	const part = (label, check) => fact(label, check.ok ? `Working, ${check.ms} ms` : `Failed: ${check.error}`, !check.ok);
	const deployed = status.version.deployedAt ? formatTime(Date.parse(status.version.deployedAt)) : "Not deployed (local)";
	const livePhones = status.hotels.reduce((sum, hotel) => sum + (hotel.livePhones ?? 0), 0);
	const facts = h(
		"dl",
		{ class: "facts" },
		h("div", {}, h("dt", {}, "Backend"), h("dd", { class: status.ok ? "good" : "bad-text", "data-testid": "backend-state" }, status.ok ? "Working" : status.writes.ok ? "Something is wrong" : "Not usable: changes cannot be saved")),
		part("D1 database, reading", status.d1),
		h("div", {}, h("dt", {}, "D1 database, saving changes"), h("dd", { class: status.writes.ok ? undefined : "bad-text", "data-testid": "writes-state" }, status.writes.ok ? `Working, ${status.writes.ms} ms` : `Refused. ${status.writes.error}`)),
		part("Durable Objects", status.durableObject),
		fact("Phones connected", String(livePhones)),
		fact("Open access requests", status.requests ? `${status.requests.open} (${status.requests.connected} connected)` : "Unknown", !status.requests),
		fact("Version", status.version.id ? `${status.version.name} (${status.version.id.slice(0, 8)})` : status.version.name),
		fact("Deployed", deployed),
		fact("Checked", formatTime(status.time)),
	);
	const hotels =
		status.hotels.length === 0
			? h("p", { class: "empty" }, "There are no hotels in the database. Reset the whole demo to load them.")
			: h(
					"div",
					{ class: "scroll" },
					h(
						"table",
						{ "data-testid": "hotels" },
						h(
							"thead",
							{},
							h("tr", {}, h("th", {}, "Hotel"), h("th", {}, "Demo clock (frozen)"), h("th", { class: "number" }, "Revision"), h("th", { class: "number" }, "Phones connected")),
						),
						h(
							"tbody",
							{},
							status.hotels.map((hotel) =>
								h(
									"tr",
									{},
									h("td", {}, hotel.name),
									h("td", {}, hotel.demoClock),
									h("td", { class: "number" }, String(hotel.revision)),
									h("td", { class: "number" }, hotel.livePhones === null ? "Unknown" : String(hotel.livePhones)),
								),
							),
						),
					),
				);
	$("status").replaceChildren(facts, hotels);
	$("app-link").href = status.appUrl;

	const select = $("hotel");
	const chosen = select.value;
	select.replaceChildren(h("option", { value: "" }, "All hotels"), ...status.hotels.map((hotel) => h("option", { value: hotel.id }, hotel.name)));
	select.value = status.hotels.some((hotel) => hotel.id === chosen) ? chosen : "";
	renderTabs();
}

// ───────────── sign-ins ─────────────

const STATES = { locked: "Locked", missing: "Removed", no_pin: "No PIN yet", active: "Works" };

function renderSignIns() {
	const { admin, hotels } = signIns;
	const adminState = pinCheck === null ? "" : pinCheck.failed ? "Could not be checked" : pinCheck.adminMatches ? "Works" : "Does not match the database. Reset the whole demo to fix it.";
	const appUrl = status.appUrl;
	const credentials = h(
		"dl",
		{ class: "credentials" },
		h("dt", {}, "App"),
		h("dd", {}, h("a", { href: appUrl, target: "_blank", rel: "noopener noreferrer" }, appUrl.replace(/^https?:\/\/|\/$/g, ""))),
		h("dt", {}, "Admin username"),
		h("dd", {}, h("code", { "data-testid": "admin-username" }, admin.username)),
		h("dt", {}, "Admin password"),
		h("dd", {}, h("code", { "data-testid": "admin-password" }, admin.password)),
		h("dt", {}, "State"),
		h("dd", { class: pinCheck && !pinCheck.adminMatches ? "bad-text" : "good", "data-testid": "admin-state" }, adminState || "Checking"),
	);

	const stateOf = (s) => {
		if (s.state === "active" && s.seeded) {
			if (pinCheck === null) return ["Checking", ""];
			if (pinCheck.failed) return ["Not checked", ""];
			if (pinCheck.pinMatches[s.staffId] === false) return ["PIN changed", "bad-text"];
		}
		if (s.state === "no_pin" && s.seeded && s.pin !== null) return ["PIN removed", "bad-text"];
		if (s.state === "active" && !s.seeded) return ["Own PIN", ""];
		return [STATES[s.state], s.state === "locked" || s.state === "missing" ? "bad-text" : s.state === "active" ? "good" : ""];
	};
	const tables = hotels.flatMap((hotel) => [
		h("h3", {}, hotel.name),
		h(
			"div",
			{ class: "scroll" },
			h(
				"table",
				{},
				h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "Role"), h("th", {}, "PIN"), h("th", {}, "State"))),
				h(
					"tbody",
					{},
					hotel.staff.map((s) => {
						const [text, tone] = stateOf(s);
						return h(
							"tr",
							{},
							h("td", {}, s.color ? person({ person: s.name, initials: s.initials, color: s.color }) : s.name),
							h("td", {}, s.role),
							h("td", {}, s.pin ? h("code", {}, s.pin) : s.seeded ? "None" : "Chosen by the person"),
							h("td", { class: tone }, text),
						);
					}),
				),
			),
		),
	]);
	$("signins").replaceChildren(credentials, ...tables);
}

// ───────────── resets and other actions ─────────────

function renderResets() {
	$("resets").replaceChildren(
		...RESETS.map((reset) =>
			h(
				"li",
				{},
				h("div", {}, h("strong", {}, reset.title), h("span", { class: "quiet" }, reset.about)),
				h("button", { type: "button", class: reset.danger ? "danger" : undefined, "data-testid": `reset-${reset.id}`, "aria-label": reset.title, onclick: () => act(reset) }, reset.id === "clear-staff" || reset.id === "access" ? "Clear" : "Reset"),
			),
		),
	);
}

function ask({ title, confirm, danger }) {
	$("confirm-title").textContent = `${title}?`;
	$("confirm-text").textContent = confirm;
	const yes = $("confirm-yes");
	yes.textContent = title;
	yes.classList.toggle("danger", Boolean(danger));
	const dialog = $("confirm");
	dialog.returnValue = "";
	dialog.showModal();
	return new Promise((resolve) => dialog.addEventListener("close", () => resolve(dialog.returnValue === "yes"), { once: true }));
}

function showResult(message, detail, bad) {
	const box = $("result");
	box.classList.toggle("bad", Boolean(bad));
	box.replaceChildren(
		h("div", {}, h("strong", {}, message), detail ? h("span", { class: "quiet" }, detail) : null),
		h("button", { type: "button", onclick: () => ((box.hidden = true), box.replaceChildren()) }, "Close"),
	);
	box.hidden = false;
}

function setBusy(value) {
	busy = value;
	for (const button of document.querySelectorAll("#resets button, td.actions button")) button.disabled = value;
}

/** Confirm, run, show what happened, and reload everything on the page. */
async function act(action) {
	if (busy || !(await ask(action))) return;
	setBusy(true);
	showResult(`${action.title}: working on it`);
	try {
		const result = await request("POST", action.path, action.body);
		const rows = Object.entries(result.counts)
			.filter(([, n]) => n > 0)
			.map(([name, n]) => `${name.replaceAll("_", " ")} ${n}`)
			.join(", ");
		// a reset reports the state it left and what it had to write to get there (only what differed)
		const written = typeof result.rowsWritten === "number" ? `Database rows written: ${result.rowsWritten}. ` : "";
		showResult(result.message, `${rows ? `${written ? "Now in place" : "Rows changed"}: ${rows}. ` : ""}${written}Took ${(result.durationMs / 1000).toFixed(1)} s, finished at ${formatTime(Date.now())}.`);
	} catch (error) {
		if (error instanceof WrongPassword) return lock(error.message);
		showResult(`${action.title} did not work`, error.message, true);
	} finally {
		setBusy(false);
	}
	await refreshAll();
}

// ───────────── data ─────────────

function renderTabs() {
	const focused = document.activeElement?.dataset?.tab;
	$("tabs").replaceChildren(
		...TABS.map(([name, label, table]) =>
			h(
				"button",
				{
					type: "button",
					role: "tab",
					"aria-selected": String(name === view.name),
					"data-tab": name,
					"data-testid": `tab-${name}`,
					onclick: () => openView(name),
				},
				label,
				h("span", {}, status?.counts ? String(status.counts[table]) : ""),
			),
		),
	);
	if (focused) document.querySelector(`[data-tab="${focused}"]`)?.focus();
}

async function openView(name) {
	view = { name, data: null, json: "" };
	$("search").value = "";
	$("search-label").hidden = name === "floors";
	$("view").replaceChildren(h("p", { class: "empty" }, "Loading"));
	$("shown").textContent = "";
	renderTabs();
	await loadView();
}

async function loadView() {
	const ticket = ++viewRequest;
	const { name } = view;
	try {
		const data = await request("GET", name === "floors" ? "/api/floors" : `/api/tables/${name}`);
		if (ticket !== viewRequest) return;
		const json = JSON.stringify(data);
		if (json === view.json) return; // nothing changed: keep scroll position, focus and open details
		view = { name, data, json };
		renderView();
	} catch (error) {
		if (ticket !== viewRequest) return;
		if (error instanceof WrongPassword) return lock(error.message);
		view.json = "";
		$("view").replaceChildren(h("p", { class: "empty bad-text" }, `This table could not be loaded. ${error.message}`));
	}
}

function cellText(cell) {
	if (cell === null || cell === undefined) return "";
	if (typeof cell === "boolean") return cell ? "Yes" : "No";
	if (typeof cell !== "object") return String(cell);
	if ("person" in cell) return cell.person;
	if ("code" in cell) return `${cell.code} ${cell.label}`;
	return JSON.stringify(cell.json);
}
function cellNode(cell, column) {
	if (cell === null || cell === undefined) return "";
	if (column.kind === "time") return formatTime(cell);
	if (typeof cell !== "object") return cellText(cell);
	if ("person" in cell) return person(cell);
	if ("code" in cell) return badge(cell);
	return h("details", {}, h("summary", {}, "Show"), h("pre", {}, JSON.stringify(cell.json, null, 2)));
}

function renderView() {
	if (!view.data) return;
	const hotel = $("hotel").value;
	const inHotel = (row) => hotel === "" || (row.hotels?.includes(hotel) ?? false);
	if (view.name === "floors") return renderFloors(view.data.floors.filter(inHotel));

	const { columns, rows, total } = view.data;
	const words = $("search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
	const matches = rows.filter((row) => {
		if (!inHotel(row)) return false;
		if (words.length === 0) return true;
		const text = columns.map((c) => (c.kind === "time" && row.cells[c.key] ? formatTime(row.cells[c.key]) : cellText(row.cells[c.key]))).join(" ").toLowerCase();
		return words.every((word) => text.includes(word));
	});

	const notes = [matches.length === total ? plural(total, "row") : `${matches.length} of ${plural(total, "row")}`];
	if (rows.length < total) notes.push(`only the newest ${rows.length} are loaded`);
	const unbound = hotel === "" ? 0 : rows.filter((row) => row.hotels === null).length;
	if (unbound > 0) notes.push(`${unbound} not tied to any hotel, listed under "All hotels"`);
	$("shown").textContent = notes.join("; ");

	if (matches.length === 0) {
		$("view").replaceChildren(h("p", { class: "empty" }, rows.length === 0 ? "This table is empty." : "No rows match."));
		return;
	}
	// Buttons come second, so they are in reach without scrolling a wide table sideways.
	const hasActions = matches.some((row) => row.actions?.length);
	const [first, ...others] = columns;
	const th = (c) => h("th", { class: c.kind }, c.label);
	const td = (row, c) => h("td", { class: c.kind }, cellNode(row.cells[c.key], c));
	const table = h(
		"table",
		{},
		h("thead", {}, h("tr", {}, th(first), hasActions ? h("th", { class: "actions" }, "Actions") : null, others.map(th))),
		h(
			"tbody",
			{},
			matches.map((row) =>
				h(
					"tr",
					{},
					td(row, first),
					hasActions
						? h(
								"td",
								{ class: "actions" },
								(row.actions ?? []).map((action) =>
									h(
										"button",
										{
											type: "button",
											class: action.danger ? "danger" : undefined,
											disabled: busy,
											"aria-label": `${action.label} ${cellText(row.cells[first.key])}`,
											onclick: () => act(action),
										},
										action.label,
									),
								),
							)
						: null,
					others.map((c) => td(row, c)),
				),
			),
		),
	);
	const old = $("view").querySelector(".tall");
	const box = h("div", { class: "scroll tall", tabindex: "0", role: "region", "aria-label": "Rows" }, table);
	const scroll = old ? [old.scrollLeft, old.scrollTop] : [0, 0];
	$("view").replaceChildren(box);
	box.scrollTo(...scroll);
}

const SPACE_FILL = { corridor: "#faf9f6", stairs: "#ececea", elevator: "#ececea", lobby: "#f6f3ec" };

function renderFloors(list) {
	$("shown").textContent = plural(list.length, "floor");
	if (list.length === 0) {
		$("view").replaceChildren(h("p", { class: "empty" }, "There are no floors."));
		return;
	}
	const seen = new Map();
	for (const floor of list) for (const s of floor.plan?.spaces ?? []) if (s.status) seen.set(s.status.code, s.status);
	const legend = h("div", { class: "legend" }, [...seen.values()].map((s) => h("span", {}, badge(s), ` ${s.label}`)));
	$("view").replaceChildren(
		legend,
		h(
			"div",
			{ class: "floors" },
			list.map((floor) => {
				const orphans = floor.plan?.spaces.filter((s) => s.orphan) ?? [];
				return h(
					"article",
					{ "data-testid": `floor-${floor.id}` },
					h("h3", {}, `${floor.hotel}, ${floor.name} `, h("span", {}, `${plural(floor.roomCount, "room")}${floor.plan ? `, ${plural(floor.plan.spaces.length, "shape")}` : ""}`)),
					orphans.length > 0 ? h("p", { class: "bad-text" }, `Shapes without a room: ${orphans.map((s) => s.label).join(", ")}`) : null,
					floor.plan ? drawPlan(floor) : h("p", { class: "empty" }, "This floor has no plan."),
				);
			}),
		),
	);
}

/** The largest text that fits a shape's bounding box, within reason for the plan. */
function labelSize(space, plan) {
	const xs = space.polygon.map((p) => p[0]);
	const ys = space.polygon.map((p) => p[1]);
	const width = Math.max(...xs) - Math.min(...xs);
	const height = Math.max(...ys) - Math.min(...ys);
	const longest = Math.max(space.label.length, 3);
	return Math.min(width / (longest * 0.72), height / 2.8, plan.width / 38);
}

function drawPlan(floor) {
	const { plan } = floor;
	const line = plan.width / 700;
	const drawing = svg("svg", { viewBox: `0 0 ${plan.width} ${plan.height}`, role: "img", "aria-label": `Plan of ${floor.name}` });
	for (const s of plan.spaces) {
		const shape = svg("polygon", {
			points: s.polygon.map((p) => p.join(",")).join(" "),
			fill: s.status?.color.bg ?? (s.orphan ? "#ffffff" : (SPACE_FILL[s.kind] ?? "#f3f3f1")),
			stroke: s.orphan ? "#b23a31" : (s.status?.color.border ?? "#d9d9d4"),
			"stroke-width": line * 1.5,
		});
		shape.append(svg("title", {}, s.status ? `${s.label}: ${s.status.label}` : s.label));
		drawing.append(shape);
	}
	for (const d of plan.decor) {
		const stroke = d.kind === "outline" || d.kind === "wall" ? "#55554f" : "#a9a9a2";
		drawing.append(
			svg("path", d.fill ? { d: d.d, fill: stroke, "pointer-events": "none" } : { d: d.d, fill: "none", stroke, "stroke-width": d.strokeWidth ?? line * 1.2, "pointer-events": "none" }),
		);
	}
	for (const s of plan.spaces) {
		const size = labelSize(s, plan);
		if (!s.status && size < plan.width / 90) continue;
		const at = (text, dy, scale, fill) => svg("text", { x: s.labelX, y: s.labelY + dy, "font-size": size * scale, fill, "pointer-events": "none" }, text);
		if (s.status) drawing.append(at(s.label, -size * 0.5, 1, s.status.color.fg), at(s.status.code, size * 0.55, 0.75, s.status.color.fg));
		else drawing.append(at(s.label, 0, 0.8, "#6b6b6b"));
	}
	return drawing;
}

// ───────────── loading ─────────────

async function loadStatus() {
	status = await request("GET", "/api/status");
	renderStatus();
}
async function loadSignIns() {
	pinCheck = null;
	signIns = await request("GET", "/api/signins");
	renderSignIns();
	try {
		pinCheck = await request("GET", "/api/signins/check");
	} catch (error) {
		pinCheck = { failed: true, pinMatches: {} };
		throw error;
	} finally {
		if (signIns) renderSignIns();
	}
}

async function refreshAll() {
	const results = await Promise.allSettled([loadStatus(), loadSignIns(), loadView()]);
	const failed = results.filter((r) => r.status === "rejected").map((r) => r.reason);
	const refused = failed.find((e) => e instanceof WrongPassword);
	if (refused) return lock(refused.message);
	if (failed.length > 0) showResult("Part of this page could not be loaded", failed[0].message, true);
}

/** Status and the open table follow the demo while the page is visible. */
async function poll() {
	if (password !== "" && !busy && !document.hidden) {
		try {
			await loadStatus();
			await loadView();
		} catch (error) {
			if (error instanceof WrongPassword) lock(error.message);
			else {
				const state = document.querySelector('[data-testid="backend-state"]');
				if (state) {
					state.textContent = "No answer";
					state.className = "bad-text";
				}
			}
		}
	}
	setTimeout(poll, POLL_MS);
}

// ───────────── the gate ─────────────

function lock(message = "") {
	password = "";
	status = signIns = pinCheck = null;
	viewRequest++;
	view = { name: "staff", data: null, json: "" };
	if ($("confirm").open) $("confirm").close();
	for (const id of ["status", "signins", "view", "tabs", "result"]) $(id).replaceChildren();
	$("result").hidden = true;
	$("search").value = "";
	$("console").hidden = true;
	$("gate").hidden = false;
	$("gate-error").textContent = message;
	$("password").focus();
}

$("gate-form").addEventListener("submit", async (event) => {
	event.preventDefault();
	const button = event.target.querySelector("button");
	button.disabled = true;
	$("gate-error").textContent = "";
	password = $("password").value;
	try {
		// Request headers cannot carry other characters, and the password has none.
		if (/[^\x20-\x7e]/.test(password)) throw new WrongPassword("Wrong password.");
		status = await request("GET", "/api/status");
	} catch (error) {
		password = "";
		$("gate-error").textContent = error.message;
		$("password").select();
		return;
	} finally {
		button.disabled = false;
	}
	$("password").value = "";
	$("gate").hidden = true;
	$("console").hidden = false;
	renderStatus();
	renderResets();
	openView("staff");
	loadSignIns().catch((error) => showResult("Sign-ins could not be loaded", error.message, true));
});

$("lock").addEventListener("click", () => lock());
$("refresh").addEventListener("click", async () => {
	$("refresh").disabled = true;
	await refreshAll();
	$("refresh").disabled = false;
});
$("hotel").addEventListener("change", renderView);
$("search").addEventListener("input", renderView);
$("confirm-yes").addEventListener("click", () => $("confirm").close("yes"));
$("confirm-no").addEventListener("click", () => $("confirm").close("no"));
setTimeout(poll, POLL_MS);
