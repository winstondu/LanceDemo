import { describe, expect, it } from "vitest";
import type { PlanSpace, Point, Polygon } from "../src/index";
import {
  clampTransform,
  distanceToPolygon,
  fitTransform,
  hitTest,
  interiorPoint,
  planToScreen,
  pointInPolygon,
  polygonArea,
  polygonCentroid,
  polygonToPath,
  screenToPlan,
  snapDistanceInPlan,
  zoomAt,
} from "../src/index";

const square: Polygon = [[0, 0], [100, 0], [100, 100], [0, 100]];
const lShape: Polygon = [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]];
const angled: Polygon = [[200, 0], [300, 0], [340, 60], [300, 120], [200, 120]];

function space(id: string, polygon: Polygon, roomId: string | null = id, kind: PlanSpace["kind"] = "guestroom"): PlanSpace {
  const [labelX, labelY] = interiorPoint(polygon);
  return { id, roomId, kind, label: id, polygon, labelX, labelY };
}

describe("polygons", () => {
  it("tests points against straight-sided shapes, including concave and angled ones", () => {
    expect(pointInPolygon([50, 50], square)).toBe(true);
    expect(pointInPolygon([100, 50], square)).toBe(true); // on the edge
    expect(pointInPolygon([101, 50], square)).toBe(false);
    expect(pointInPolygon([20, 80], lShape)).toBe(true);
    expect(pointInPolygon([70, 70], lShape)).toBe(false); // the notch
    expect(pointInPolygon([325, 60], angled)).toBe(true);
    expect(pointInPolygon([330, 20], angled)).toBe(false); // beyond the slanted wall
  });
  it("measures area, centroid and distance", () => {
    expect(polygonArea(square)).toBe(10_000);
    expect(polygonArea([...square].reverse())).toBe(10_000);
    expect(polygonCentroid(square)).toEqual([50, 50]);
    expect(distanceToPolygon([50, 50], square)).toBe(0);
    expect(distanceToPolygon([110, 50], square)).toBeCloseTo(10);
    expect(distanceToPolygon([103, 104], square)).toBeCloseTo(5);
  });
  it("finds a point inside even when the centroid is not", () => {
    const u: Polygon = [[0, 0], [20, 0], [20, 80], [80, 80], [80, 0], [100, 0], [100, 100], [0, 100]];
    expect(pointInPolygon(polygonCentroid(u), u)).toBe(false);
    expect(pointInPolygon(interiorPoint(u), u)).toBe(true);
    expect(pointInPolygon(interiorPoint(lShape), lShape)).toBe(true);
  });
  it("serialises to path data", () => {
    expect(polygonToPath([[0, 0], [10, 0], [10, 5.555]])).toBe("M0 0 L10 0 L10 5.56 Z");
  });
});

describe("hitTest", () => {
  const spaces = [
    space("101", square),
    space("102", [[104, 0], [200, 0], [200, 100], [104, 100]]), // 4-unit wall between 101 and 102
    space("103", angled),
    space("corridor", [[0, 104], [340, 124], [340, 160], [0, 160]], null, "corridor"),
  ];
  it("selects the room the point is in, and only that room", () => {
    for (const s of spaces.filter((x) => x.roomId)) {
      expect(hitTest(spaces, [s.labelX, s.labelY])?.space.id).toBe(s.id);
    }
    expect(hitTest(spaces, [325, 60])?.space.id).toBe("103");
  });
  it("selects nothing in a corridor or in empty space", () => {
    expect(hitTest(spaces, [50, 140], { snapDistance: 50 })).toBeNull();
    expect(hitTest(spaces, [600, 600], { snapDistance: 10 })).toBeNull();
    expect(hitTest(spaces, [102, 50])).toBeNull(); // on the wall, no snapping asked for
  });
  it("snaps a near miss on a wall to the closest room", () => {
    expect(hitTest(spaces, [101, 50], { snapDistance: 6 })).toMatchObject({ space: { id: "101" }, snapped: true });
    expect(hitTest(spaces, [103.5, 50], { snapDistance: 6 })?.space.id).toBe("102");
    expect(hitTest(spaces, [322, 20], { snapDistance: 12 })?.space.id).toBe("103"); // just outside the slanted wall
    expect(hitTest(spaces, [322, 20], { snapDistance: 2 })).toBeNull();
  });
  it("prefers the smaller space when two overlap", () => {
    const nested = [space("suite", [[0, 0], [200, 0], [200, 200], [0, 200]]), space("closet", [[10, 10], [30, 10], [30, 30], [10, 30]])];
    expect(hitTest(nested, [20, 20])?.space.id).toBe("closet");
    expect(hitTest(nested, [100, 100])?.space.id).toBe("suite");
  });
  it("can target other spaces", () => {
    expect(hitTest(spaces, [50, 140], { isTarget: (s) => s.kind === "corridor" })?.space.id).toBe("corridor");
  });
});

describe("view transforms", () => {
  it("round-trips screen and plan coordinates", () => {
    const t = { scale: 2.5, tx: -40, ty: 12 };
    const p: Point = [123.4, 56.7];
    const back = screenToPlan(planToScreen(p, t), t);
    expect(back[0]).toBeCloseTo(p[0]);
    expect(back[1]).toBeCloseTo(p[1]);
    expect(snapDistanceInPlan(10, t)).toBe(4);
  });
  it("fits a plan into the viewport, centred", () => {
    const t = fitTransform(1000, 500, 400, 600, 20);
    expect(t.scale).toBeCloseTo(0.36);
    expect(planToScreen([500, 250], t)).toEqual([200, 300]);
  });
  it("zooms around a focus point and clamps the scale", () => {
    const t = fitTransform(1000, 500, 400, 600);
    const focus: Point = [300, 320];
    const anchored = screenToPlan(focus, t);
    const zoomed = zoomAt(t, focus, 3, { min: 0.2, max: 8 });
    const after = planToScreen(anchored, zoomed);
    expect(after[0]).toBeCloseTo(focus[0]);
    expect(after[1]).toBeCloseTo(focus[1]);
    expect(zoomAt(t, focus, 1000, { min: 0.2, max: 8 }).scale).toBe(8);
    expect(zoomAt(t, focus, 0.0001, { min: 0.2, max: 8 }).scale).toBe(0.2);
  });
  it("hit tests the same room at several zoom levels", () => {
    const spaces = [space("101", square), space("103", angled)];
    for (const scale of [0.3, 1, 2.75, 6]) {
      const t = zoomAt(fitTransform(340, 120, 390, 500), [195, 250], scale, { min: 0.05, max: 20 });
      for (const s of spaces) {
        const screen = planToScreen([s.labelX, s.labelY], t);
        expect(hitTest(spaces, screenToPlan(screen, t), { snapDistance: snapDistanceInPlan(8, t) })?.space.id).toBe(s.id);
      }
    }
  });
  it("keeps the plan in sight", () => {
    const far = clampTransform({ scale: 2, tx: 5000, ty: -5000 }, 1000, 500, 400, 600);
    expect(far.tx).toBe(320);
    expect(far.ty).toBe(80 - 1000);
    const small = clampTransform({ scale: 0.1, tx: -50, ty: 900 }, 1000, 500, 400, 600);
    expect(small).toEqual({ scale: 0.1, tx: 0, ty: 550 });
  });
});
