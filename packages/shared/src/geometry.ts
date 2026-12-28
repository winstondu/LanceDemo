import type { PlanSpace, Point, Polygon } from "./entities";
import type { PlanSpaceKind } from "./enums";

/** Even-odd ray cast. Points exactly on an edge count as inside. */
export function pointInPolygon(point: Point, polygon: Polygon): boolean {
  const [px, py] = point;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!;
    const [xj, yj] = polygon[j]!;
    if (distanceToSegment(point, [xi, yi], [xj, yj]) < 1e-9) return true;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lengthSq));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** 0 when the point is inside; otherwise the distance to the nearest edge. */
export function distanceToPolygon(point: Point, polygon: Polygon): number {
  if (pointInPolygon(point, polygon)) return 0;
  let best = Infinity;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    best = Math.min(best, distanceToSegment(point, polygon[j]!, polygon[i]!));
  }
  return best;
}

/** Signed area (positive when the points run clockwise in y-down plan coordinates). */
export function signedArea(polygon: Polygon): number {
  let sum = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    sum += polygon[j]![0] * polygon[i]![1] - polygon[i]![0] * polygon[j]![1];
  }
  return sum / 2;
}
export function polygonArea(polygon: Polygon): number {
  return Math.abs(signedArea(polygon));
}

export function polygonBounds(polygon: Polygon): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of polygon) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

/** Area centroid. Falls back to the vertex average for degenerate polygons. */
export function polygonCentroid(polygon: Polygon): Point {
  const a = signedArea(polygon);
  if (Math.abs(a) < 1e-9) {
    const n = polygon.length;
    return [polygon.reduce((s, p) => s + p[0], 0) / n, polygon.reduce((s, p) => s + p[1], 0) / n];
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [x0, y0] = polygon[j]!;
    const [x1, y1] = polygon[i]!;
    const cross = x0 * y1 - x1 * y0;
    cx += (x0 + x1) * cross;
    cy += (y0 + y1) * cross;
  }
  return [cx / (6 * a), cy / (6 * a)];
}

/**
 * A point guaranteed to lie inside the polygon, near its visual middle: the centroid when it is
 * inside (convex and most L shapes), otherwise the middle of the widest horizontal span through
 * the centroid's y. Used for label placement and for "tap inside every room" tests.
 */
export function interiorPoint(polygon: Polygon): Point {
  const c = polygonCentroid(polygon);
  if (pointInPolygon(c, polygon)) return c;
  const { minY, maxY } = polygonBounds(polygon);
  for (const y of [c[1], (minY + maxY) / 2, minY + (maxY - minY) * 0.25, minY + (maxY - minY) * 0.75]) {
    const xs: number[] = [];
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [x0, y0] = polygon[j]!;
      const [x1, y1] = polygon[i]!;
      if (y0 > y !== y1 > y) xs.push(x0 + ((y - y0) * (x1 - x0)) / (y1 - y0));
    }
    xs.sort((p, q) => p - q);
    let best: Point | null = null;
    let width = 0;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1]! - xs[k]! > width) {
        width = xs[k + 1]! - xs[k]!;
        best = [(xs[k]! + xs[k + 1]!) / 2, y];
      }
    }
    if (best) return best;
  }
  return polygon[0]!;
}

/** SVG `points` attribute / path data for a polygon. */
export function polygonToPath(polygon: Polygon): string {
  return polygon.map(([x, y], i) => `${i === 0 ? "M" : "L"}${round(x)} ${round(y)}`).join(" ") + " Z";
}
const round = (n: number) => Math.round(n * 100) / 100;

// ───────────── hit testing ─────────────

export interface HitTestOptions {
  /**
   * Near-miss snapping distance in PLAN units. A tap that lands on a wall or gap (inside no space)
   * selects the closest room within this distance. Convert from screen pixels with
   * `snapDistanceInPlan(pixels, transform)`. Default 0 (no snapping).
   */
  snapDistance?: number;
  /** Which spaces can be hit. Default: spaces linked to a room (roomId !== null). */
  isTarget?: (space: PlanSpace) => boolean;
}
export interface HitResult {
  space: PlanSpace;
  /** True when the point was not inside the space and was snapped to it. */
  snapped: boolean;
  distance: number;
}

/**
 * Which room does a tap at `point` (plan coordinates) select?
 *  1. Inside a target space → that space (the smallest one if several overlap).
 *  2. Inside a non-target space (corridor, stairs, lobby …) → nothing. Corridors never snap to rooms.
 *  3. Otherwise (a wall, a gap, outside) → the nearest target within `snapDistance`, else nothing.
 */
export function hitTest(spaces: readonly PlanSpace[], point: Point, options: HitTestOptions = {}): HitResult | null {
  const isTarget = options.isTarget ?? ((s: PlanSpace) => s.roomId !== null);
  let inside: PlanSpace | null = null;
  let insideArea = Infinity;
  let insideNonTarget = false;
  for (const space of spaces) {
    if (!pointInPolygon(point, space.polygon)) continue;
    if (isTarget(space)) {
      const area = polygonArea(space.polygon);
      if (area < insideArea) {
        inside = space;
        insideArea = area;
      }
    } else {
      insideNonTarget = true;
    }
  }
  if (inside) return { space: inside, snapped: false, distance: 0 };
  if (insideNonTarget) return null;
  const snap = options.snapDistance ?? 0;
  if (snap <= 0) return null;
  let nearest: PlanSpace | null = null;
  let nearestDistance = Infinity;
  for (const space of spaces) {
    if (!isTarget(space)) continue;
    const d = distanceToPolygon(point, space.polygon);
    if (d < nearestDistance) {
      nearest = space;
      nearestDistance = d;
    }
  }
  return nearest && nearestDistance <= snap ? { space: nearest, snapped: true, distance: nearestDistance } : null;
}

export const NON_ROOM_KINDS: readonly PlanSpaceKind[] = ["corridor", "stairs", "elevator", "lobby", "service", "office", "other"];

// ───────────── view transforms ─────────────

/** screen = plan × scale + (tx, ty). Uniform scale, no rotation. */
export interface ViewTransform {
  scale: number;
  tx: number;
  ty: number;
}
export const IDENTITY_TRANSFORM: ViewTransform = { scale: 1, tx: 0, ty: 0 };

export function planToScreen(point: Point, t: ViewTransform): Point {
  return [point[0] * t.scale + t.tx, point[1] * t.scale + t.ty];
}
export function screenToPlan(point: Point, t: ViewTransform): Point {
  return [(point[0] - t.tx) / t.scale, (point[1] - t.ty) / t.scale];
}
export function snapDistanceInPlan(pixels: number, t: ViewTransform): number {
  return pixels / t.scale;
}

/** The transform that shows the whole plan, centred in the viewport with `padding` screen pixels around it. */
export function fitTransform(planWidth: number, planHeight: number, viewWidth: number, viewHeight: number, padding = 0): ViewTransform {
  const w = Math.max(1, viewWidth - 2 * padding);
  const h = Math.max(1, viewHeight - 2 * padding);
  const scale = Math.min(w / planWidth, h / planHeight);
  return { scale, tx: (viewWidth - planWidth * scale) / 2, ty: (viewHeight - planHeight * scale) / 2 };
}

/** Zoom by `factor` keeping the plan point under `focus` (screen coordinates) fixed. Scale is clamped. */
export function zoomAt(t: ViewTransform, focus: Point, factor: number, limits: { min: number; max: number }): ViewTransform {
  const scale = Math.max(limits.min, Math.min(limits.max, t.scale * factor));
  const applied = scale / t.scale;
  return { scale, tx: focus[0] - (focus[0] - t.tx) * applied, ty: focus[1] - (focus[1] - t.ty) * applied };
}

export function panBy(t: ViewTransform, dx: number, dy: number): ViewTransform {
  return { scale: t.scale, tx: t.tx + dx, ty: t.ty + dy };
}

/**
 * Keep the plan from being dragged out of sight: at least `margin` screen pixels of it stay visible
 * on each axis; a plan smaller than the viewport is kept fully inside it.
 */
export function clampTransform(
  t: ViewTransform,
  planWidth: number,
  planHeight: number,
  viewWidth: number,
  viewHeight: number,
  margin = 80,
): ViewTransform {
  const clampAxis = (offset: number, planSize: number, viewSize: number) => {
    const size = planSize * t.scale;
    if (size <= viewSize) return Math.max(0, Math.min(viewSize - size, offset));
    return Math.max(Math.min(margin, viewSize) - size, Math.min(viewSize - Math.min(margin, viewSize), offset));
  };
  return { scale: t.scale, tx: clampAxis(t.tx, planWidth, viewWidth), ty: clampAxis(t.ty, planHeight, viewHeight) };
}

/** Movement (screen px) below which a press counts as a tap, not a pan. */
export const TAP_SLOP_PX = 8;
