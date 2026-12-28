/**
 * OWNER: app-map. The supervisor map (PROPOSED.md Part 2). It replaces Housekeeping crew,
 * Move rooms and Property.
 *
 *   header      hotel totals, progress ("9 of 18 assigned rooms done · 2 unassigned"), Unassigned filter
 *   floor tabs  one floor at a time
 *   floor plan  rooms coloured and marked by status; pan, zoom, tap
 *   messages    Assign only: help, the message with Undo, or "Can't assign" (a line of its own, so no room is covered)
 *   tools       Select (default) · Assign
 *   panel       Select: the tapped room, or the crew · Assign: the selected worker
 *
 * Data: the board query (kept current by live deltas; a revision gap or a reconnect reloads it,
 * see LiveBridge) and one plan per floor. Assignments go through useAssignment.
 */
import { Ionicons } from "@expo/vector-icons";
import { progressLabel, type BoardResponseT, type BoardRoom, type BoardWorker } from "@lance/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLiveStatus } from "@/api/live-hooks";
import { routes } from "@/navigation/routes";
import { useSession } from "@/state/phone";
import { colors, radius, spacing } from "@/theme";
import { AppText, BannerSlot, ErrorState, IconButton, Loading, ProgressBar, Screen, useBanner, useFrame } from "@/ui";
import { CantAssignPopup } from "./CantAssignPopup";
import { prefetchFloorPlans, useFloorPlan, useMapBoard } from "./data";
import { FindWorkerSheet } from "./FindWorkerSheet";
import { compactMapHeight, FloorPlanView, MapButton } from "./FloorPlanView";
import { MapKey } from "./MapKey";
import { CrewPanel, RoomPanel } from "./RoomPanel";
import { lensFor, toRoomView, type RoomView } from "./roomView";
import { useAssignment } from "./useAssignment";
import { WorkerPanel } from "./WorkerPanel";

type Tool = "select" | "assign";

export default function MapScreen() {
  const session = useSession();
  const staff = session?.kind === "staff" ? session : null;
  const propertyId = staff?.property.id ?? "";
  const board = useMapBoard(propertyId);
  const router = useRouter();
  const back = useCallback(() => (router.canGoBack() ? router.back() : router.replace(routes.more)), [router]);

  if (!staff) return null;
  if (!board.data) {
    return (
      <Screen testID="map-screen" padded={false}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, paddingHorizontal: spacing.lg, height: 56 }}>
          <IconButton icon="chevron-back" label="Back" onPress={back} testID="header-back" size={40} />
          <AppText variant="heading">{staff.property.name}</AppText>
        </View>
        {board.isError ? <ErrorState error={board.error} onRetry={() => void board.refetch()} /> : <Loading label="Loading the map" />}
      </Screen>
    );
  }
  return <MapContent board={board.data} propertyId={propertyId} canAssign={staff.staff.role === "supervisor"} onBack={back} />;
}

/** Phones shorter than this get the compact map layout. An iPhone 14 (844) and its like do not need it. */
const COMPACT_BELOW = 760;
/** The least a panel is squeezed to: the worker with all four bars, or a room's heading and first job. */
const COMPACT_PANEL_MIN = 158;

function MapContent({ board, propertyId, canAssign, onBack }: { board: BoardResponseT; propertyId: string; canAssign: boolean; onBack: () => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ roomId?: string }>();
  const liveStatus = useLiveStatus();
  const banner = useBanner();
  const frame = useFrame();

  const floors = useMemo(() => [...board.floors].sort((a, b) => a.number - b.number), [board.floors]);
  const preselected = useMemo(() => board.rooms.find((r) => r.id === params.roomId) ?? null, [board.rooms, params.roomId]);
  const [floorId, setFloorId] = useState<string | null>(() => preselected?.floorId ?? floors[0]?.id ?? null);
  const [tool, setTool] = useState<Tool>("select");
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(() => preselected?.id ?? null);
  const [workerId, setWorkerId] = useState<string | null>(null);
  const [finderOpen, setFinderOpen] = useState(false);
  const [filterUnassigned, setFilterUnassigned] = useState(false);
  const [keyOpen, setKeyOpen] = useState(false);

  const assignment = useAssignment(propertyId, board);
  const plan = useFloorPlan(floorId);
  const lastPlanSize = useRef<{ width: number; height: number } | null>(null);
  useEffect(() => prefetchFloorPlans(floors.map((f) => f.id)), [floors]);
  // A floor that no longer exists (after a reset): fall back to the first one.
  useEffect(() => {
    if (floorId === null || !floors.some((f) => f.id === floorId)) setFloorId(floors[0]?.id ?? null);
  }, [floors, floorId]);

  const workersById = useMemo(() => new Map(board.workers.map((w) => [w.id, w])), [board.workers]);
  const worker: BoardWorker | null = (workerId ? workersById.get(workerId) : undefined) ?? null;
  const assigning = tool === "assign" && worker !== null;
  const lens = assigning ? lensFor(worker.role) : "clean";

  const views = useMemo(() => {
    const map = new Map<string, RoomView>();
    for (const room of board.rooms) map.set(room.id, toRoomView(room, lens, workersById));
    return map;
  }, [board.rooms, lens, workersById]);

  const unassignedByFloor = useMemo(() => {
    const counts = new Map<string, number>();
    for (const view of views.values()) if (view.unassigned) counts.set(view.room.floorId, (counts.get(view.room.floorId) ?? 0) + 1);
    return counts;
  }, [views]);
  const unassignedTotal = lens === "clean" ? board.totals.unassignedRooms : [...unassignedByFloor.values()].reduce((a, b) => a + b, 0);
  const selectedRoom: BoardRoom | null = selectedRoomId ? (views.get(selectedRoomId)?.room ?? null) : null;

  // The selected worker is gone (staff reset): Assign needs a new choice.
  useEffect(() => {
    if (tool === "assign" && workerId !== null && !worker) {
      setWorkerId(null);
      setFinderOpen(true);
    }
  }, [tool, workerId, worker]);

  const chooseTool = (next: Tool) => {
    if (next === "select") {
      setTool("select");
      setFinderOpen(false);
      return;
    }
    // Assign cannot be used without a worker: Find a worker opens first (the last choice stays marked).
    setTool("assign");
    assignment.dismissRefusal();
    setFinderOpen(true);
  };
  const closeFinder = () => {
    setFinderOpen(false);
    if (!worker) setTool("select");
  };
  const pickWorker = (picked: BoardWorker) => {
    setWorkerId(picked.id);
    setFinderOpen(false);
    setTool("assign");
    setSelectedRoomId(null);
    assignment.dismissRefusal();
  };

  const onTapRoom = (roomId: string | null) => {
    if (tool === "assign") {
      if (!worker) {
        setFinderOpen(true);
        return;
      }
      const room = roomId ? views.get(roomId)?.room : undefined;
      if (room) assignment.tapRoom(room, worker);
      else assignment.dismissRefusal();
      return;
    }
    setSelectedRoomId(roomId);
  };

  const refusal = assigning ? assignment.refused : null;
  const t = board.totals;
  const onShift = board.workers.filter((w) => w.role !== "supervisor" && w.shiftState === "on").length;
  // A short phone (a 360 × 640 Android, an iPhone SE, a tall phone with the browser's bars showing).
  // The plan is wider than the room left for it, so everything around the map gives way: the map
  // buttons go down its side, the worker panel packs its bars two to a row, and a message takes its
  // line from the scrolling panel under it before it takes any from the map.
  const compact = frame.height < COMPACT_BELOW;
  const panelHeight = compact && assigning ? COMPACT_PANEL_MIN : 204;
  // The map asks for the height at which the plan fills the width, and the panel gives up its own
  // height first (it scrolls) when a message needs a line.
  // (while another floor's plan loads, the last one's height stands, so the panel does not jump)
  if (plan.data) lastPlanSize.current = { width: plan.data.plan.width, height: plan.data.plan.height };
  const mapHeight = compact && lastPlanSize.current ? compactMapHeight(lastPlanSize.current.width, lastPlanSize.current.height, frame.width) : null;

  return (
    <Screen testID="map-screen" padded={false}>
      {/* hotel totals */}
      <View style={{ paddingHorizontal: spacing.lg, paddingBottom: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, height: 50 }}>
          <IconButton icon="chevron-back" label="Back" onPress={onBack} testID="header-back" size={38} />
          <AppText variant="heading" numberOfLines={1} style={{ flex: 1 }} accessibilityRole="header" testID="map-title">
            {board.property.name}
          </AppText>
          <Pressable
            testID="map-filter-unassigned"
            accessibilityRole="button"
            aria-pressed={filterUnassigned}
            accessibilityLabel={`Show unassigned only, ${unassignedTotal} unassigned`}
            onPress={() => setFilterUnassigned((on) => !on)}
            style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: filterUnassigned ? colors.danger : colors.dangerBg }}
          >
            <Ionicons name={filterUnassigned ? "funnel" : "funnel-outline"} size={14} color={filterUnassigned ? "#FFFFFF" : colors.danger} />
            <AppText variant="smallStrong" color={filterUnassigned ? "#FFFFFF" : colors.danger}>
              Unassigned · {unassignedTotal}
            </AppText>
          </Pressable>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
          <AppText variant="small" color={colors.ink} style={{ fontWeight: "600", fontSize: 13 }} testID="map-progress" numberOfLines={1}>
            {progressLabel(t)}
          </AppText>
          <View style={{ flex: 1, flexDirection: "row" }}>
            <ProgressBar value={t.assignedRoomsDone} max={Math.max(1, t.assignedRooms)} height={6} />
          </View>
        </View>
        {/* a short phone gives these 37 px to the plan */}
        <View style={{ flexDirection: "row", paddingTop: 6, display: frame.height < 700 ? "none" : "flex" }} testID="map-totals">
          {(
            [
              [t.rooms, "Rooms"],
              [t.occupied, "Occupied"],
              [t.dirty, "Dirty"],
              [t.ready, "Ready"],
              [t.outOfOrder, "OOO"],
              [onShift, "On shift"],
            ] as const
          ).map(([value, label]) => (
            <View key={label} style={{ flex: 1 }} accessible accessibilityLabel={`${value} ${label}`}>
              <AppText variant="smallStrong" style={{ fontSize: 15, lineHeight: 18 }}>
                {value}
              </AppText>
              <AppText variant="caption" style={{ fontSize: 10.5, lineHeight: 13 }}>
                {label}
              </AppText>
            </View>
          ))}
        </View>
      </View>

      {/* floor tabs */}
      <FloorTabs
        floors={floors}
        floorId={floorId}
        unassignedByFloor={unassignedByFloor}
        onPick={(id) => {
          setFloorId(id);
          if (tool === "select") setSelectedRoomId(null);
        }}
      />

      {/* the floor plan */}
      <View style={mapHeight === null ? { flex: 1 } : { flexGrow: 1, flexShrink: 1, flexBasis: mapHeight }}>
        {plan.data ? (
          <FloorPlanView
            key={plan.data.plan.id}
            plan={plan.data.plan}
            views={views}
            selectedRoomId={tool === "select" ? selectedRoomId : null}
            highlightWorkerId={assigning ? worker.id : null}
            filterUnassigned={filterUnassigned}
            dimIdle={lens === "work_order"}
            pending={assignment.pending}
            onTapRoom={onTapRoom}
            compact={compact}
          >
            <MapButton icon="help" label={keyOpen ? "Hide the key" : "Show the key"} testID="map-key-toggle" active={keyOpen} onPress={() => setKeyOpen((open) => !open)} />
          </FloorPlanView>
        ) : plan.isError ? (
          <ErrorState error={plan.error} onRetry={() => void plan.refetch()} />
        ) : (
          <Loading label="Loading the floor plan" />
        )}
        {keyOpen ? <MapKey compact={compact} /> : null}
        {/* on a short phone the plan needs this corner; the worker panel says it instead ("Cleans next") */}
        {assigning && !compact ? (
          <View pointerEvents="none" style={{ position: "absolute", top: spacing.sm + 5, left: spacing.sm }}>
            <View style={{ backgroundColor: colors.ink, borderRadius: radius.pill, paddingHorizontal: spacing.md, height: 26, justifyContent: "center", opacity: 0.92 }} testID="map-assign-hint">
              <AppText variant="caption" color="#FFFFFF" style={{ fontWeight: "600" }}>
                {lens === "clean" ? "Cleans" : "Work orders"} for {worker.name.split(" ")[0]}
              </AppText>
            </View>
          </View>
        ) : null}
        {liveStatus === "reconnecting" ? (
          <View pointerEvents="none" style={{ position: "absolute", top: compact ? spacing.sm : spacing.sm + 36, left: spacing.sm }} testID="map-reconnecting">
            <View style={{ backgroundColor: colors.warningBg, borderRadius: radius.pill, paddingHorizontal: spacing.md, height: 26, justifyContent: "center" }}>
              <AppText variant="caption" color={colors.warning} style={{ fontWeight: "600" }}>
                Reconnecting…
              </AppText>
            </View>
          </View>
        ) : null}
      </View>

      {/* Messages have a line of their own under the map: they never cover a room, the tools or the panel. */}
      <View
        style={assigning || banner ? { minHeight: assigning ? 64 : undefined, paddingHorizontal: spacing.md, paddingVertical: 6, justifyContent: "center", borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.canvas } : null}
        testID="map-messages"
      >
        {refusal ? <CantAssignPopup refused={refusal} onDismiss={assignment.dismissRefusal} /> : null}
        {/* always mounted, so the message never floats over the screen first; a refusal is the newer news and shows instead */}
        <View style={refusal ? { display: "none" } : null}>
          <BannerSlot padded={false} />
        </View>
        {assigning && !refusal && !banner ? (
          <AppText variant="small" center color={colors.inkSoft} testID="map-assign-help">
            Tap a room to give it to {worker.name.split(" ")[0]}. Tap it again to take it back.
          </AppText>
        ) : null}
      </View>

      {/* tools */}
      <View style={{ flexDirection: "row", gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line }} accessibilityRole="tablist">
        <ToolButton label="Select" icon="scan-circle-outline" selected={tool === "select"} onPress={() => chooseTool("select")} testID="map-tool-select" />
        {canAssign ? <ToolButton label="Assign" icon="person-add-outline" selected={tool === "assign"} onPress={() => chooseTool("assign")} testID="map-tool-assign" /> : null}
      </View>

      {/* status panel: room or worker */}
      <View style={{ height: panelHeight + insets.bottom, flexShrink: compact ? 1000 : 0, minHeight: Math.min(panelHeight, COMPACT_PANEL_MIN) + insets.bottom, paddingBottom: insets.bottom, borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.surface }} testID="map-panel">
        {assigning ? (
          <WorkerPanel worker={worker} board={board} compact={compact} onChange={() => setFinderOpen(true)} />
        ) : selectedRoom && tool === "select" ? (
          <RoomPanel room={selectedRoom} workersById={workersById} onOpenJob={(jobId) => router.push(routes.job(jobId))} onClose={() => setSelectedRoomId(null)} />
        ) : (
          <CrewPanel board={board} />
        )}
      </View>

      <FindWorkerSheet visible={finderOpen} board={board} selectedId={workerId} onPick={pickWorker} onClose={closeFinder} />
    </Screen>
  );
}

/**
 * One floor at a time. Every floor has to be in sight: when the full names do not fit the width,
 * the tabs shrink to "Floor 1 2 3 4 5" and share the row. Only a hotel with more floors than
 * that holds scrolls.
 */
function FloorTabs({ floors, floorId, unassignedByFloor, onPick }: { floors: BoardResponseT["floors"]; floorId: string | null; unassignedByFloor: ReadonlyMap<string, number>; onPick: (floorId: string) => void }) {
  const [width, setWidth] = useState(0);
  const [compact, setCompact] = useState(false);
  /** What the row needs with full names, measured the last time it was drawn that way. */
  const fullWidth = useRef(0);
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const settle = (available: number) => {
    if (available <= 0 || fullWidth.current <= 0) return;
    setCompact(fullWidth.current > available + 0.5);
  };
  return (
    <View
      style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: colors.line }}
      onLayout={(event) => {
        const next = event.nativeEvent.layout.width;
        setWidth(next);
        settle(next);
      }}
    >
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: spacing.md, gap: 6, paddingVertical: 6, alignItems: "center", flexGrow: compact ? 1 : 0 }}
        onContentSizeChange={(contentWidth) => {
          if (compactRef.current) return;
          fullWidth.current = contentWidth;
          settle(width);
        }}
        testID="map-floors"
        {...({ dataSet: { compact: String(compact) } } as object)}
      >
        {compact ? (
          <AppText variant="smallStrong" color={colors.inkSoft} style={{ marginRight: 2 }}>
            Floor
          </AppText>
        ) : null}
        {floors.map((floor) => {
          const selected = floor.id === floorId;
          const waiting = unassignedByFloor.get(floor.id) ?? 0;
          return (
            <Pressable
              key={floor.id}
              testID={`map-floor-${floor.number}`}
              accessibilityRole="tab"
              aria-selected={selected}
              accessibilityLabel={`${floor.name}${waiting > 0 ? `, ${waiting} unassigned` : ""}`}
              onPress={() => onPick(floor.id)}
              style={[
                { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, height: 34, borderRadius: radius.pill, backgroundColor: selected ? colors.ink : colors.chip },
                compact ? { flexGrow: 1, flexBasis: 0, minWidth: 48, paddingHorizontal: spacing.sm } : { paddingHorizontal: spacing.md },
              ]}
            >
              <AppText variant="smallStrong" color={selected ? "#FFFFFF" : colors.ink}>
                {compact ? floor.number : floor.name}
              </AppText>
              {waiting > 0 ? (
                <View style={{ minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: selected ? "#FFFFFF" : colors.danger, alignItems: "center", justifyContent: "center" }}>
                  <AppText variant="caption" color={selected ? colors.danger : "#FFFFFF"} style={{ fontSize: 11, lineHeight: 14, fontWeight: "700" }}>
                    {waiting}
                  </AppText>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

function ToolButton({ label, icon, selected, onPress, testID }: { label: string; icon: keyof typeof Ionicons.glyphMap; selected: boolean; onPress: () => void; testID: string }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="tab"
      aria-selected={selected}
      accessibilityLabel={`${label} tool`}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        height: 42,
        borderRadius: radius.pill,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        backgroundColor: selected ? colors.ink : colors.surface,
        borderWidth: 1,
        borderColor: selected ? colors.ink : colors.line,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Ionicons name={icon} size={18} color={selected ? "#FFFFFF" : colors.ink} />
      <AppText variant="smallStrong" color={selected ? "#FFFFFF" : colors.ink} style={{ fontSize: 15 }}>
        {label}
      </AppText>
    </Pressable>
  );
}
