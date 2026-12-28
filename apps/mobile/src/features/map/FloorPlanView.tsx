/**
 * OWNER: app-map. The map viewport: one floor's plan with pan, pinch zoom, wheel zoom and
 * + / − / fit buttons.
 *
 * Touches never reach the drawing. A tap (a press that moved less than TAP_SLOP_PX) is converted
 * from screen to plan coordinates and hit-tested against the room polygons with the shared
 * function; a pan only starts beyond the same distance, so a pan can never count as a tap.
 * A press that had a second finger down at any moment is never a tap either: the midpoint of an
 * even pinch does not move, so distance alone would let a quick pinch through.
 * Each room also has an invisible accessible element ("Room 207, vacant dirty, unassigned") that
 * a screen reader or keyboard can activate.
 */
import { Ionicons } from "@expo/vector-icons";
import {
  clampTransform,
  fitTransform,
  hitTest,
  IDENTITY_TRANSFORM,
  panBy,
  screenToPlan,
  snapDistanceInPlan,
  TAP_SLOP_PX,
  zoomAt,
  type Point,
  type ViewTransform,
} from "@lance/shared";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from "react-native-gesture-handler";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { colors, shadow, spacing } from "@/theme";
import { labelBox, PlanDrawing, planMetrics, type PlanDrawingProps } from "./PlanDrawing";

export interface FloorPlanViewProps extends Omit<PlanDrawingProps, "metrics"> {
  /** A tap landed on this room, or on no room (null). */
  onTapRoom: (roomId: string | null) => void;
  /** Extra controls placed before the zoom buttons (e.g. the key). */
  children?: React.ReactNode;
  /**
   * A short phone: the map is wider than it is tall, so the buttons go down the right-hand side
   * and the whole-floor view keeps clear of that column instead of losing a row of height.
   */
  compact?: boolean;
}

const FIT_PADDING = 10;
/** The whole-floor view stays clear of the buttons: a row at the top of the map, or a column on its right. */
const CONTROLS_HEIGHT = 46;
const CONTROLS_WIDTH = 46;

function wholeFloor(planWidth: number, planHeight: number, viewWidth: number, viewHeight: number, column: boolean): ViewTransform {
  if (column) return fitTransform(planWidth, planHeight, viewWidth - CONTROLS_WIDTH, viewHeight, FIT_PADDING);
  const inset = viewHeight > 3 * CONTROLS_HEIGHT ? CONTROLS_HEIGHT : 0;
  const t = fitTransform(planWidth, planHeight, viewWidth, viewHeight - inset, FIT_PADDING);
  return { ...t, ty: t.ty + inset };
}
const BUTTON_ZOOM = 1.5;
const TIMING = { duration: 180, easing: Easing.out(Easing.cubic) };

/** The height at which the compact whole-floor view fills the width: more than this gains the plan nothing. */
export function compactMapHeight(planWidth: number, planHeight: number, viewWidth: number): number {
  return Math.ceil(((viewWidth - CONTROLS_WIDTH - 2 * FIT_PADDING) * planHeight) / planWidth) + 2 * FIT_PADDING;
}

export function FloorPlanView({ onTapRoom, children, compact = false, ...drawing }: FloorPlanViewProps) {
  const { plan, views } = drawing;
  const metrics = useMemo(() => planMetrics(plan), [plan]);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  // The transform lives in a ref (the truth for hit testing) and in shared values (what is drawn).
  const transform = useRef<ViewTransform>(IDENTITY_TRANSFORM);
  const limits = useRef({ min: 1, max: 8 });
  /** Until the person pans or zooms, the plan stays fitted when the viewport changes size. */
  const fitted = useRef(true);
  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const [atMin, setAtMin] = useState(true);
  const [atMax, setAtMax] = useState(false);

  const apply = useCallback(
    (next: ViewTransform, animate = false) => {
      if (!size) return;
      const t = clampTransform(next, plan.width, plan.height, size.width, size.height, 90);
      transform.current = t;
      scale.value = animate ? withTiming(t.scale, TIMING) : t.scale;
      tx.value = animate ? withTiming(t.tx, TIMING) : t.tx;
      ty.value = animate ? withTiming(t.ty, TIMING) : t.ty;
      setAtMin(t.scale <= limits.current.min * 1.001);
      setAtMax(t.scale >= limits.current.max * 0.999);
    },
    [size, plan, scale, tx, ty],
  );
  const applyRef = useRef(apply);
  applyRef.current = apply;

  const fit = useCallback(
    (animate = false) => {
      if (!size) return;
      fitted.current = true;
      apply(wholeFloor(plan.width, plan.height, size.width, size.height, compact), animate);
    },
    [size, plan, apply, compact],
  );

  useEffect(() => {
    if (!size) return;
    const whole = wholeFloor(plan.width, plan.height, size.width, size.height, compact);
    // zoom in until a room number is about 30 px tall, and at least 2.5× the whole-floor view
    limits.current = { min: whole.scale, max: Math.max(whole.scale * 2.5, 30 / metrics.font) };
    if (fitted.current) apply(whole);
    else apply({ ...transform.current, scale: Math.max(whole.scale, Math.min(limits.current.max, transform.current.scale)) });
  }, [size, plan, metrics, apply, compact]);

  const zoomBy = useCallback(
    (factor: number, focus?: Point, animate = false) => {
      if (!size) return;
      fitted.current = false;
      applyRef.current(zoomAt(transform.current, focus ?? [size.width / 2, size.height / 2], factor, limits.current), animate);
    },
    [size],
  );

  const tapRef = useRef(onTapRoom);
  tapRef.current = onTapRoom;
  const spacesRef = useRef(plan.spaces);
  spacesRef.current = plan.spaces;

  // What happened since the first finger of the current press went down. A tap only counts when
  // it stayed one finger and neither the pan nor the pinch did anything in that time.
  const press = useRef({ began: 0, fingers: 0, moved: 0 });
  const moved = () => {
    press.current.moved = Date.now();
  };

  const pan = usePanGesture({
    minDistance: TAP_SLOP_PX,
    runOnJS: true,
    onActivate: moved,
    onUpdate: (event) => {
      moved();
      fitted.current = false;
      applyRef.current(panBy(transform.current, event.changeX, event.changeY));
    },
  });
  const pinch = usePinchGesture({
    runOnJS: true,
    onBegin: moved,
    onUpdate: (event) => {
      moved();
      fitted.current = false;
      applyRef.current(zoomAt(transform.current, [event.focalX, event.focalY], event.scaleChange, limits.current));
    },
    onFinalize: moved,
  });
  const tap = useTapGesture({
    maxDistance: TAP_SLOP_PX,
    runOnJS: true,
    onBegin: () => {
      press.current.began = Date.now();
      press.current.fingers = 1;
    },
    onTouchesDown: (event) => {
      press.current.fingers = Math.max(press.current.fingers, event.numberOfTouches);
    },
    onActivate: (event) => {
      const { began, fingers, moved: movedAt } = press.current;
      if (fingers > 1 || movedAt >= began) return;
      const t = transform.current;
      const hit = hitTest(spacesRef.current, screenToPlan([event.x, event.y], t), { snapDistance: snapDistanceInPlan(8, t) });
      tapRef.current(hit?.space.roomId ?? null);
    },
  });
  const gesture = useSimultaneousGestures(pan, pinch, tap);

  // Keyboard and screen-reader activation of a room's accessible element (never twice for one press).
  const lastActivation = useRef({ roomId: "", at: 0 });
  const activate = (roomId: string) => {
    const now = Date.now();
    if (lastActivation.current.roomId === roomId && now - lastActivation.current.at < 300) return;
    lastActivation.current = { roomId, at: now };
    tapRef.current(roomId);
  };

  // Wheel zoom (a desktop mouse cannot pinch). The listener must be non-passive to stop the page scrolling.
  const viewport = useRef<React.ComponentRef<typeof View>>(null);
  const zoomRef = useRef(zoomBy);
  zoomRef.current = zoomBy;
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const node = viewport.current as unknown as HTMLElement | null;
    if (!node?.addEventListener) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = node.getBoundingClientRect();
      const unit = event.deltaMode === 1 ? 16 : 1;
      zoomRef.current(Math.exp(-event.deltaY * unit * 0.0018), [event.clientX - box.left, event.clientY - box.top]);
    };
    // Gesture Handler turns Enter / Space on anything inside the viewport into a synthetic tap of its
    // own. The rooms' accessible buttons already act on the key (the browser clicks them), so the key
    // is kept from the gesture layer: one key press is exactly one activation.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") event.stopPropagation();
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    node.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      node.removeEventListener("wheel", onWheel);
      node.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, []);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.value }, { translateY: ty.value }, { scale: scale.value }],
  }));

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    setSize((current) => (current && Math.abs(current.width - width) < 0.5 && Math.abs(current.height - height) < 0.5 ? current : { width, height }));
  };

  return (
    <View style={styles.root}>
      <GestureDetector gesture={gesture}>
        <View ref={viewport} style={styles.viewport} onLayout={onLayout} testID="map-viewport" collapsable={false}>
          <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: plan.width, height: plan.height, transformOrigin: "0px 0px", opacity: size ? 1 : 0 }, animatedStyle]}>
            <PlanDrawing {...drawing} metrics={metrics} />
            {/* accessible stand-ins for the rooms; pointer events pass through to the viewport */}
            {plan.spaces.map((space) => {
              const view = space.roomId ? views.get(space.roomId) : undefined;
              if (!view) return null;
              const box = labelBox(space, metrics.fontOf[space.id] ?? metrics.font, metrics.layoutOf[space.id]);
              const selected = drawing.selectedRoomId === view.room.id;
              return (
                <Pressable
                  key={space.id}
                  testID={`map-room-${view.room.number}`}
                  accessibilityRole="button"
                  accessibilityLabel={view.label}
                  aria-selected={selected}
                  aria-busy={drawing.pending.has(view.room.id)}
                  onPress={() => activate(view.room.id)}
                  style={[{ position: "absolute", left: box.x, top: box.y, width: box.width, height: box.height }, styles.roomTarget]}
                  {...roomDataset(view, selected, drawing)}
                />
              );
            })}
          </Animated.View>
        </View>
      </GestureDetector>

      <View style={[styles.controls, compact ? styles.controlsColumn : null]} pointerEvents="box-none">
        {children}
        <MapButton icon="add" label="Zoom in" testID="map-zoom-in" disabled={atMax} onPress={() => zoomBy(BUTTON_ZOOM, undefined, true)} />
        <MapButton icon="remove" label="Zoom out" testID="map-zoom-out" disabled={atMin} onPress={() => zoomBy(1 / BUTTON_ZOOM, undefined, true)} />
        <MapButton icon="scan-outline" label="Show the whole floor" testID="map-zoom-fit" onPress={() => fit(true)} />
      </View>
    </View>
  );
}

/** State of a room as data attributes on the web, so browser checks can compare the map with the data. */
function roomDataset(view: PlanDrawingProps["views"] extends ReadonlyMap<string, infer V> ? V : never, selected: boolean, drawing: Pick<PlanDrawingProps, "pending" | "highlightWorkerId">): object {
  if (Platform.OS !== "web") return {};
  return {
    dataSet: {
      status: view.room.statusCode,
      cleaning: String(view.room.inCleaning),
      ooo: String(view.room.outOfOrder),
      assignee: view.assignee?.id ?? (view.unassigned ? "unassigned" : "none"),
      selected: String(selected),
      pending: String(drawing.pending.has(view.room.id)),
      highlighted: String(drawing.highlightWorkerId !== null && view.job?.assigneeId === drawing.highlightWorkerId),
    },
  };
}

export function MapButton({ icon, label, onPress, disabled, testID, active }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean; testID?: string; active?: boolean }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-disabled={!!disabled}
      aria-pressed={active}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, shadow, active ? { backgroundColor: colors.ink } : null, { opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }]}
    >
      <Ionicons name={icon} size={18} color={active ? "#FFFFFF" : colors.ink} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  viewport: { flex: 1, overflow: "hidden", ...(Platform.OS === "web" ? ({ touchAction: "none", userSelect: "none", cursor: "grab" } as object) : null) },
  roomTarget: { pointerEvents: "none" },
  controls: { position: "absolute", right: spacing.sm, top: spacing.sm, gap: 6, flexDirection: "row", alignItems: "center" },
  controlsColumn: { flexDirection: "column", right: 5, top: 6, gap: 5 },
  button: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.line },
});
