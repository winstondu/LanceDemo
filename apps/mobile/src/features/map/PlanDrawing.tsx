/**
 * OWNER: app-map. The floor plan as SVG, in plan coordinates. Drawing only: it never receives
 * touches (the viewport in FloorPlanView hit-tests taps with the shared geometry).
 *
 * Layers, bottom to top: floor and non-room spaces · rooms filled by status · out-of-order and
 * in-cleaning overlays · the architect's detail (walls, doors, windows, fixtures) · room marks
 * (number, status code, assignee) · dimming · outlines for the worker's rooms and the selection.
 */
import { polygonBounds, polygonToPath, type DecorPath, type FloorPlan, type PlanSpace } from "@lance/shared";
import { memo, useMemo } from "react";
import Svg, { Circle, Defs, G, Line, Path, Pattern, Rect, Text as SvgText } from "react-native-svg";
import { colors, personColors, statusColors } from "@/theme";
import type { RoomView } from "./roomView";

const FONT = "Roboto, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const UNASSIGNED_COLOR = colors.danger;
const CLEANING_COLOR = colors.info;

/** Marks beside each other (number over "code · avatar") or stacked (number, code, avatar) for narrow rooms. */
export type MarkLayout = "row" | "stack";
const ROW = { width: 3.5, height: 3.0 };
const STACK = { width: 2.45, height: 3.75 };

export interface PlanMetrics {
  /** Font size of the room number, in plan units, per space id. */
  fontOf: Record<string, number>;
  layoutOf: Record<string, MarkLayout>;
  /** The typical room font on this floor; line weights derive from it. */
  font: number;
  /** One "pen width" in plan units. */
  pen: number;
}

/** Size the marks from the rooms themselves, so any plan scale works, and pick the layout that reads largest. */
export function planMetrics(plan: FloorPlan): PlanMetrics {
  const fits = plan.spaces
    .filter((s) => s.roomId !== null)
    .map((s) => {
      const b = polygonBounds(s.polygon);
      // the marks sit around (labelX, labelY): they may only use the room on both sides of that point
      const w = 2 * Math.min(s.labelX - b.minX, b.maxX - s.labelX);
      const h = 2 * Math.min(s.labelY - b.minY, b.maxY - s.labelY);
      const row = Math.min(w / ROW.width, h / ROW.height);
      const stack = Math.min(w / STACK.width, h / STACK.height);
      const layout: MarkLayout = stack > row * 1.08 ? "stack" : "row";
      return { id: s.id, layout, font: Math.max(1, layout === "stack" ? stack : row) };
    });
  const sorted = fits.map((f) => f.font).sort((a, b) => a - b);
  const median = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)]! : Math.max(plan.width, plan.height) / 40;
  return {
    fontOf: Object.fromEntries(fits.map((f) => [f.id, Math.min(f.font, median * 1.1)])),
    layoutOf: Object.fromEntries(fits.map((f) => [f.id, f.layout])),
    font: median,
    pen: median * 0.07,
  };
}

/** The box (plan units) the marks of a room occupy, centred on its label point. Used for the accessible overlay too. */
export function labelBox(space: PlanSpace, font: number, layout: MarkLayout = "row"): { x: number; y: number; width: number; height: number } {
  const shape = layout === "stack" ? STACK : ROW;
  const width = font * shape.width;
  const height = font * shape.height;
  return { x: space.labelX - width / 2, y: space.labelY - height / 2, width, height };
}

export interface PlanDrawingProps {
  plan: FloorPlan;
  metrics: PlanMetrics;
  /** By room id. A room missing here is drawn plain. */
  views: ReadonlyMap<string, RoomView>;
  selectedRoomId: string | null;
  /** Assign tool: this worker's rooms get a heavy outline. */
  highlightWorkerId: string | null;
  /** Unassigned filter: rooms with work and no owner stand out, the rest fade. */
  filterUnassigned: boolean;
  /** Fade rooms that have no work of the kind being assigned (work orders, for a maintenance worker). */
  dimIdle?: boolean;
  /** Rooms with a change waiting for the server. */
  pending: ReadonlySet<string>;
}

function decorStyle(decor: DecorPath, pen: number): { stroke: string; width: number; fill: string } {
  const width = (factor: number) => decor.strokeWidth ?? pen * factor;
  switch (decor.kind) {
    case "outline":
      return { stroke: colors.mapWall, width: width(3.4), fill: decor.fill ? colors.mapWall : "none" };
    case "wall":
      return { stroke: colors.mapWall, width: width(2.2), fill: decor.fill ? colors.mapWall : "none" };
    case "window":
      return { stroke: "#7FA7C9", width: width(2), fill: "none" };
    case "door":
      return { stroke: "#6B6B66", width: width(0.9), fill: "none" };
    case "stairs":
      return { stroke: "#9A9A94", width: width(0.9), fill: "none" };
    default:
      return { stroke: "#8F8F88", width: width(0.9), fill: decor.fill ? "rgba(255,255,255,0.55)" : "none" };
  }
}

const fillOfOther = (space: PlanSpace): string => (space.kind === "corridor" || space.kind === "lobby" ? colors.mapCorridor : "#E9E9E4");

/**
 * Text that stays readable on top of the architect's lines: the same text is first drawn as a
 * thick outline in the colour of what is behind it, which rubs out the lines around the letters.
 */
function Label({ halo, children, fontSize, ...text }: { halo: string; children: string; x: number; y: number; fontSize: number; fontWeight: "600" | "700"; fill: string; letterSpacing?: number }) {
  return (
    <>
      <SvgText {...text} fontSize={fontSize} fontFamily={FONT} textAnchor="middle" fill={halo} stroke={halo} strokeWidth={fontSize * 0.42} strokeLinejoin="round" strokeLinecap="round">
        {children}
      </SvgText>
      <SvgText {...text} fontSize={fontSize} fontFamily={FONT} textAnchor="middle">
        {children}
      </SvgText>
    </>
  );
}

function PlanDrawingImpl({ plan, metrics, views, selectedRoomId, highlightWorkerId, filterUnassigned, dimIdle, pending }: PlanDrawingProps) {
  const { pen, font } = metrics;
  const paths = useMemo(() => new Map(plan.spaces.map((s) => [s.id, polygonToPath(s.polygon)])), [plan]);
  const rooms = plan.spaces.filter((s) => s.roomId !== null);
  const others = plan.spaces.filter((s) => s.roomId === null);
  const hatch = font * 0.42;

  return (
    <Svg width={plan.width} height={plan.height} viewBox={`0 0 ${plan.width} ${plan.height}`} style={{ pointerEvents: "none" } as object}>
      <Defs>
        <Pattern id="lance-ooo" patternUnits="userSpaceOnUse" width={hatch} height={hatch} patternTransform="rotate(45)">
          <Line x1={0} y1={0} x2={0} y2={hatch} stroke="#55554F" strokeWidth={hatch * 0.34} opacity={0.5} />
        </Pattern>
      </Defs>

      {/* non-rooms: corridors, stairs, lobby … */}
      {others.map((space) => (
        <Path key={space.id} d={paths.get(space.id)} fill={fillOfOther(space)} stroke={colors.mapWall} strokeWidth={pen * 1.2} strokeLinejoin="round" />
      ))}
      {/* rooms, coloured by status */}
      {rooms.map((space) => {
        const view = views.get(space.roomId!);
        const c = view ? statusColors(view.room.statusCode) : { bg: colors.mapFloor, border: colors.line };
        return <Path key={space.id} d={paths.get(space.id)} fill={c.bg} stroke={colors.mapWall} strokeWidth={pen * 1.2} strokeLinejoin="round" />;
      })}
      {rooms.map((space) => {
        const view = views.get(space.roomId!);
        if (!view) return null;
        if (view.room.outOfOrder) return <Path key={space.id} d={paths.get(space.id)} fill="url(#lance-ooo)" />;
        if (view.room.inCleaning) return <Path key={space.id} d={paths.get(space.id)} fill={CLEANING_COLOR} fillOpacity={0.16} />;
        return null;
      })}

      {/* the architect's detail: drawn, never tapped */}
      {plan.decor.map((decor, index) => {
        if (decor.kind === "label") {
          if (!decor.text || decor.x === undefined || decor.y === undefined) return null;
          return (
            <SvgText key={index} x={decor.x} y={decor.y} fontSize={font * 0.5} fontFamily={FONT} fill="#9A9A94" textAnchor="middle">
              {decor.text}
            </SvgText>
          );
        }
        const style = decorStyle(decor, pen);
        return <Path key={index} d={decor.d} stroke={style.stroke} strokeWidth={style.width} fill={style.fill} strokeLinecap="round" strokeLinejoin="round" />;
      })}

      {/* names of the non-rooms, over the detail so that no line strikes them through */}
      {others.map((space) => {
        if (!space.label) return null;
        const b = polygonBounds(space.polygon);
        const size = font * 0.52;
        if (b.maxX - b.minX < space.label.length * size * 0.72 || b.maxY - b.minY < size * 1.6) return null;
        return (
          <Label key={space.id} halo={fillOfOther(space)} x={space.labelX} y={space.labelY + size * 0.35} fontSize={size} fontWeight="600" fill="#85857F" letterSpacing={size * 0.08}>
            {space.label.toUpperCase()}
          </Label>
        );
      })}


      {/* in cleaning: a dashed blue border on top of the walls */}
      {rooms.map((space) => {
        const view = views.get(space.roomId!);
        if (!view?.room.inCleaning) return null;
        return <Path key={space.id} d={paths.get(space.id)} fill="none" stroke={CLEANING_COLOR} strokeWidth={pen * 2.6} strokeDasharray={`${pen * 5} ${pen * 4}`} strokeLinejoin="round" />;
      })}

      {rooms.map((space) => {
        const view = views.get(space.roomId!);
        return view ? <RoomMarks key={space.id} space={space} view={view} font={metrics.fontOf[space.id] ?? font} layout={metrics.layoutOf[space.id] ?? "row"} pending={pending.has(view.room.id)} /> : null;
      })}

      {/* fading: rooms outside the Unassigned filter, and rooms with a change on its way */}
      {rooms.map((space) => {
        const view = views.get(space.roomId!);
        if (!view) return null;
        const waiting = pending.has(view.room.id);
        // the selected worker's rooms are never faded: in the Assign tool they are what the supervisor is looking at
        const theirs = highlightWorkerId !== null && view.job?.assigneeId === highlightWorkerId;
        const outside = !theirs && ((filterUnassigned && !view.unassigned) || (dimIdle === true && view.job === null));
        if (!waiting && !outside) return null;
        return <Path key={space.id} d={paths.get(space.id)} fill="#FFFFFF" fillOpacity={waiting ? 0.5 : 0.68} />;
      })}
      {filterUnassigned
        ? rooms.map((space) => {
            const view = views.get(space.roomId!);
            if (!view?.unassigned) return null;
            return <Path key={space.id} d={paths.get(space.id)} fill="none" stroke={UNASSIGNED_COLOR} strokeWidth={pen * 3.4} strokeLinejoin="round" />;
          })
        : null}
      {rooms.map((space) => {
        const view = views.get(space.roomId!);
        if (!view || !pending.has(view.room.id)) return null;
        return <Path key={space.id} d={paths.get(space.id)} fill="none" stroke={colors.ink} strokeWidth={pen * 2.4} strokeDasharray={`${pen * 3} ${pen * 3}`} strokeLinejoin="round" />;
      })}

      {/* the selected worker's rooms */}
      {highlightWorkerId
        ? rooms.map((space) => {
            const view = views.get(space.roomId!);
            if (!view || view.job?.assigneeId !== highlightWorkerId) return null;
            return (
              <G key={space.id}>
                <Path d={paths.get(space.id)} fill={colors.mapHighlightFill} fillOpacity={0.22} stroke="#FFFFFF" strokeWidth={pen * 6} strokeLinejoin="round" />
                <Path d={paths.get(space.id)} fill="none" stroke={colors.mapHighlight} strokeWidth={pen * 3.6} strokeLinejoin="round" />
              </G>
            );
          })
        : null}

      {/* the selected room: a thick outline that follows its real shape */}
      {rooms.map((space) => {
        if (space.roomId !== selectedRoomId) return null;
        return (
          <G key={space.id}>
            <Path d={paths.get(space.id)} fill="none" stroke="#FFFFFF" strokeWidth={pen * 7.5} strokeLinejoin="round" />
            <Path d={paths.get(space.id)} fill="none" stroke={colors.mapSelection} strokeWidth={pen * 5} strokeLinejoin="round" />
          </G>
        );
      })}
    </Svg>
  );
}
export const PlanDrawing = memo(PlanDrawingImpl);

/** Room number, status code, and who has the work: an avatar, or a dashed red "nobody" mark. */
function RoomMarks({ space, view, font: f, layout, pending }: { space: PlanSpace; view: RoomView; font: number; layout: MarkLayout; pending: boolean }) {
  const { room } = view;
  const c = statusColors(room.statusCode);
  const cx = space.labelX;
  const cy = space.labelY;
  const numberWidth = room.number.length * f * 0.6;
  const codeSize = f * 0.62;
  const codeWidth = room.statusCode.length * codeSize * 0.7;
  const r = f * 0.55;
  const hasAvatar = view.job !== null;
  const stack = layout === "stack";
  const gap = f * 0.3;
  // row: number, then "code avatar" on one line · stack: number, code, avatar under each other
  const rowWidth = hasAvatar ? codeWidth + gap + 2 * r : codeWidth;
  const numberY = stack ? cy - f * 0.78 : cy - f * 0.12;
  const codeX = stack ? cx : cx - rowWidth / 2 + codeWidth / 2;
  const codeY = stack ? cy - f * 0.2 : cy + f * 0.78;
  const ax = stack ? cx : cx - rowWidth / 2 + codeWidth + gap + r;
  const rowY = stack ? cy + f * 1.02 : cy + f * 0.78;
  const badgeR = f * 0.29;
  const sparkleAt = stack ? { x: cx - r - badgeR * 1.25, y: rowY } : { x: cx - numberWidth / 2 - f * 0.42, y: cy - f * 0.46 };
  const workOrderAt = stack ? { x: cx + r + badgeR * 1.25, y: rowY } : { x: cx + numberWidth / 2 + f * 0.4, y: cy - f * 0.46 };

  return (
    <G>
      <Label halo={c.bg} x={cx} y={numberY} fontSize={f} fontWeight="700" fill={c.fg}>
        {room.number}
      </Label>
      <Label halo={c.bg} x={codeX} y={codeY + codeSize * 0.36} fontSize={codeSize} fontWeight="700" fill={c.fg}>
        {room.statusCode}
      </Label>

      {room.inCleaning ? <Sparkle x={sparkleAt.x} y={sparkleAt.y} r={badgeR} /> : null}
      {view.hasOpenWorkOrder ? <WorkOrderMark x={workOrderAt.x} y={workOrderAt.y} r={badgeR * 0.93} /> : null}

      {!hasAvatar ? null : pending ? (
        <G>
          <Circle cx={ax} cy={rowY} r={r} fill="#FFFFFF" stroke={colors.ink} strokeWidth={f * 0.07} />
          {[-1, 0, 1].map((i) => (
            <Circle key={i} cx={ax + i * r * 0.42} cy={rowY} r={r * 0.13} fill={colors.ink} />
          ))}
        </G>
      ) : view.assignee ? (
        // finished work keeps the full avatar (the tick beside it says it is done): faded initials could not be read
        <G>
          <Circle cx={ax} cy={rowY} r={r} fill={personColors(view.assignee.avatarColor).bg} stroke="#FFFFFF" strokeWidth={f * 0.06} />
          <SvgText x={ax} y={rowY + f * 0.17} fontSize={f * 0.48} fontFamily={FONT} fontWeight="700" fill={personColors(view.assignee.avatarColor).fg} textAnchor="middle">
            {view.assignee.initials}
          </SvgText>
        </G>
      ) : view.unassigned ? (
        <G>
          <Circle cx={ax} cy={rowY} r={r} fill="#FFFFFF" stroke={UNASSIGNED_COLOR} strokeWidth={f * 0.1} strokeDasharray={`${f * 0.2} ${f * 0.15}`} />
          <Circle cx={ax} cy={rowY - r * 0.26} r={r * 0.25} fill={UNASSIGNED_COLOR} />
          <Path d={`M${ax - r * 0.5} ${rowY + r * 0.58} a${r * 0.5} ${r * 0.5} 0 0 1 ${r} 0 Z`} fill={UNASSIGNED_COLOR} />
        </G>
      ) : null}
      {hasAvatar && view.done && !pending ? (
        <G>
          <Circle cx={ax + r * 0.72} cy={rowY + r * 0.62} r={r * 0.46} fill={colors.success} stroke="#FFFFFF" strokeWidth={f * 0.05} />
          <Path
            d={`M${ax + r * 0.5} ${rowY + r * 0.63} l${r * 0.16} ${r * 0.17} l${r * 0.3} ${-r * 0.34}`}
            fill="none"
            stroke="#FFFFFF"
            strokeWidth={f * 0.08}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </G>
      ) : null}
    </G>
  );
}

/** "In cleaning": a four-point sparkle on a blue disc. */
export function Sparkle({ x, y, r }: { x: number; y: number; r: number }) {
  const s = r * 0.68;
  return (
    <G>
      <Circle cx={x} cy={y} r={r} fill={CLEANING_COLOR} />
      <Path d={`M${x} ${y - s} Q${x} ${y} ${x + s} ${y} Q${x} ${y} ${x} ${y + s} Q${x} ${y} ${x - s} ${y} Q${x} ${y} ${x} ${y - s} Z`} fill="#FFFFFF" />
    </G>
  );
}

/** "Open work order": an amber diamond with an exclamation stroke. */
export function WorkOrderMark({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <G>
      <Path d={`M${x} ${y - r} L${x + r} ${y} L${x} ${y + r} L${x - r} ${y} Z`} fill="#C77B12" stroke="#FFFFFF" strokeWidth={r * 0.18} strokeLinejoin="round" />
      <Rect x={x - r * 0.1} y={y - r * 0.5} width={r * 0.2} height={r * 0.55} fill="#FFFFFF" />
      <Circle cx={x} cy={y + r * 0.36} r={r * 0.13} fill="#FFFFFF" />
    </G>
  );
}
