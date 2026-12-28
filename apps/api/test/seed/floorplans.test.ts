/**
 * Floor plans: the import script's rules, and the imported geometry of the mock hotels.
 * The import core is pure, so it runs here exactly as it does in `npx tsx floorplans/import.ts`.
 */
import {
	FloorPlanImportSchema,
	fitTransform,
	hitTest,
	planToScreen,
	pointInPolygon,
	polygonArea,
	polygonBounds,
	screenToPlan,
	snapDistanceInPlan,
	zoomAt,
	type PlanSpace,
	type Point,
} from "@lance/shared";
import { describe, expect, it } from "vitest";
import manifest from "../../../../floorplans/manifest.json";
import { buildImport } from "../../../../floorplans/lib/build";
import { FloorPlanImportError, importFloorSvg, parseXml, polygonsOverlap } from "../../../../floorplans/lib/svg-import";
import floor1 from "../../../../floorplans/demo-hotel/floor-1.svg?raw";
import floor2 from "../../../../floorplans/demo-hotel/floor-2.svg?raw";
import floor3 from "../../../../floorplans/demo-hotel/floor-3.svg?raw";
import floor4 from "../../../../floorplans/demo-hotel/floor-4.svg?raw";
import floor5 from "../../../../floorplans/demo-hotel/floor-5.svg?raw";
import harbor1 from "../../../../floorplans/harbor-inn/floor-1.svg?raw";
import { floorPlanImport, seedData } from "../../src/seed";
import { DEMO_HOTEL_ID } from "../../src/seed/hotel";

const sources: Record<string, string> = {
	"demo-hotel/floor-1.svg": floor1,
	"demo-hotel/floor-2.svg": floor2,
	"demo-hotel/floor-3.svg": floor3,
	"demo-hotel/floor-4.svg": floor4,
	"demo-hotel/floor-5.svg": floor5,
	"harbor-inn/floor-1.svg": harbor1,
};

/** A small valid plan to break in each test. */
const svg = (inner: string, attrs = 'viewBox="0 0 100 60" data-floor="2"') => `<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>
  <style>.a > .b { fill: red; }</style>
  <polygon id="outline" points="0,0 100,0 100,60 0,60"/>
  ${inner}
</svg>`;
const ROOM_201 = '<polygon id="room-201" points="0,0 40,0 40,25 0,25"/>';
const ROOM_202 = '<rect id="room-202" x="40" y="0" width="40" height="25"/>';
const problemsOf = (source: string, expectedRooms?: string[]) => {
	try {
		importFloorSvg(source, { source: "test.svg", expectedRooms });
	} catch (error) {
		if (error instanceof FloorPlanImportError) return error.problems;
		throw error;
	}
	return [];
};

describe("the import script", () => {
	it("turns shapes into rooms, other spaces and decor", () => {
		const { floor, warnings } = importFloorSvg(
			svg(`${ROOM_201}${ROOM_202}
			<path id="room-203" data-label-x="90" data-label-y="40" d="M80 0 H100 V60 L60 60 l0 -35 h20 Z"/>
			<polygon data-kind="corridor" data-label="Corridor" points="0,25 60,25 60,35 0,35"/>
			<g id="decor">
				<path class="wall" stroke-width="1.5" d="M0 25 L40 25"/>
				<line class="door" x1="5" y1="25" x2="5" y2="30"/>
				<circle class="fixture" cx="10" cy="10" r="2"/>
				<rect class="fixture" data-fill="true" x="1" y="1" width="3" height="2"/>
				<text class="label" x="50" y="50"> Roof  terrace </text>
			</g>
			<g id="annotations"><text x="1" y="1">201</text><rect id="room-999" x="0" y="0" width="5" height="5"/></g>`),
			{ source: "test.svg", expectedRooms: ["201", "202", "203"] },
		);
		expect(warnings).toEqual([]);
		expect(floor).toMatchObject({ number: 2, name: "Floor 2", width: 100, height: 60 });
		expect(floor.spaces.map((s) => `${s.kind}:${s.label}:${s.roomNumber}`)).toEqual(["guestroom:201:201", "guestroom:202:202", "guestroom:203:203", "corridor:Corridor:null"]);
		// relative and absolute path commands, closed with Z, last point not repeated
		expect(floor.spaces[2]!.polygon).toEqual([[80, 0], [100, 0], [100, 60], [60, 60], [60, 25], [80, 25]]);
		expect([floor.spaces[2]!.labelX, floor.spaces[2]!.labelY]).toEqual([90, 40]);
		// a label point is chosen inside the room when the drawing gives none
		for (const s of floor.spaces) expect(pointInPolygon([s.labelX, s.labelY], s.polygon)).toBe(true);
		expect(floor.decor.map((d) => d.kind)).toEqual(["outline", "wall", "door", "fixture", "fixture", "label"]);
		expect(floor.decor[1]).toEqual({ kind: "wall", d: "M0 25 L40 25", strokeWidth: 1.5 });
		expect(floor.decor[2]!.d).toBe("M5 25 L5 30");
		expect(floor.decor[4]!.fill).toBe(true);
		expect(floor.decor[5]).toMatchObject({ kind: "label", text: "Roof terrace", x: 50, y: 50 });
	});

	it("rejects a missing room and an unexpected one", () => {
		const problems = problemsOf(svg(ROOM_201 + '<rect id="room-209" x="40" y="0" width="10" height="10"/>'), ["201", "202"]);
		expect(problems).toContain("missing room: 202");
		expect(problems).toContain("unexpected room (not in the manifest): 209");
	});

	it("rejects a duplicate room", () => {
		expect(problemsOf(svg(ROOM_201 + '<rect id="room-201" x="50" y="0" width="10" height="10"/>'))).toContain('room 201 is drawn 2 times (duplicate id "room-201")');
	});

	it("rejects rooms that are not closed, straight-sided shapes", () => {
		expect(problemsOf(svg('<polyline id="room-201" points="0,0 40,0 40,25 0,25"/>'))[0]).toMatch(/room 201 is not closed/);
		expect(problemsOf(svg('<path id="room-201" d="M0 0 L40 0 L40 25 L0 25"/>'))[0]).toMatch(/room 201 is not closed/);
		expect(problemsOf(svg('<path id="room-201" d="M0 0 L40 0 Q45 12 40 25 L0 25 Z"/>'))[0]).toMatch(/room 201 uses a curve/);
		expect(problemsOf(svg('<circle id="room-201" cx="20" cy="20" r="10"/>'))[0]).toMatch(/room 201 is a curve/);
		expect(problemsOf(svg('<rect id="room-201" x="0" y="0" width="40" height="25" rx="4"/>'))[0]).toMatch(/rounded corners/);
		expect(problemsOf(svg('<polygon id="room-201" points="0,0 40,0"/>'))[0]).toMatch(/room 201 has no area/);
		expect(problemsOf(svg('<polygon id="room-201" points="0,0 40,25 40,0 0,25"/>'))[0]).toMatch(/room 201 crosses itself/);
		expect(problemsOf(svg('<path id="room-201" d="M0 0 L10 0 L10 10 Z M20 20 L30 20 L30 30 Z"/>'))[0]).toMatch(/more than one outline/);
		// a path that returns to its start is closed even without Z
		expect(problemsOf(svg('<path id="room-201" d="M0 0 L40 0 L40 25 L0 25 L0 0"/>'))).toEqual([]);
	});

	it("rejects shapes outside the building, bad labels, transforms and a missing outline", () => {
		expect(problemsOf(svg('<polygon id="room-201" points="60,40 120,40 120,60 60,60"/>'))[0]).toMatch(/room 201 lies outside the building outline \(near 120, 40\)/);
		expect(problemsOf(svg('<polygon data-kind="stairs" data-label="Stairs" points="90,50 100,50 100,70 90,70"/>' + ROOM_201))[0]).toMatch(/space "Stairs" lies outside/);
		expect(problemsOf(svg('<polygon id="room-201" data-label-x="90" data-label-y="50" points="0,0 40,0 40,25 0,25"/>'))[0]).toMatch(/label point \(90, 50\) outside the room/);
		expect(problemsOf(svg(`<g transform="translate(5 5)">${ROOM_201}</g>`))[0]).toMatch(/room 201 has a transform/);
		expect(problemsOf(svg('<polygon id="room-201" data-kind="lobby" points="0,0 40,0 40,25 0,25"/>'))[0]).toMatch(/ids starting with "room-" are guest rooms/);
		expect(problemsOf(svg('<polygon data-kind="ballroom" points="0,0 40,0 40,25 0,25"/>' + ROOM_201))[0]).toMatch(/unknown data-kind "ballroom"/);
		expect(problemsOf(`<svg viewBox="0 0 10 10" data-floor="1">${ROOM_201}</svg>`)).toContain('there is no building outline (a closed shape with id="outline")');
		expect(problemsOf(svg("")).join()).toMatch(/there are no rooms/);
		expect(problemsOf(svg(ROOM_201, 'viewBox="5 5 100 60" data-floor="1"'))[0]).toMatch(/viewBox must start at 0 0/);
		expect(problemsOf(svg(ROOM_201, 'viewBox="0 0 100 60"'))[0]).toMatch(/floor number is missing/);
		expect(problemsOf("<svg><g></svg>")[0]).toMatch(/not readable as SVG/);
		// every problem of a file is reported at once
		expect(problemsOf(svg('<polyline id="room-201" points="0,0 40,0"/><circle id="room-202" r="3"/>'), ["201", "202", "203"])).toHaveLength(3);
	});

	it("warns about overlapping spaces but not about shared walls", () => {
		const { warnings } = importFloorSvg(svg(ROOM_201 + '<rect id="room-202" x="30" y="10" width="40" height="25"/>' + '<rect id="room-203" x="70" y="10" width="30" height="25"/>'), { source: "test.svg" });
		expect(warnings).toEqual(["test.svg: room 201 overlaps room 202"]);
		expect(polygonsOverlap([[0, 0], [10, 0], [10, 10], [0, 10]], [[10, 0], [20, 0], [20, 10], [10, 10]])).toBe(false); // a shared wall
		expect(polygonsOverlap([[0, 4], [30, 4], [30, 6], [0, 6]], [[14, 0], [16, 0], [16, 10], [14, 10]], 0.5)).toBe(true); // a cross: no corner inside
		expect(polygonsOverlap([[0, 0], [30, 0], [30, 30], [0, 30]], [[10, 10], [20, 10], [20, 20], [10, 20]])).toBe(true); // one inside the other
	});

	it("reads the XML that drawing tools write", () => {
		const root = parseXml(`<?xml version="1.0"?><!DOCTYPE svg><svg a='1' b="x &amp; y"><!-- <g> --><g id="q"><path d="M0 0"/></g><text>A &lt; B<![CDATA[ <raw> ]]></text></svg>`);
		const element = root.children[0]!;
		expect(element.attrs).toEqual({ a: "1", b: "x & y" });
		expect(element.children.map((c) => c.name)).toEqual(["g", "text"]);
		expect(element.children[1]!.text).toBe("A < B <raw> ");
		expect(() => parseXml("<svg><g></svg>")).toThrow(/Mismatched/);
	});
});

describe("the mock hotels' floor plans", () => {
	const generated = floorPlanImport();

	it("the generated file is exactly what the SVG sources produce", () => {
		const fresh = buildImport(manifest, (file) => sources[file] ?? "");
		expect(FloorPlanImportSchema.parse(fresh)).toEqual(generated);
		expect(fresh.warnings).toEqual([]); // no overlapping rooms
	});

	it("draws 58 rooms on five floors, and a second hotel on one", () => {
		const demo = generated.properties.find((p) => p.key === "demo-hotel")!;
		expect(demo.floors.map((f) => f.spaces.filter((s) => s.kind === "guestroom").length)).toEqual([8, 14, 14, 14, 8]);
		expect(generated.properties.find((p) => p.key === "harbor-inn")!.floors).toHaveLength(1);
		for (const floor of demo.floors) {
			const kinds = new Set(floor.spaces.map((s) => s.kind));
			for (const kind of ["corridor", "stairs", "elevator", "service"] as const) expect(kinds.has(kind), `floor ${floor.number} has ${kind}`).toBe(true);
			const decor = new Set(floor.decor.map((d) => d.kind));
			for (const kind of ["outline", "wall", "door", "window", "fixture", "stairs"] as const) expect(decor.has(kind), `floor ${floor.number} draws ${kind}`).toBe(true);
			expect(floor.spaces.filter((s) => s.kind === "stairs")).toHaveLength(2);
		}
		expect(demo.floors[0]!.spaces.some((s) => s.kind === "lobby")).toBe(true);
		expect(demo.floors[0]!.spaces.filter((s) => s.kind === "office").length).toBeGreaterThan(0);
	});

	it("has angled and irregular rooms, and a set-back top floor", () => {
		const demo = generated.properties.find((p) => p.key === "demo-hotel")!;
		const angled = (s: { polygon: Point[] }) => s.polygon.some((p, i) => {
			const q = s.polygon[(i + 1) % s.polygon.length]!;
			return p[0] !== q[0] && p[1] !== q[1];
		});
		const rooms = demo.floors.flatMap((f) => f.spaces.filter((s) => s.kind === "guestroom"));
		expect(rooms.filter(angled).map((s) => s.roomNumber)).toEqual(["106", "206", "210", "214", "306", "309", "310", "314", "405", "406", "410", "414", "503", "506", "508"]);
		expect(rooms.filter((s) => s.polygon.length > 4).length).toBeGreaterThanOrEqual(15);
		// floors 2–4 share one outline; floor 5 sits inside it
		const extent = (n: number) => {
			const all = demo.floors[n - 1]!.spaces.flatMap((s) => s.polygon);
			return polygonBounds(all);
		};
		expect(extent(2)).toEqual(extent(3));
		expect(extent(3)).toEqual(extent(4));
		expect(extent(5).minX).toBeGreaterThan(extent(4).minX);
		expect(extent(5).maxX).toBeLessThan(extent(4).maxX);
		// the largest suites are on the top floor
		const mean = (n: number) => {
			const list = demo.floors[n - 1]!.spaces.filter((s) => s.kind === "guestroom");
			return list.reduce((sum, s) => sum + polygonArea(s.polygon), 0) / list.length;
		};
		expect(mean(5)).toBeGreaterThan(mean(2));
	});

	it("a tap inside any room selects that room and only that room, at several zoom levels", () => {
		const data = seedData(0);
		const planById = new Map(data.floorPlans.map((p) => [p.id, p]));
		let checked = 0;
		for (const plan of data.floorPlans) {
			const spaces: PlanSpace[] = data.planSpaces.filter((s) => s.planId === plan.id).map((s) => ({ id: s.id, roomId: s.roomId ?? null, kind: s.kind, label: s.label, polygon: s.polygonJson, labelX: s.labelX, labelY: s.labelY }));
			const fit = fitTransform(plan.width, plan.height, 390, 420, 12);
			const views = [fit, zoomAt(fit, [195, 210], 2.5, { min: 0.1, max: 20 }), zoomAt(fit, [40, 380], 6, { min: 0.1, max: 20 }), zoomAt(fit, [300, 100], 0.5, { min: 0.1, max: 20 })];
			for (const space of spaces.filter((s) => s.roomId !== null)) {
				// the label point, and a grid of points strictly inside the shape (2 units from any wall)
				const b = polygonBounds(space.polygon);
				const inside: Point[] = [[space.labelX, space.labelY]];
				for (let x = b.minX + 2; x < b.maxX; x += 6) for (let y = b.minY + 2; y < b.maxY; y += 6) if (deepInside([x, y], space.polygon, 2)) inside.push([x, y]);
				expect(inside.length, `room ${space.label} has interior points`).toBeGreaterThan(8);
				for (const point of inside) {
					for (const view of views) {
						// the screen position a finger would touch, converted back as the map does
						const tapped = screenToPlan(planToScreen(point, view), view);
						const hit = hitTest(spaces, tapped, { snapDistance: snapDistanceInPlan(8, view) });
						if (hit?.space.id !== space.id || hit.snapped) throw new Error(`Tap at ${point} on ${planById.get(plan.id)!.floorId} selected ${hit?.space.label ?? "nothing"}, not ${space.label}`);
						checked++;
					}
				}
			}
		}
		expect(checked).toBeGreaterThan(10_000);
	});

	it("corridors, stairs, lifts and the outside select nothing; a near miss snaps to the nearest room", () => {
		const data = seedData(0);
		const plan = data.floorPlans.find((p) => p.floorId === "floor_2")!;
		const spaces: PlanSpace[] = data.planSpaces.filter((s) => s.planId === plan.id).map((s) => ({ id: s.id, roomId: s.roomId ?? null, kind: s.kind, label: s.label, polygon: s.polygonJson, labelX: s.labelX, labelY: s.labelY }));
		for (const other of spaces.filter((s) => s.roomId === null)) {
			expect(hitTest(spaces, [other.labelX, other.labelY], { snapDistance: 30 }), other.label).toBeNull();
		}
		expect(hitTest(spaces, [5, 5], { snapDistance: 4 })).toBeNull(); // the margin outside the building
		expect(hitTest(spaces, [300, 300], { snapDistance: 4 })).toBeNull(); // the courtyard of the L
		// just outside the north wall of 203 (plan y = 20 is the wall): snaps to 203
		const r203 = spaces.find((s) => s.label === "203")!;
		const top = polygonBounds(r203.polygon);
		expect(hitTest(spaces, [(top.minX + top.maxX) / 2, top.minY - 3], { snapDistance: 4 })).toMatchObject({ snapped: true, space: { label: "203" } });
		// on the wall between two rooms the tap goes to one of them, never to both or neither
		expect(["203", "204"]).toContain(hitTest(spaces, [top.maxX, (top.minY + top.maxY) / 2])?.space.label);
	});

	it("every room of the seed is drawn once, labelled inside its shape, on its own floor", () => {
		const data = seedData(0);
		const rooms = data.rooms.filter((r) => r.propertyId === DEMO_HOTEL_ID);
		for (const room of rooms) {
			const spaces = data.planSpaces.filter((s) => s.roomId === room.id);
			expect(spaces, room.number).toHaveLength(1);
			const space = spaces[0]!;
			expect(space.label).toBe(room.number);
			expect(pointInPolygon([space.labelX, space.labelY], space.polygonJson)).toBe(true);
			expect(data.floorPlans.find((p) => p.id === space.planId)!.floorId).toBe(room.floorId);
			// room numbers start with their floor number
			expect(room.number[0]).toBe(String(data.floors.find((f) => f.id === room.floorId)!.number));
		}
		expect(new Set(data.planSpaces.map((s) => s.id)).size).toBe(data.planSpaces.length);
	});
});

function deepInside(point: Point, polygon: Point[], margin: number): boolean {
	if (!pointInPolygon(point, polygon)) return false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const [a, b] = [polygon[j]!, polygon[i]!];
		const dx = b[0] - a[0];
		const dy = b[1] - a[1];
		const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy)));
		if (Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy)) < margin) return false;
	}
	return true;
}
