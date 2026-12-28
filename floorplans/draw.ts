/**
 * Draws the floor plan SOURCE files (floorplans/<property>/floor-N.svg).
 *
 *   npx tsx floorplans/draw.ts
 *
 * The SVG files are the source of truth for geometry: floorplans/import.ts reads them (and only
 * them) to produce apps/api/src/seed/generated/floorplans.json. A plan traced by hand in a drawing
 * tool goes through the same import. This script exists so the demo hotel's five plans stay
 * consistent with each other (same core, same wall weights) and can be redrawn after a change.
 *
 * Everything below is laid out in METRES from the building's top-left corner and written to the
 * SVG at 10 plan units per metre with a 1.2 m margin. See floorplans/README.md for the SVG conventions.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

type Pt = [number, number];
type Side = "N" | "S" | "E" | "W";
type Kind = "guestroom" | "corridor" | "stairs" | "elevator" | "lobby" | "service" | "office" | "other";

const SCALE = 10;
const MARGIN = 1.2; // metres

interface Space {
	id: string;
	kind: Kind;
	label: string;
	poly: Pt[];
	labelAt: Pt;
	/** Its edges are drawn as walls. Corridors and lobbies are open: only the building outline bounds them. */
	walled: boolean;
}

const EPS = 1e-6;
const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
const same = (a: Pt, b: Pt) => near(a[0], b[0]) && near(a[1], b[1]);

function onSegment(p: Pt, a: Pt, b: Pt): boolean {
	const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
	if (Math.abs(cross) > 1e-4) return false;
	const dot = (p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1]);
	const len = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
	return dot >= -EPS && dot <= len + EPS;
}
function param(p: Pt, a: Pt, b: Pt): number {
	const len = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
	return ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / len;
}
const lerp = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

class Plan {
	spaces: Space[] = [];
	/** Gaps in walls: doors, windows, open passages. */
	openings: Array<[Pt, Pt]> = [];
	doors: Pt[][] = [];
	windows: Pt[][] = [];
	fixtures: Pt[][] = [];
	partitions: Pt[][] = [];
	stairLines: Pt[][] = [];
	notes: Array<{ text: string; at: Pt }> = [];
	/** Thin extra outlines that are not walls (the roof terrace on the set-back floor). */
	ghost: Pt[][] = [];

	constructor(
		readonly property: string,
		readonly propertyName: string,
		readonly floor: number,
		readonly name: string,
		readonly size: Pt,
		readonly outline: Pt[],
	) {}

	space(id: string, kind: Kind, label: string, poly: Pt[], labelAt?: Pt): Space {
		const walled = kind !== "corridor" && kind !== "lobby";
		const s: Space = { id, kind, label, poly, labelAt: labelAt ?? centroid(poly), walled };
		this.spaces.push(s);
		return s;
	}
	room(number: string, poly: Pt[], labelAt?: Pt): Space {
		return this.space(`room-${number}`, "guestroom", number, poly, labelAt);
	}

	/** A hinged door in a wall: the gap runs hinge → jamb, the leaf swings towards `into` (a unit vector). */
	door(hinge: Pt, jamb: Pt, into: Pt): void {
		this.openings.push([hinge, jamb]);
		const w = Math.hypot(jamb[0] - hinge[0], jamb[1] - hinge[1]);
		const along: Pt = [(jamb[0] - hinge[0]) / w, (jamb[1] - hinge[1]) / w];
		const leaf: Pt = [hinge[0] + into[0] * w, hinge[1] + into[1] * w];
		const arc: Pt[] = [];
		for (let i = 0; i <= 6; i++) {
			const t = (i / 6) * (Math.PI / 2);
			arc.push([hinge[0] + (into[0] * Math.cos(t) + along[0] * Math.sin(t)) * w, hinge[1] + (into[1] * Math.cos(t) + along[1] * Math.sin(t)) * w]);
		}
		this.doors.push([hinge, leaf], arc);
	}
	/** A wall gap with no door leaf (lift doors, open passages). */
	gap(a: Pt, b: Pt): void {
		this.openings.push([a, b]);
	}
	window(a: Pt, b: Pt): void {
		this.openings.push([a, b]);
		const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
		const n: Pt = [(-(b[1] - a[1]) / len) * 0.11, ((b[0] - a[0]) / len) * 0.11];
		this.windows.push([[a[0] + n[0], a[1] + n[1]], [b[0] + n[0], b[1] + n[1]]], [[a[0] - n[0], a[1] - n[1]], [b[0] - n[0], b[1] - n[1]]], [a, b]);
	}
	rect(x0: number, y0: number, x1: number, y1: number): Pt[] {
		return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
	}
	fixture(...lines: Pt[][]): void {
		this.fixtures.push(...lines);
	}
	oval(cx: number, cy: number, rx: number, ry: number): void {
		const pts: Pt[] = [];
		for (let i = 0; i <= 10; i++) pts.push([cx + rx * Math.cos((i / 10) * 2 * Math.PI), cy + ry * Math.sin((i / 10) * 2 * Math.PI)]);
		this.fixtures.push(pts);
	}

	/** A bed with its head against `head`. */
	bed(x0: number, y0: number, x1: number, y1: number, head: Side): void {
		this.fixtures.push(this.rect(x0, y0, x1, y1));
		const d = 0.5;
		if (head === "N") this.fixtures.push([[x0, y0 + d], [x1, y0 + d]]);
		if (head === "S") this.fixtures.push([[x0, y1 - d], [x1, y1 - d]]);
		if (head === "W") this.fixtures.push([[x0 + d, y0], [x0 + d, y1]]);
		if (head === "E") this.fixtures.push([[x1 - d, y0], [x1 - d, y1]]);
	}

	/** A bathroom: thin partitions with a door gap (gapA → gapB lies on one of its sides), tub, toilet, basin. */
	bath(x0: number, y0: number, x1: number, y1: number, gapA: Pt, gapB: Pt): void {
		const corners: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
		for (let i = 0; i < 4; i++) {
			const a = corners[i]!;
			const b = corners[(i + 1) % 4]!;
			if (onSegment(gapA, a, b) && onSegment(gapB, a, b)) {
				const [t0, t1] = [param(gapA, a, b), param(gapB, a, b)].sort((p, q) => p - q) as [number, number];
				if (t0 > 0.02) this.partitions.push([a, lerp(a, b, t0)]);
				if (t1 < 0.98) this.partitions.push([lerp(a, b, t1), b]);
			} else {
				this.partitions.push([a, b]);
			}
		}
		const w = x1 - x0;
		const h = y1 - y0;
		// The tub goes along the wall opposite the door gap; toilet and basin sit at the other end.
		const gapOnLeft = near(gapA[0], x0) && near(gapB[0], x0);
		const gapOnRight = near(gapA[0], x1) && near(gapB[0], x1);
		const gapOnTop = near(gapA[1], y0) && near(gapB[1], y0);
		if (gapOnLeft || gapOnRight) {
			const far = (gapA[1] + gapB[1]) / 2 < (y0 + y1) / 2 ? y1 : y0; // tub at the end away from the door
			const ty0 = far === y1 ? y1 - 0.85 : y0 + 0.1;
			this.fixtures.push(this.rect(x0 + 0.12, ty0, x1 - 0.12, ty0 + 0.75));
			const wallX = gapOnLeft ? x1 : x0;
			const s = gapOnLeft ? -1 : 1;
			const fy = far === y1 ? y0 : y1;
			const dir = far === y1 ? 1 : -1;
			this.oval(wallX + s * 0.38, fy + dir * 0.42, 0.26, 0.2);
			this.fixtures.push(this.rect(Math.min(wallX + s * 0.08, wallX + s * 0.5), fy + dir * 0.85, Math.max(wallX + s * 0.08, wallX + s * 0.5), fy + dir * 1.35));
		} else {
			const far = (gapA[0] + gapB[0]) / 2 < (x0 + x1) / 2 ? x1 : x0;
			const tx0 = far === x1 ? x1 - 0.85 : x0 + 0.1;
			this.fixtures.push(this.rect(tx0, y0 + 0.12, tx0 + 0.75, y1 - 0.12));
			const wallY = gapOnTop ? y1 : y0;
			const s = gapOnTop ? -1 : 1;
			const fx = far === x1 ? x0 : x1;
			const dir = far === x1 ? 1 : -1;
			this.oval(fx + dir * 0.42, wallY + s * 0.38, 0.2, 0.26);
			this.fixtures.push(this.rect(Math.min(fx + dir * 0.85, fx + dir * 1.35), Math.min(wallY + s * 0.08, wallY + s * 0.5), Math.max(fx + dir * 0.85, fx + dir * 1.35), Math.max(wallY + s * 0.08, wallY + s * 0.5)));
		}
		void w;
		void h;
	}

	/** Two parallel flights with a landing. */
	stairs(id: string, label: string, x0: number, y0: number, x1: number, y1: number): Space {
		const s = this.space(id, "stairs", label, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
		const horizontal = x1 - x0 > y1 - y0;
		const [l0, l1] = horizontal ? [x0, x1] : [y0, y1];
		const [c0, c1] = horizontal ? [y0, y1] : [x0, x1];
		const mid = (c0 + c1) / 2;
		const from = l0 + (l1 - l0) * 0.2;
		const to = l1 - (l1 - l0) * 0.2;
		const line = (l: number, a: number, b: number): Pt[] => (horizontal ? [[l, a], [l, b]] : [[a, l], [b, l]]);
		for (let l = from; l <= to + 1e-6; l += 0.3) this.stairLines.push(line(l, c0 + 0.12, c1 - 0.12));
		this.stairLines.push(horizontal ? [[from, mid], [to, mid]] : [[mid, from], [mid, to]]);
		return s;
	}

	/** A lift bank: one box with a cross per car. */
	lifts(id: string, x0: number, y0: number, x1: number, y1: number, cars: number): Space {
		const s = this.space(id, "elevator", "Lift", [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
		const w = (x1 - x0) / cars;
		for (let i = 0; i < cars; i++) {
			const a = x0 + i * w + 0.25;
			const b = x0 + (i + 1) * w - 0.25;
			this.stairLines.push(this.rect(a, y0 + 0.5, b, y1 - 0.25), [[a, y0 + 0.5], [b, y1 - 0.25]], [[b, y0 + 0.5], [a, y1 - 0.25]]);
		}
		return s;
	}

	/**
	 * A standard guest room: a rectangle with its entry on the corridor side, the bathroom beside
	 * the entry, beds further in and a window in the outer wall. `flip` mirrors it so neighbouring
	 * rooms put their bathrooms back to back.
	 */
	stdRoom(number: string, x: number, y: number, w: number, h: number, corridor: Side, o: { flip?: boolean; beds?: 1 | 2; wide?: boolean; shallow?: boolean; window?: boolean } = {}): Space {
		const along = corridor === "N" || corridor === "S" ? w : h; // length of the corridor wall
		const depth = corridor === "N" || corridor === "S" ? h : w;
		const at = (u: number, v: number): Pt => {
			const uu = o.flip ? along - u : u;
			if (corridor === "S") return [x + uu, y + h - v];
			if (corridor === "N") return [x + uu, y + v];
			if (corridor === "E") return [x + w - v, y + uu];
			return [x + v, y + uu];
		};
		const inward = (): Pt => (corridor === "S" ? [0, -1] : corridor === "N" ? [0, 1] : corridor === "E" ? [-1, 0] : [1, 0]);
		const box = (u0: number, v0: number, u1: number, v1: number): [number, number, number, number] => {
			const a = at(u0, v0);
			const b = at(u1, v1);
			return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
		};
		const room = this.room(number, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], o.shallow ? at(along / 2, depth / 2) : at(along / 2, depth * 0.61));

		const doorWidth = o.wide ? 1.05 : 0.9;
		this.door(at(0.35, 0), at(0.35 + doorWidth, 0), inward());
		const bw = o.wide ? 2.7 : 2.3;
		const bd = o.wide ? 2.6 : 2.3;
		this.bath(...box(along - bw, 0, along, bd), at(along - bw, 0.35), at(along - bw, 1.2));
		if (o.shallow) {
			// wide, shallow terrace suite: bed in the middle, a sofa at the far end
			this.bedUV(box, at, 1.6 + (along - bw - 1.6) / 2 - 1.0, depth - 2.15, 2.0, 2.1, "outer", corridor, o.flip);
		} else if (o.beds === 2) {
			this.bedUV(box, at, along - 2.1, 2.75, 2.05, 1.5, "side", corridor, o.flip);
			this.bedUV(box, at, along - 2.1, 4.75, 2.05, 1.5, "side", corridor, o.flip);
		} else {
			this.bedUV(box, at, along - 2.15, 3.2, 2.1, 1.95, "side", corridor, o.flip);
		}
		if (along > 7 && !o.shallow) this.fixture(this.rect(...box(0.25, depth - 1.1, 2.6, depth - 0.25))); // sofa in a two-bay room
		if (o.window !== false) this.window(at(along / 2 - 1, depth), at(along / 2 + 1, depth));
		return room;
	}

	private bedUV(
		box: (u0: number, v0: number, u1: number, v1: number) => [number, number, number, number],
		_at: (u: number, v: number) => Pt,
		u: number,
		v: number,
		lengthU: number,
		lengthV: number,
		head: "side" | "outer",
		corridor: Side,
		flip?: boolean,
	): void {
		const [x0, y0, x1, y1] = box(u, v, u + lengthU, v + lengthV);
		// "side": head against the side wall at u = along (the bathroom side). "outer": head against the outer wall.
		let headSide: Side;
		if (head === "outer") headSide = corridor === "S" ? "N" : corridor === "N" ? "S" : corridor === "E" ? "W" : "E";
		else if (corridor === "N" || corridor === "S") headSide = flip ? "W" : "E";
		else headSide = flip ? "N" : "S";
		this.bed(x0 + 0.05, y0 + 0.05, x1 - 0.05, y1 - 0.05, headSide);
	}

	// ───────────── output ─────────────

	private onOutline(a: Pt, b: Pt): boolean {
		const mid = lerp(a, b, 0.5);
		for (let i = 0; i < this.outline.length; i++) {
			const p = this.outline[i]!;
			const q = this.outline[(i + 1) % this.outline.length]!;
			if (onSegment(a, p, q) && onSegment(b, p, q) && onSegment(mid, p, q)) return true;
		}
		return false;
	}

	/** Cut the openings out of a → b. Returns the remaining pieces in order. */
	private cut(a: Pt, b: Pt): Array<[Pt, Pt]> {
		const gaps: Array<[number, number]> = [];
		for (const [p, q] of this.openings) {
			if (onSegment(p, a, b) && onSegment(q, a, b)) {
				const t = [param(p, a, b), param(q, a, b)].sort((m, n) => m - n) as [number, number];
				gaps.push(t);
			}
		}
		gaps.sort((m, n) => m[0] - n[0]);
		const out: Array<[Pt, Pt]> = [];
		let from = 0;
		for (const [t0, t1] of gaps) {
			if (t0 - from > 1e-4) out.push([lerp(a, b, from), lerp(a, b, t0)]);
			from = Math.max(from, t1);
		}
		if (1 - from > 1e-4) out.push([lerp(a, b, from), b]);
		return out;
	}

	private exteriorWalls(): Pt[][] {
		const pieces: Array<[Pt, Pt]> = [];
		for (let i = 0; i < this.outline.length; i++) pieces.push(...this.cut(this.outline[i]!, this.outline[(i + 1) % this.outline.length]!));
		const lines: Pt[][] = [];
		for (const [a, b] of pieces) {
			const last = lines[lines.length - 1];
			if (last && same(last[last.length - 1]!, a)) last.push(b);
			else lines.push([a, b]);
		}
		// the ring closes: join the last run to the first when they meet
		if (lines.length > 1 && same(lines[lines.length - 1]!.at(-1)!, lines[0]![0]!)) {
			const tail = lines.pop()!;
			lines[0] = [...tail, ...lines[0]!.slice(1)];
		} else if (lines.length === 1 && same(lines[0]!.at(-1)!, lines[0]![0]!)) {
			// no openings at all: a closed ring
		}
		return lines;
	}

	private interiorWalls(): Pt[][] {
		const seen = new Set<string>();
		const out: Pt[][] = [];
		for (const s of this.spaces) {
			if (!s.walled) continue;
			for (let i = 0; i < s.poly.length; i++) {
				const a = s.poly[i]!;
				const b = s.poly[(i + 1) % s.poly.length]!;
				if (this.onOutline(a, b)) continue;
				const key = [a, b]
					.map((p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`)
					.sort()
					.join("|");
				if (seen.has(key)) continue;
				seen.add(key);
				out.push(...this.cut(a, b));
			}
		}
		return out;
	}

	svg(): string {
		const X = (v: number) => fmt((v + MARGIN) * SCALE);
		const pts = (poly: Pt[]) => poly.map(([x, y]) => `${X(x)},${X(y)}`).join(" ");
		const d = (lines: Pt[][]) => lines.map((line) => line.map(([x, y], i) => `${i === 0 ? "M" : "L"}${X(x)} ${X(y)}`).join(" ")).join(" ");
		const [w, h] = this.size;
		const W = fmt((w + 2 * MARGIN) * SCALE);
		const H = fmt((h + 2 * MARGIN) * SCALE);
		const rooms = this.spaces.filter((s) => s.kind === "guestroom");
		const others = this.spaces.filter((s) => s.kind !== "guestroom");
		const lines: string[] = [];
		lines.push(`<?xml version="1.0" encoding="UTF-8"?>`);
		lines.push(`<!-- ${this.propertyName}, ${this.name}. Source floor plan: 10 units = 1 m. Conventions: floorplans/README.md. Redraw with: npx tsx floorplans/draw.ts -->`);
		lines.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${Number(W) * 2}" height="${Number(H) * 2}" data-property="${this.property}" data-floor="${this.floor}" data-name="${this.name}">`);
		lines.push(`  <title>${this.propertyName}: ${this.name}</title>`);
		lines.push(`  <style>
    svg { background: #f6f6f4; font-family: Helvetica, Arial, sans-serif; }
    #outline { fill: #ffffff; stroke: none; }
    .space { stroke: none; }
    .space[data-kind="guestroom"] { fill: #f4efe4; }
    .space[data-kind="corridor"], .space[data-kind="lobby"] { fill: #fbfaf6; }
    .space[data-kind="stairs"], .space[data-kind="elevator"] { fill: #e6e6e1; }
    .space[data-kind="service"], .space[data-kind="office"], .space[data-kind="other"] { fill: #ecece7; }
    #decor path { fill: none; stroke-linecap: butt; stroke-linejoin: miter; }
    .outline { stroke: #26262a; }
    .wall { stroke: #26262a; }
    .door { stroke: #5c5c58; }
    .window { stroke: #4f86ad; }
    .fixture { stroke: #a3a39b; }
    .stairs { stroke: #8d8d86; }
    .label { fill: #9a9a94; font-size: 5px; text-anchor: middle; letter-spacing: 0.4px; }
    #annotations text { text-anchor: middle; }
    #annotations .number { fill: #26262a; font-size: 9px; font-weight: 700; }
    #annotations .name { fill: #8a8a84; font-size: 4.6px; letter-spacing: 0.4px; }
  </style>`);
		lines.push(`  <polygon id="outline" points="${pts(this.outline)}"/>`);
		lines.push(`  <g id="spaces">`);
		for (const s of others) {
			lines.push(`    <polygon id="space-${s.id}" class="space" data-kind="${s.kind}" data-label="${s.label}" data-label-x="${X(s.labelAt[0])}" data-label-y="${X(s.labelAt[1])}" points="${pts(s.poly)}"/>`);
		}
		for (const s of rooms) {
			lines.push(`    <polygon id="${s.id}" class="space" data-kind="guestroom" data-label-x="${X(s.labelAt[0])}" data-label-y="${X(s.labelAt[1])}" points="${pts(s.poly)}"/>`);
		}
		lines.push(`  </g>`);
		lines.push(`  <g id="decor">`);
		if (this.ghost.length) lines.push(`    <path class="fixture" stroke-width="0.8" stroke-dasharray="3 2" d="${d(this.ghost)}"/>`);
		if (this.fixtures.length) lines.push(`    <path class="fixture" stroke-width="0.6" d="${d(this.fixtures)}"/>`);
		if (this.stairLines.length) lines.push(`    <path class="stairs" stroke-width="0.6" d="${d(this.stairLines)}"/>`);
		if (this.partitions.length) lines.push(`    <path class="wall" stroke-width="0.8" d="${d(this.partitions)}"/>`);
		lines.push(`    <path class="wall" stroke-width="1.6" d="${d(this.interiorWalls())}"/>`);
		lines.push(`    <path class="outline" stroke-width="3" d="${d(this.exteriorWalls())}"/>`);
		if (this.doors.length) lines.push(`    <path class="door" stroke-width="0.6" d="${d(this.doors)}"/>`);
		if (this.windows.length) lines.push(`    <path class="window" stroke-width="0.7" d="${d(this.windows)}"/>`);
		for (const n of this.notes) lines.push(`    <text class="label" x="${X(n.at[0])}" y="${X(n.at[1])}">${n.text}</text>`);
		lines.push(`  </g>`);
		lines.push(`  <!-- For people reading the drawing. The import ignores this group: room numbers come from the ids above. -->`);
		lines.push(`  <g id="annotations">`);
		for (const s of rooms) lines.push(`    <text class="number" x="${X(s.labelAt[0])}" y="${fmt((s.labelAt[1] + MARGIN) * SCALE + 3)}">${s.label}</text>`);
		for (const s of others) {
			if (s.kind === "corridor") continue;
			lines.push(`    <text class="name" x="${X(s.labelAt[0])}" y="${fmt((s.labelAt[1] + MARGIN) * SCALE + 1.6)}">${s.label.toUpperCase()}</text>`);
		}
		lines.push(`  </g>`);
		lines.push(`</svg>`);
		return lines.join("\n") + "\n";
	}
}

function fmt(n: number): string {
	return String(Math.round(n * 100) / 100);
}
function centroid(poly: Pt[]): Pt {
	let a = 0;
	let cx = 0;
	let cy = 0;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const cross = poly[j]![0] * poly[i]![1] - poly[i]![0] * poly[j]![1];
		a += cross;
		cx += (poly[j]![0] + poly[i]![0]) * cross;
		cy += (poly[j]![1] + poly[i]![1]) * cross;
	}
	return [cx / (3 * a), cy / (3 * a)];
}

// ════════════════════════════════════ Demo Hotel ════════════════════════════════════
//
// An L-shaped building, 40 m × 31 m. The long arm runs east along the top, the short arm runs
// south along the left. A double-loaded corridor (2 m) runs down the middle of each arm, rooms
// are 7 m deep. The lifts, two stairs and the service rooms sit in the same place on every floor.

const SIZE: Pt = [40, 31];
const OUTLINE: Pt[] = [[4, 0], [37, 0], [40, 3], [40, 13], [37, 16], [16, 16], [16, 28], [13, 31], [3, 31], [0, 28], [0, 4]];
const BAY = 4.4;
const NORTH_X = [11, 15.4, 19.8, 24.2, 28.6];
const SOUTH_X = [28.6, 24.2, 19.8]; // numbered from the east end
const WEST_Y = [19.8, 15.4, 11]; // numbered from the south end

type Beds = "KING" | "QNQN" | "SUITE" | "KNGA" | "QNQC" | "STUD" | "PENT";
const twoBeds = (t: Beds) => t === "QNQN" || t === "QNQC";

function demoFloor(n: number, name: string, outline: Pt[] = OUTLINE): Plan {
	return new Plan("demo-hotel", "Demo Hotel", n, name, SIZE, outline);
}

/** Lifts, the two stairs and the service rooms: identical on every floor. */
function core(p: Plan, o: { linenLabel?: string; serviceB?: { label: string; kind: Kind } | null } = {}): void {
	p.lifts("lifts", 9, 9, 13.5, 12.5, 2);
	p.gap([9.5, 9], [10.9, 9]);
	p.gap([11.6, 9], [13, 9]);
	const ice = p.space("ice", "service", "Ice", [[13.5, 9], [16, 9], [16, 12.5], [13.5, 12.5]]);
	void ice;
	p.door([14.2, 9], [15.1, 9], [0, 1]);
	p.space("linen", "service", o.linenLabel ?? "Linen", [[9, 12.5], [16, 12.5], [16, 16], [9, 16]]);
	p.door([9, 13.4], [9, 14.4], [1, 0]);
	p.stairs("stairs-a", "Stairs", 16, 9, 19.8, 16);
	p.door([16.5, 9], [17.5, 9], [0, 1]);
	p.stairs("stairs-b", "Stairs", 9, 16, 16, 19.8);
	p.door([9, 17.2], [9, 18.2], [1, 0]);
	if (o.serviceB !== null) {
		const s = o.serviceB ?? { label: "Housekeeping", kind: "service" as Kind };
		p.space("service-b", s.kind, s.label, [[9, 19.8], [16, 19.8], [16, 24.2], [9, 24.2]]);
		p.door([9, 21], [9, 22], [1, 0]);
		if (s.label === "Housekeeping") p.fixture(p.rect(13.2, 20.1, 15.7, 20.9), p.rect(13.2, 23.1, 15.7, 23.9));
	}
}

function northRooms(p: Plan, numbers: string[], types: Beds[]): void {
	numbers.forEach((number, i) => p.stdRoom(number, NORTH_X[i]!, 0, BAY, 7, "S", { flip: i % 2 === 1, beds: twoBeds(types[i]!) ? 2 : 1 }));
}
function southRooms(p: Plan, numbers: string[], types: Beds[]): void {
	numbers.forEach((number, i) => p.stdRoom(number, SOUTH_X[i]!, 9, BAY, 7, "N", { flip: i % 2 === 0, beds: twoBeds(types[i]!) ? 2 : 1 }));
}
function westRooms(p: Plan, numbers: string[], types: Beds[]): void {
	numbers.forEach((number, i) => p.stdRoom(number, 0, WEST_Y[i]!, 7, BAY, "E", { flip: i % 2 === 0, beds: twoBeds(types[i]!) ? 2 : 1 }));
}

/** The suite that fills the east end of the long arm: two angled corners. */
function eastSuite(p: Plan, number: string): void {
	p.room(number, [[33, 0], [37, 0], [40, 3], [40, 13], [37, 16], [33, 16]], [36.5, 8.3]);
	p.door([33, 7.5], [33, 8.5], [1, 0]);
	p.bath(33, 0, 35.7, 2.7, [34, 2.7], [34.9, 2.7]);
	p.bed(33.15, 12.6, 35.25, 15.85, "S");
	p.fixture(p.rect(36.4, 4.2, 39, 5.1), p.rect(37.4, 5.6, 38.3, 6.3));
	p.window([40, 4.5], [40, 7]);
	p.window([40, 9], [40, 11.5]);
	p.window([38, 1], [39.2, 2.2]);
	p.window([39.2, 13.8], [38, 15]);
	p.window([34.6, 16], [36.4, 16]);
}

/** The suite that fills the south end of the short arm. */
function southSuite(p: Plan, number: string): void {
	p.room(number, [[0, 24.2], [16, 24.2], [16, 28], [13, 31], [3, 31], [0, 28]], [6.2, 27.7]);
	p.door([7.5, 24.2], [8.5, 24.2], [0, 1]);
	p.bath(13.3, 24.2, 16, 26.9, [13.3, 25.2], [13.3, 26.1]);
	p.bed(10.2, 28.2, 12.3, 30.4, "S");
	p.fixture(p.rect(0.3, 24.6, 1.2, 27.2), p.rect(1.8, 25.4, 2.6, 26.4));
	p.window([5.5, 31], [10.5, 31]);
	p.window([0, 25], [0, 27.3]);
	p.window([0.9, 28.9], [2.1, 30.1]);
	p.window([15.1, 28.9], [13.9, 30.1]);
}

/** The suite that wraps the outer corner of the L. */
function cornerSuite(p: Plan, number: string): void {
	p.room(number, [[4, 0], [11, 0], [11, 7], [7, 7], [7, 11], [0, 11], [0, 4]], [7, 3.9]);
	p.door([7, 9.4], [7, 10.3], [-1, 0]);
	p.bath(8.3, 4.3, 11, 7, [8.3, 5.2], [8.3, 6.1]);
	p.bed(0.15, 8, 2.3, 10.1, "W");
	p.fixture(p.rect(3.6, 0.3, 6.4, 1.2));
	p.window([5.8, 0], [9.6, 0]);
	p.window([0, 5.2], [0, 7.4]);
	p.window([0.9, 3.1], [3.1, 0.9]);
}

function upperCorridor(p: Plan, eastEnd = 33): void {
	p.space("corridor", "corridor", "Corridor", [[7, 7], [eastEnd, 7], [eastEnd, 9], [9, 9], [9, 24.2], [7, 24.2]], [22, 8]);
}

// ── Floor 1: lobby, offices and one guest wing ──
function floor1(): Plan {
	const p = demoFloor(1, "Floor 1");
	p.space("lobby", "lobby", "Lobby", [[4, 0], [11, 0], [11, 9], [9, 9], [9, 24.2], [7, 24.2], [7, 11], [0, 11], [0, 4]], [5.6, 5]);
	p.space("corridor", "corridor", "Corridor", [[11, 7], [33, 7], [33, 9], [11, 9]], [22, 8]);
	// main entrance in the angled corner: double doors
	p.door([1.2, 2.8], [2, 2], [0.7071, 0.7071]);
	p.door([2.8, 1.2], [2, 2], [0.7071, 0.7071]);
	p.window([5.6, 0], [9.8, 0]);
	p.window([0, 5.4], [0, 9.6]);
	// reception desk
	p.fixture([[7.4, 1.2], [10.2, 1.2], [10.2, 4.6], [9.3, 4.6], [9.3, 2.1], [7.4, 2.1], [7.4, 1.2]]);
	// lobby seating
	p.fixture(p.rect(1, 7.4, 3.4, 8.3), p.rect(1, 9.2, 3.4, 10.1), p.rect(4.2, 8.2, 5.2, 9.3));
	core(p, { linenLabel: "Laundry", serviceB: { label: "WC", kind: "service" } });
	p.fixture(p.rect(13.4, 20.2, 15.7, 20.9), p.rect(13.4, 23.1, 15.7, 23.8), [[12.6, 19.8], [12.6, 24.2]]);

	p.space("front-office", "office", "Office", [[0, 11], [7, 11], [7, 15.4], [0, 15.4]]);
	p.door([7, 12], [7, 12.9], [-1, 0]);
	p.window([0, 12.2], [0, 14.2]);
	p.fixture(p.rect(0.4, 11.5, 2.2, 12.4), p.rect(3.6, 13.6, 5.6, 14.6));
	p.space("manager", "office", "Manager", [[0, 15.4], [7, 15.4], [7, 19.8], [0, 19.8]]);
	p.door([7, 16.4], [7, 17.3], [-1, 0]);
	p.window([0, 16.6], [0, 18.6]);
	p.fixture(p.rect(1.2, 17.2, 3.4, 18.2));
	p.space("luggage", "service", "Luggage", [[0, 19.8], [7, 19.8], [7, 24.2], [0, 24.2]]);
	p.door([7, 20.8], [7, 21.7], [-1, 0]);
	p.fixture(p.rect(0.3, 20.2, 1.2, 23.8), p.rect(2.4, 23, 5.6, 23.9));
	p.space("breakfast", "other", "Breakfast", [[0, 24.2], [16, 24.2], [16, 28], [13, 31], [3, 31], [0, 28]], [8, 27.4]);
	p.gap([7.2, 24.2], [8.8, 24.2]);
	p.window([5.5, 31], [10.5, 31]);
	p.window([0, 25], [0, 27.3]);
	p.window([16, 25], [16, 27.3]);
	for (const [cx, cy] of [[3.2, 26.2], [6.4, 26.2], [9.6, 26.2], [12.8, 26.2], [5, 29], [8, 29], [11, 29]] as Pt[]) p.oval(cx, cy, 0.55, 0.55);

	const types: Beds[] = ["KING", "KING", "KING", "QNQN", "KING"];
	northRooms(p, ["101", "102", "103", "104", "105"], types);
	eastSuite(p, "106");
	p.stdRoom("107", 28.6, 9, BAY, 7, "N", { flip: true, beds: 2 });
	p.stdRoom("108", 24.2, 9, BAY, 7, "N", { flip: false, beds: 1 });
	p.space("housekeeping", "service", "Linen", [[19.8, 9], [24.2, 9], [24.2, 16], [19.8, 16]]);
	p.door([20.3, 9], [21.3, 9], [0, 1]);
	p.fixture(p.rect(20.1, 12.2, 21, 15.7), p.rect(23, 10.4, 23.9, 15.7));
	return p;
}

// ── Floor 2: L-shaped, with corner suites ──
function floor2(): Plan {
	const p = demoFloor(2, "Floor 2");
	upperCorridor(p);
	core(p);
	northRooms(p, ["201", "202", "203", "204", "205"], ["KING", "QNQN", "KING", "QNQN", "KING"]);
	eastSuite(p, "206");
	southRooms(p, ["207", "208", "209"], ["KING", "KING", "QNQN"]);
	southSuite(p, "210");
	westRooms(p, ["211", "212", "213"], ["KING", "QNQN", "KING"]);
	cornerSuite(p, "214");
	return p;
}

// ── Floor 3: the same outline, a different room mix ──
function floor3(): Plan {
	const p = demoFloor(3, "Floor 3");
	upperCorridor(p);
	core(p);
	northRooms(p, ["301", "302", "303", "304", "305"], ["KING", "QNQN", "KING", "KING", "QNQN"]);
	eastSuite(p, "306");
	p.stdRoom("307", 28.6, 9, BAY, 7, "N", { flip: true, beds: 1 });
	p.stdRoom("308", 19.8, 9, 2 * BAY, 7, "N", { flip: true, beds: 2 }); // two bays: a family suite
	// the south end is split into two studios, each with one angled corner
	p.room("309", [[8, 24.2], [16, 24.2], [16, 28], [13, 31], [8, 31]], [11.2, 27]);
	p.door([8.95, 24.2], [8.1, 24.2], [0, 1]);
	p.bath(13.3, 24.2, 16, 26.9, [13.3, 25.2], [13.3, 26.1]);
	p.bed(8.15, 28.6, 10.25, 30.85, "S");
	p.window([16, 27], [16, 27.9]);
	p.window([15.1, 28.9], [13.9, 30.1]);
	p.window([10.6, 31], [12.6, 31]);
	p.room("310", [[0, 24.2], [8, 24.2], [8, 31], [3, 31], [0, 28]], [4.8, 27]);
	p.door([7.05, 24.2], [7.9, 24.2], [0, 1]);
	p.bath(0, 24.2, 2.7, 26.9, [2.7, 25.2], [2.7, 26.1]);
	p.bed(5.75, 28.6, 7.85, 30.85, "S");
	p.window([0, 27], [0, 27.9]);
	p.window([0.9, 28.9], [2.1, 30.1]);
	p.window([3.4, 31], [5.4, 31]);
	westRooms(p, ["311", "312", "313"], ["KING", "KING", "QNQN"]);
	cornerSuite(p, "314");
	return p;
}

// ── Floor 4: connecting and accessible rooms ──
function floor4(): Plan {
	const p = demoFloor(4, "Floor 4");
	upperCorridor(p, 34.5);
	core(p);
	// four wide bays on the north side: two accessible kings by the lifts, then a connecting pair
	p.stdRoom("401", 11, 0, 5.5, 7, "S", { flip: false, wide: true });
	p.stdRoom("402", 16.5, 0, 5.5, 7, "S", { flip: true, wide: true });
	p.stdRoom("403", 22, 0, 5.5, 7, "S", { flip: true, beds: 2 });
	p.stdRoom("404", 27.5, 0, 5.5, 7, "S", { flip: false, beds: 2 });
	p.door([27.5, 0.6], [27.5, 1.45], [1, 0]); // connecting door 403 ⇄ 404
	// the east end is split in two; the corridor runs 1.5 m further to reach both doors
	p.room("405", [[33, 0], [37, 0], [40, 3], [40, 8], [34.5, 8], [34.5, 7], [33, 7]], [37.4, 5.3]);
	p.door([33.3, 7], [34.2, 7], [0, -1]);
	p.bath(33, 0, 35.7, 2.6, [34.2, 2.6], [35.1, 2.6]);
	p.bed(37.75, 5.7, 39.85, 7.85, "E");
	p.window([40, 4], [40, 5.4]);
	p.window([38, 1], [39.2, 2.2]);
	p.window([35.9, 0], [36.9, 0]);
	p.room("406", [[33, 9], [34.5, 9], [34.5, 8], [40, 8], [40, 13], [37, 16], [33, 16]], [37.4, 10.7]);
	p.door([33.3, 9], [34.2, 9], [0, 1]);
	p.bath(33, 13.4, 35.7, 16, [34.2, 13.4], [35.1, 13.4]);
	p.bed(37.75, 8.15, 39.85, 10.3, "E");
	p.window([40, 10.6], [40, 12]);
	p.window([39.2, 13.8], [38, 15]);
	p.window([35.9, 16], [36.9, 16]);
	southRooms(p, ["407", "408", "409"], ["KING", "QNQC", "QNQC"]);
	p.door([24.2, 15.1], [24.2, 14.25], [1, 0]); // connecting door 408 ⇄ 409
	southSuite(p, "410");
	westRooms(p, ["411", "412", "413"], ["QNQC", "QNQC", "KING"]);
	p.door([0.6, 19.8], [1.45, 19.8], [0, 1]); // connecting door 411 ⇄ 412
	cornerSuite(p, "414");
	return p;
}

// ── Floor 5: set back behind a roof terrace, large irregular suites ──
function floor5(): Plan {
	const outline: Pt[] = [[5.5, 2.5], [33.5, 2.5], [36, 5], [36, 13.5], [33.5, 16], [16, 16], [16, 25], [14, 27], [5, 27], [2.5, 24.5], [2.5, 5.5]];
	const p = demoFloor(5, "Floor 5", outline);
	p.ghost.push([...OUTLINE, OUTLINE[0]!]);
	p.notes.push({ text: "ROOF TERRACE", at: [20, 1.6] });
	p.space("corridor", "corridor", "Corridor", [[7, 7], [30, 7], [30, 9], [9, 9], [9, 22], [7, 22]], [20, 8]);
	core(p, { serviceB: null });

	p.stdRoom("501", 14, 2.5, 8, 4.5, "S", { shallow: true });
	p.stdRoom("502", 22, 2.5, 8, 4.5, "S", { shallow: true, flip: true });
	// penthouse: the whole east end, wrapping round to the south side
	p.room("503", [[30, 2.5], [33.5, 2.5], [36, 5], [36, 13.5], [33.5, 16], [26, 16], [26, 9], [30, 9]], [33, 9.6]);
	p.door([30, 7.5], [30, 8.5], [1, 0]);
	p.bath(26, 13.3, 28.7, 16, [28.7, 14.2], [28.7, 15.1]);
	p.bath(30, 2.5, 32.4, 4.7, [31, 4.7], [31.9, 4.7]);
	p.bed(26.15, 9.8, 28.3, 11.95, "W");
	p.fixture(p.rect(33.2, 6, 35.6, 6.9), p.rect(32.9, 7.5, 33.8, 9.6));
	p.oval(34.6, 8.6, 0.6, 0.6);
	p.window([36, 6], [36, 8.4]);
	p.window([36, 10], [36, 12.5]);
	p.window([34.2, 3.2], [35.3, 4.3]);
	p.window([35.3, 14.2], [34.2, 15.3]);
	p.window([29.5, 16], [32.5, 16]);
	p.stdRoom("504", 19.8, 9, 6.2, 7, "N", { flip: false });
	p.stdRoom("505", 9, 19.8, 7, 4.4, "W", { flip: false }); // studio beside stair B
	// penthouse: the south end, wrapping round the end of the corridor
	p.room("506", [[2.5, 19], [7, 19], [7, 22], [9, 22], [9, 24.2], [16, 24.2], [16, 25], [14, 27], [5, 27], [2.5, 24.5]], [4.75, 22.5]);
	p.door([7.5, 22], [8.5, 22], [0, 1]);
	p.bath(9, 24.2, 11.5, 26.7, [9, 25], [9, 25.9]);
	p.bed(11.9, 24.35, 14, 26.5, "N");
	p.fixture(p.rect(2.8, 19.3, 3.7, 21.6), p.rect(5.6, 25.2, 8.2, 26.1));
	p.window([7, 27], [12, 27]);
	p.window([2.5, 20.6], [2.5, 23.4]);
	p.window([3.1, 25.1], [4.4, 26.4]);
	p.window([15.4, 25.6], [14.6, 26.4]);
	p.stdRoom("507", 2.5, 14, 4.5, 5, "E", { shallow: true });
	// corner suite: wraps the outer corner
	p.room("508", [[5.5, 2.5], [14, 2.5], [14, 7], [7, 7], [7, 14], [2.5, 14], [2.5, 5.5]], [9.6, 4.75]);
	p.door([7, 9.4], [7, 10.3], [-1, 0]);
	p.bath(11.5, 4.6, 14, 7, [11.5, 5.2], [11.5, 6.1]);
	p.bed(2.65, 11.6, 4.8, 13.85, "S");
	p.fixture(p.rect(2.9, 6.6, 3.8, 9.2));
	p.window([7, 2.5], [11, 2.5]);
	p.window([2.5, 7], [2.5, 10]);
	p.window([3.2, 4.8], [4.8, 3.2]);
	return p;
}

// ════════════════════════════════════ Harbor Inn ════════════════════════════════════
// One floor: six rooms along a gallery, a lobby with an angled entrance at the west end.
function harborInn(): Plan {
	const outline: Pt[] = [[0, 0], [38, 0], [38, 14], [4, 14], [0, 10]];
	const p = new Plan("harbor-inn", "Harbor Inn", 1, "Ground floor", [38, 14], outline);
	p.space("lobby", "lobby", "Lobby", [[0, 0], [8, 0], [8, 14], [4, 14], [0, 10]], [4, 5.5]);
	p.space("corridor", "corridor", "Gallery", [[8, 8], [38, 8], [38, 10], [8, 10]], [23, 9]);
	p.door([1.3, 11.3], [2, 12], [0.7071, -0.7071]);
	p.door([2.7, 12.7], [2, 12], [0.7071, -0.7071]);
	p.window([0, 2], [0, 7]);
	p.window([2, 0], [6, 0]);
	p.fixture([[4.6, 1], [7.4, 1], [7.4, 4.2], [6.5, 4.2], [6.5, 1.9], [4.6, 1.9], [4.6, 1]], p.rect(0.8, 3, 1.7, 6), p.rect(2.4, 4, 3.3, 5));
	for (let i = 0; i < 6; i++) p.stdRoom(String(101 + i), 8 + i * 5, 0, 5, 8, "S", { flip: i % 2 === 1, beds: i % 3 === 1 ? 2 : 1 });
	p.space("breakfast", "other", "Breakfast", [[8, 10], [18, 10], [18, 14], [8, 14]]);
	p.gap([9, 10], [11, 10]);
	p.window([10.5, 14], [15.5, 14]);
	for (const cx of [10.5, 13, 15.5]) p.oval(cx, 12.2, 0.55, 0.55);
	p.space("laundry", "service", "Laundry", [[18, 10], [25, 10], [25, 14], [18, 14]]);
	p.door([19, 10], [19.9, 10], [0, 1]);
	p.fixture(p.rect(21.4, 13, 22.3, 13.8), p.rect(22.6, 13, 23.5, 13.8), p.rect(23.8, 13, 24.7, 13.8));
	p.space("workshop", "service", "Workshop", [[25, 10], [32, 10], [32, 14], [25, 14]]);
	p.door([26, 10], [26.9, 10], [0, 1]);
	p.fixture(p.rect(28, 13.1, 31.6, 13.8));
	p.space("store", "service", "Store", [[32, 10], [38, 10], [38, 14], [32, 14]]);
	p.door([33, 10], [33.9, 10], [0, 1]);
	p.door([38, 8.5], [38, 9.5], [-1, 0]); // gallery exit at the east end
	return p;
}

// ════════════════════════════════════ write ════════════════════════════════════
const here = import.meta.dirname;
const plans: Array<[string, Plan]> = [
	["demo-hotel/floor-1.svg", floor1()],
	["demo-hotel/floor-2.svg", floor2()],
	["demo-hotel/floor-3.svg", floor3()],
	["demo-hotel/floor-4.svg", floor4()],
	["demo-hotel/floor-5.svg", floor5()],
	["harbor-inn/floor-1.svg", harborInn()],
];
for (const [file, plan] of plans) {
	const target = path.join(here, file);
	mkdirSync(path.dirname(target), { recursive: true });
	writeFileSync(target, plan.svg());
	console.log(`${file}: ${plan.spaces.filter((s) => s.kind === "guestroom").length} rooms, ${plan.spaces.length} spaces`);
}
