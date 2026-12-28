/**
 * SVG floor plan → seed geometry. Pure (no file access), so it runs in Node (floorplans/import.ts)
 * and in the Workers test runtime (apps/api/test/seed).
 *
 * What a source SVG must contain (see floorplans/README.md):
 *   - a root <svg viewBox="0 0 W H">;
 *   - one closed shape with id="outline": the building's footprint on this floor;
 *   - one closed, straight-sided shape per guest room with id="room-<number>";
 *   - optionally other spaces: any closed shape with data-kind="corridor|stairs|elevator|lobby|
 *     service|office|other" and data-label="…";
 *   - optionally <g id="decor">: paths drawn but never tapped. The class names the kind
 *     (outline, wall, door, window, fixture, stairs) and <text class="label"> a caption.
 * Everything else (styles, <g id="annotations">, titles) is ignored.
 *
 * Fatal problems (FloorPlanImportError, all reported at once): no outline, a missing, unexpected
 * or duplicate room, a room that is not a closed straight-sided shape, a shape that crosses
 * itself or lies outside the building, a label point outside its room, a transform.
 * Overlapping spaces are reported as warnings.
 */
import {
	DecorKindSchema,
	PlanSpaceKindSchema,
	distanceToPolygon,
	distanceToSegment,
	interiorPoint,
	pointInPolygon,
	polygonArea,
	type DecorKind,
	type DecorPath,
	type ImportedFloor,
	type ImportedSpace,
	type PlanSpaceKind,
	type Point,
	type Polygon,
} from "@lance/shared";

export class FloorPlanImportError extends Error {
	constructor(
		readonly source: string,
		readonly problems: string[],
	) {
		super(`${source}: ${problems.length} problem${problems.length === 1 ? "" : "s"}\n` + problems.map((p) => `  - ${p}`).join("\n"));
		this.name = "FloorPlanImportError";
	}
}

export interface ImportFloorOptions {
	/** File name, for messages. */
	source: string;
	/** Room numbers this floor must contain, exactly. Omit to accept whatever the drawing has. */
	expectedRooms?: readonly string[];
	/** Default: the root's data-floor attribute. */
	number?: number;
	/** Default: the root's data-name attribute, else "Floor N". */
	name?: string;
	/** How far (plan units) a point may stray outside the outline before it counts as outside. Default 0.5. */
	tolerance?: number;
}
export interface ImportFloorResult {
	floor: ImportedFloor;
	warnings: string[];
}

// ───────────────────────────── a small XML reader ─────────────────────────────

export interface XmlElement {
	name: string;
	attrs: Record<string, string>;
	children: XmlElement[];
	text: string;
	parent: XmlElement | null;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function decode(text: string): string {
	return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => {
		if (name[0] === "#") return String.fromCodePoint(name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10));
		return ENTITIES[name] ?? whole;
	});
}

/** Enough XML for SVG files written by drawing tools: elements, attributes, text, comments, CDATA. */
export function parseXml(source: string): XmlElement {
	const root: XmlElement = { name: "#document", attrs: {}, children: [], text: "", parent: null };
	let current = root;
	let i = 0;
	while (i < source.length) {
		const lt = source.indexOf("<", i);
		if (lt === -1) {
			current.text += decode(source.slice(i));
			break;
		}
		if (lt > i) current.text += decode(source.slice(i, lt));
		if (source.startsWith("<!--", lt)) {
			const end = source.indexOf("-->", lt + 4);
			i = end === -1 ? source.length : end + 3;
		} else if (source.startsWith("<![CDATA[", lt)) {
			const end = source.indexOf("]]>", lt + 9);
			current.text += source.slice(lt + 9, end === -1 ? source.length : end);
			i = end === -1 ? source.length : end + 3;
		} else if (source.startsWith("<?", lt) || source.startsWith("<!", lt)) {
			const end = source.indexOf(">", lt);
			i = end === -1 ? source.length : end + 1;
		} else if (source.startsWith("</", lt)) {
			const end = source.indexOf(">", lt);
			if (end === -1) throw new Error("Unclosed end tag");
			const name = source.slice(lt + 2, end).trim();
			if (current.name !== name) throw new Error(`Mismatched </${name}> (open element is <${current.name}>)`);
			current = current.parent ?? root;
			i = end + 1;
		} else {
			const tag = /^<([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/.exec(source.slice(lt));
			if (!tag) throw new Error(`Cannot read the tag at offset ${lt}: ${source.slice(lt, lt + 40)}`);
			const element: XmlElement = { name: tag[1]!, attrs: {}, children: [], text: "", parent: current };
			for (const m of tag[2]!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) element.attrs[m[1]!] = decode(m[2] ?? m[3] ?? "");
			current.children.push(element);
			i = lt + tag[0].length;
			if (tag[3] !== "/") {
				if (element.name === "style" || element.name === "script") {
					// raw text: may contain "<" and ">"
					const end = source.indexOf(`</${element.name}>`, i);
					element.text = source.slice(i, end === -1 ? source.length : end);
					i = end === -1 ? source.length : end + element.name.length + 3;
				} else {
					current = element;
				}
			}
		}
	}
	if (current !== root) throw new Error(`<${current.name}> is never closed`);
	return root;
}

function walk(element: XmlElement, visit: (e: XmlElement) => void): void {
	visit(element);
	for (const child of element.children) walk(child, visit);
}
function hasAncestor(element: XmlElement, test: (e: XmlElement) => boolean): boolean {
	for (let e = element.parent; e; e = e.parent) if (test(e)) return true;
	return false;
}

// ───────────────────────────── shapes ─────────────────────────────

const round = (n: number) => Math.round(n * 100) / 100;
const num = (text: string | undefined): number => (text === undefined || text.trim() === "" ? NaN : Number(text));

function numbers(text: string): number[] {
	return (text.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number);
}

type ShapeResult = { ok: true; polygon: Polygon } | { ok: false; reason: string };

/** Path data with only straight segments → points. Reports curves, open paths and multiple subpaths. */
function pathToPolygon(d: string): ShapeResult {
	const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
	const points: Point[] = [];
	let x = 0;
	let y = 0;
	let start: Point | null = null;
	let closed = false;
	let subpaths = 0;
	let i = 0;
	let command = "";
	const next = () => Number(tokens[i++]);
	while (i < tokens.length) {
		if (/[a-zA-Z]/.test(tokens[i]!)) command = tokens[i++]!;
		else if (command === "") return { ok: false, reason: "path data does not start with a command" };
		else if (command === "M") command = "L";
		else if (command === "m") command = "l";
		if (closed && !/[zZ]/.test(command)) return { ok: false, reason: "has more than one outline (several subpaths)" };
		switch (command) {
			case "M":
			case "m": {
				if (++subpaths > 1) return { ok: false, reason: "has more than one outline (several subpaths)" };
				const [dx, dy] = [next(), next()];
				x = command === "M" ? dx : x + dx;
				y = command === "M" ? dy : y + dy;
				start = [x, y];
				points.push([x, y]);
				break;
			}
			case "L":
			case "l": {
				const [dx, dy] = [next(), next()];
				x = command === "L" ? dx : x + dx;
				y = command === "L" ? dy : y + dy;
				points.push([x, y]);
				break;
			}
			case "H":
			case "h": {
				const dx = next();
				x = command === "H" ? dx : x + dx;
				points.push([x, y]);
				break;
			}
			case "V":
			case "v": {
				const dy = next();
				y = command === "V" ? dy : y + dy;
				points.push([x, y]);
				break;
			}
			case "Z":
			case "z":
				closed = true;
				if (start) [x, y] = start;
				break;
			default:
				return { ok: false, reason: `uses a curve (path command "${command}"); rooms must be straight-sided` };
		}
		if (Number.isNaN(x) || Number.isNaN(y)) return { ok: false, reason: "has unreadable path data" };
	}
	if (points.length === 0) return { ok: false, reason: "has no points" };
	const first = points[0]!;
	const last = points[points.length - 1]!;
	const endsAtStart = Math.abs(first[0] - last[0]) < 1e-6 && Math.abs(first[1] - last[1]) < 1e-6;
	if (!closed && !endsAtStart) return { ok: false, reason: "is not closed (the path neither ends with Z nor returns to its start)" };
	return { ok: true, polygon: points };
}

function elementToPolygon(e: XmlElement): ShapeResult {
	switch (e.name) {
		case "polygon": {
			const n = numbers(e.attrs.points ?? "");
			if (n.length % 2 !== 0) return { ok: false, reason: "has an odd number of coordinates" };
			const polygon: Polygon = [];
			for (let i = 0; i < n.length; i += 2) polygon.push([n[i]!, n[i + 1]!]);
			return { ok: true, polygon };
		}
		case "rect": {
			const [x, y, w, h] = [num(e.attrs.x ?? "0"), num(e.attrs.y ?? "0"), num(e.attrs.width), num(e.attrs.height)];
			if ([x, y, w, h].some(Number.isNaN) || w <= 0 || h <= 0) return { ok: false, reason: "is a rectangle without a size" };
			if (num(e.attrs.rx ?? "0") > 0 || num(e.attrs.ry ?? "0") > 0) return { ok: false, reason: "has rounded corners; rooms must be straight-sided" };
			return { ok: true, polygon: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] };
		}
		case "path":
			return pathToPolygon(e.attrs.d ?? "");
		case "polyline":
		case "line":
			return { ok: false, reason: `is not closed (<${e.name}> is an open shape; use <polygon> or a path ending in Z)` };
		case "circle":
		case "ellipse":
			return { ok: false, reason: "is a curve; rooms must be straight-sided" };
		default:
			return { ok: false, reason: `is a <${e.name}>, not a shape` };
	}
}

/** Drop a repeated closing point, repeated neighbours and points in the middle of a straight run. */
function tidy(polygon: Polygon): Polygon {
	let pts = polygon.map(([x, y]) => [round(x), round(y)] as Point);
	const eq = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
	pts = pts.filter((p, i) => i === 0 || !eq(p, pts[i - 1]!));
	while (pts.length > 1 && eq(pts[0]!, pts[pts.length - 1]!)) pts.pop();
	const out: Polygon = [];
	for (let i = 0; i < pts.length; i++) {
		const prev = pts[(i - 1 + pts.length) % pts.length]!;
		const cur = pts[i]!;
		const next = pts[(i + 1) % pts.length]!;
		const cross = (cur[0] - prev[0]) * (next[1] - cur[1]) - (cur[1] - prev[1]) * (next[0] - cur[0]);
		const dot = (cur[0] - prev[0]) * (next[0] - cur[0]) + (cur[1] - prev[1]) * (next[1] - cur[1]);
		if (Math.abs(cross) < 1e-9 && dot > 0) continue;
		out.push(cur);
	}
	return out;
}

const orient = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** The two segments cross at a point interior to both. */
function properCross(a: Point, b: Point, c: Point, d: Point, eps = 1e-6): boolean {
	const d1 = orient(c, d, a);
	const d2 = orient(c, d, b);
	const d3 = orient(a, b, c);
	const d4 = orient(a, b, d);
	return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}
function selfIntersects(polygon: Polygon): boolean {
	const n = polygon.length;
	for (let i = 0; i < n; i++) {
		for (let j = i + 2; j < n; j++) {
			if (i === 0 && j === n - 1) continue;
			if (properCross(polygon[i]!, polygon[(i + 1) % n]!, polygon[j]!, polygon[(j + 1) % n]!)) return true;
		}
	}
	return false;
}
function distanceToBoundary(point: Point, polygon: Polygon): number {
	let best = Infinity;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) best = Math.min(best, distanceToSegment(point, polygon[j]!, polygon[i]!));
	return best;
}
const strictlyInside = (point: Point, polygon: Polygon, margin: number) => pointInPolygon(point, polygon) && distanceToBoundary(point, polygon) > margin;

/** Do two spaces share floor area (more than touching walls)? */
export function polygonsOverlap(a: Polygon, b: Polygon, margin = 0.5): boolean {
	for (let i = 0; i < a.length; i++) {
		for (let j = 0; j < b.length; j++) {
			if (properCross(a[i]!, a[(i + 1) % a.length]!, b[j]!, b[(j + 1) % b.length]!)) {
				// ignore crossings that only clip a corner by less than the margin
				const deep = a.some((p) => strictlyInside(p, b, margin)) || b.some((p) => strictlyInside(p, a, margin));
				if (deep) return true;
			}
		}
	}
	if (a.some((p) => strictlyInside(p, b, margin)) || b.some((p) => strictlyInside(p, a, margin))) return true;
	return strictlyInside(interiorPoint(a), b, margin) || strictlyInside(interiorPoint(b), a, margin);
}

// ───────────────────────────── decor ─────────────────────────────

const DECOR_KINDS = DecorKindSchema.options as readonly DecorKind[];

function shapeToPathData(e: XmlElement): string | null {
	const f = (n: number) => String(round(n));
	switch (e.name) {
		case "path":
			return (e.attrs.d ?? "").replace(/\s+/g, " ").trim() || null;
		case "line":
			return `M${f(num(e.attrs.x1))} ${f(num(e.attrs.y1))} L${f(num(e.attrs.x2))} ${f(num(e.attrs.y2))}`;
		case "polyline":
		case "polygon": {
			const n = numbers(e.attrs.points ?? "");
			if (n.length < 4) return null;
			let d = "";
			for (let i = 0; i + 1 < n.length; i += 2) d += `${i === 0 ? "M" : " L"}${f(n[i]!)} ${f(n[i + 1]!)}`;
			return e.name === "polygon" ? `${d} Z` : d;
		}
		case "rect": {
			const [x, y, w, h] = [num(e.attrs.x ?? "0"), num(e.attrs.y ?? "0"), num(e.attrs.width), num(e.attrs.height)];
			if ([x, y, w, h].some(Number.isNaN)) return null;
			return `M${f(x)} ${f(y)} L${f(x + w)} ${f(y)} L${f(x + w)} ${f(y + h)} L${f(x)} ${f(y + h)} Z`;
		}
		case "circle":
		case "ellipse": {
			const [cx, cy] = [num(e.attrs.cx ?? "0"), num(e.attrs.cy ?? "0")];
			const rx = num(e.name === "circle" ? e.attrs.r : e.attrs.rx);
			const ry = num(e.name === "circle" ? e.attrs.r : e.attrs.ry);
			if ([cx, cy, rx, ry].some(Number.isNaN)) return null;
			return `M${f(cx - rx)} ${f(cy)} A${f(rx)} ${f(ry)} 0 1 0 ${f(cx + rx)} ${f(cy)} A${f(rx)} ${f(ry)} 0 1 0 ${f(cx - rx)} ${f(cy)} Z`;
		}
		default:
			return null;
	}
}

// ───────────────────────────── the import ─────────────────────────────

export function importFloorSvg(svg: string, options: ImportFloorOptions): ImportFloorResult {
	const { source } = options;
	const tolerance = options.tolerance ?? 0.5;
	const problems: string[] = [];
	const warnings: string[] = [];
	const fatal = (): never => {
		throw new FloorPlanImportError(source, problems);
	};

	let document: XmlElement;
	try {
		document = parseXml(svg);
	} catch (error) {
		problems.push(`not readable as SVG: ${error instanceof Error ? error.message : String(error)}`);
		return fatal();
	}
	const root = document.children.find((e) => e.name === "svg");
	if (!root) {
		problems.push("there is no <svg> element");
		return fatal();
	}

	// size
	const box = numbers(root.attrs.viewBox ?? "");
	let width = box[2] ?? num(root.attrs.width);
	let height = box[3] ?? num(root.attrs.height);
	if (box.length === 4 && (box[0] !== 0 || box[1] !== 0)) problems.push(`the viewBox must start at 0 0 (it starts at ${box[0]} ${box[1]})`);
	if (!(width > 0) || !(height > 0)) {
		problems.push('the <svg> needs viewBox="0 0 width height"');
		width = height = 1;
	}

	const number = options.number ?? num(root.attrs["data-floor"]);
	if (!Number.isInteger(number)) problems.push("the floor number is missing (data-floor on <svg>)");
	const name = options.name ?? root.attrs["data-name"] ?? `Floor ${number}`;

	// collect
	const inAnnotations = (e: XmlElement) => e.attrs.id === "annotations" || hasAncestor(e, (a) => a.attrs.id === "annotations");
	const inDecor = (e: XmlElement) => hasAncestor(e, (a) => a.attrs.id === "decor");
	const idCount = new Map<string, number>();
	const candidates: XmlElement[] = [];
	const decorElements: XmlElement[] = [];
	let outlineElement: XmlElement | null = null;
	walk(root, (e) => {
		if (inAnnotations(e) || ["defs", "style", "title", "desc", "metadata"].includes(e.name) || hasAncestor(e, (a) => a.name === "defs")) return;
		const id = e.attrs.id;
		if (id) idCount.set(id, (idCount.get(id) ?? 0) + 1);
		if (inDecor(e)) {
			if (e.name !== "g") decorElements.push(e);
			return;
		}
		if (id === "outline") outlineElement ??= e;
		else if (e.name !== "g" && e.name !== "svg" && ((id && /^room-/.test(id)) || e.attrs["data-kind"] !== undefined)) candidates.push(e);
	});
	for (const [id, count] of idCount) {
		if (count > 1) problems.push(/^room-/.test(id) ? `room ${id.slice(5)} is drawn ${count} times (duplicate id "${id}")` : `duplicate id "${id}" (${count} elements)`);
	}
	const transformed = (e: XmlElement) => e.attrs.transform !== undefined || hasAncestor(e, (a) => a.attrs.transform !== undefined);

	// outline
	let outline: Polygon | null = null;
	const outlineFound = outlineElement as XmlElement | null;
	if (!outlineFound) {
		problems.push('there is no building outline (a closed shape with id="outline")');
	} else if (transformed(outlineFound)) {
		problems.push("the outline has a transform; flatten transforms in the drawing tool before importing");
	} else {
		const shape = elementToPolygon(outlineFound);
		if (!shape.ok) problems.push(`the outline ${shape.reason}`);
		else {
			outline = tidy(shape.polygon);
			if (outline.length >= 4 && selfIntersects(outline)) {
				problems.push("the outline crosses itself");
				outline = null;
			} else if (outline.length < 3 || polygonArea(outline) < 1) {
				problems.push("the outline has no area");
				outline = null;
			}
		}
	}

	// spaces
	const spaces: ImportedSpace[] = [];
	const seenRooms = new Set<string>();
	for (const e of candidates) {
		const id = e.attrs.id ?? "";
		const roomNumber = /^room-(.+)$/.exec(id)?.[1] ?? null;
		const kindText = e.attrs["data-kind"] ?? (roomNumber ? "guestroom" : "");
		const what = roomNumber ? `room ${roomNumber}` : `space "${e.attrs["data-label"] ?? id}"`;
		const kindParsed = PlanSpaceKindSchema.safeParse(kindText);
		if (!kindParsed.success) {
			problems.push(`${what} has an unknown data-kind "${kindText}"`);
			continue;
		}
		const kind: PlanSpaceKind = kindParsed.data;
		if (roomNumber && kind !== "guestroom") {
			problems.push(`${what} has id "${id}" but data-kind "${kind}"; ids starting with "room-" are guest rooms`);
			continue;
		}
		if (!roomNumber && kind === "guestroom") {
			problems.push(`a guest room has no room number: give it id="room-<number>" (found id "${id}")`);
			continue;
		}
		if (roomNumber) {
			if (seenRooms.has(roomNumber)) continue; // reported above as a duplicate id
			seenRooms.add(roomNumber);
		}
		if (transformed(e)) {
			problems.push(`${what} has a transform; flatten transforms in the drawing tool before importing`);
			continue;
		}
		const shape = elementToPolygon(e);
		if (!shape.ok) {
			problems.push(`${what} ${shape.reason}`);
			continue;
		}
		const polygon = tidy(shape.polygon);
		if (polygon.length >= 4 && selfIntersects(polygon)) {
			problems.push(`${what} crosses itself`);
			continue;
		}
		if (polygon.length < 3 || polygonArea(polygon) < 1) {
			problems.push(`${what} has no area (fewer than three distinct corners)`);
			continue;
		}
		if (outline) {
			const stray: Point[] = [];
			for (let i = 0; i < polygon.length; i++) {
				const a = polygon[i]!;
				const b = polygon[(i + 1) % polygon.length]!;
				for (const p of [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as Point]) if (distanceToPolygon(p, outline) > tolerance) stray.push(p);
			}
			if (stray.length > 0) {
				problems.push(`${what} lies outside the building outline (near ${round(stray[0]![0])}, ${round(stray[0]![1])})`);
				continue;
			}
		}
		const lx = num(e.attrs["data-label-x"]);
		const ly = num(e.attrs["data-label-y"]);
		let label: Point;
		if (!Number.isNaN(lx) && !Number.isNaN(ly)) {
			label = [round(lx), round(ly)];
			if (!pointInPolygon(label, polygon)) {
				problems.push(`${what} has its label point (${label[0]}, ${label[1]}) outside the room`);
				continue;
			}
		} else {
			const p = interiorPoint(polygon);
			label = [round(p[0]), round(p[1])];
		}
		spaces.push({ kind, label: roomNumber ?? e.attrs["data-label"] ?? id, roomNumber, polygon, labelX: label[0], labelY: label[1] });
	}

	// expected rooms
	const drawn = new Set([...candidates.map((e) => /^room-(.+)$/.exec(e.attrs.id ?? "")?.[1]).filter((n): n is string => !!n)]);
	if (options.expectedRooms) {
		const expected = new Set(options.expectedRooms);
		const missing = [...expected].filter((n) => !drawn.has(n));
		const unexpected = [...drawn].filter((n) => !expected.has(n));
		if (missing.length) problems.push(`missing room${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`);
		if (unexpected.length) problems.push(`unexpected room${unexpected.length === 1 ? "" : "s"} (not in the manifest): ${unexpected.join(", ")}`);
	} else if (drawn.size === 0) {
		problems.push('there are no rooms (shapes with id="room-<number>")');
	}

	// overlaps (warnings)
	for (let i = 0; i < spaces.length; i++) {
		for (let j = i + 1; j < spaces.length; j++) {
			const a = spaces[i]!;
			const b = spaces[j]!;
			if (polygonsOverlap(a.polygon, b.polygon, tolerance)) {
				const nameOf = (s: ImportedSpace) => (s.roomNumber ? `room ${s.roomNumber}` : `"${s.label}"`);
				warnings.push(`${source}: ${nameOf(a)} overlaps ${nameOf(b)}`);
			}
		}
	}

	// decor
	const decor: DecorPath[] = [];
	for (const e of decorElements) {
		const classes = (e.attrs.class ?? "").split(/\s+/).filter(Boolean);
		const kind = DECOR_KINDS.find((k) => classes.includes(k));
		if (!kind) {
			warnings.push(`${source}: a <${e.name}> in #decor has no known class (${DECOR_KINDS.join(", ")}) and was skipped`);
			continue;
		}
		if (transformed(e)) {
			problems.push(`a ${kind} in #decor has a transform; flatten transforms in the drawing tool before importing`);
			continue;
		}
		if (e.name === "text") {
			if (kind !== "label") {
				warnings.push(`${source}: a <text> in #decor needs class "label" and was skipped`);
				continue;
			}
			const text = e.text.replace(/\s+/g, " ").trim();
			if (text) decor.push({ kind: "label", d: "", text, x: round(num(e.attrs.x ?? "0")), y: round(num(e.attrs.y ?? "0")) });
			continue;
		}
		const d = shapeToPathData(e);
		if (!d) {
			warnings.push(`${source}: a <${e.name}> in #decor could not be turned into a path and was skipped`);
			continue;
		}
		const path: DecorPath = { kind, d };
		const strokeWidth = num(e.attrs["stroke-width"]);
		if (strokeWidth > 0) path.strokeWidth = strokeWidth;
		if (e.attrs["data-fill"] === "true" || (e.attrs.fill !== undefined && e.attrs.fill !== "none")) path.fill = true;
		decor.push(path);
	}
	if (outline && !decor.some((p) => p.kind === "outline")) {
		decor.unshift({ kind: "outline", d: outline.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x} ${y}`).join(" ") + " Z" });
	}

	if (problems.length > 0) return fatal();
	return { floor: { number, name, source, width: round(width), height: round(height), decor, spaces }, warnings };
}
