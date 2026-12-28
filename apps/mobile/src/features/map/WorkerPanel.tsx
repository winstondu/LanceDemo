/**
 * OWNER: app-map. The worker panel of the Assign tool: who is selected, what they are doing now,
 * how close they are to each limit, and what is queued. Always visible while assigning, and
 * updated by every tap (it renders straight from the board).
 */
import { Ionicons } from "@expo/vector-icons";
import { formatDemoTime, formatElapsed, STAFF_ROLE_LABELS, workloadBars, type BoardResponseT, type BoardWorker, type Job, type WorkloadBar } from "@lance/shared";
import { Pressable, View } from "react-native";
import { colors, radius, spacing } from "@/theme";
import { AppText, Avatar, ProgressBar } from "@/ui";
import { byRoomNumber } from "./roomView";
import { useNow } from "./useNow";

const hour = (ms: number) => formatDemoTime(ms).replace(":00", "");

/** "Cleaning 204" with its start time, or what the shift says when the person is between rooms. */
export function workerActivity(worker: BoardWorker, board: BoardResponseT): { text: string; startedAt: number | null; working: boolean } {
  if (worker.currentJobId) {
    for (const room of board.rooms) {
      const job = room.jobs.find((j) => j.id === worker.currentJobId);
      if (!job) continue;
      const verb = job.kind === "clean" ? "Cleaning" : job.kind === "strip" ? "Stripping" : "Working in";
      return { text: `${verb} ${room.number}`, startedAt: job.startedAt, working: true };
    }
  }
  const shift = worker.shift;
  if (worker.shiftState === "on" && shift) return { text: `On shift until ${hour(shift.endsAt)}`, startedAt: null, working: false };
  if (worker.shiftState === "ended" && shift) return { text: `Shift ended at ${hour(shift.endsAt)}`, startedAt: null, working: false };
  if (worker.shiftState === "not_started" && shift) return { text: `Shift starts at ${hour(shift.startsAt)}`, startedAt: null, working: false };
  return { text: "No shift today", startedAt: null, working: false };
}

/** The worker's queued rooms, in walking order: cleans for housekeepers, work orders for maintenance. */
export function nextRooms(worker: BoardWorker, board: BoardResponseT): string[] {
  const wanted: Job["kind"] = worker.role === "maintenance" ? "work_order" : "clean";
  return board.rooms
    .filter((room) => room.jobs.some((j) => j.assigneeId === worker.id && j.kind === wanted && j.state === "not_started"))
    .sort(byRoomNumber)
    .map((room) => room.number);
}

export function barValue(bar: WorkloadBar, offShift: boolean): string {
  if (bar.key === "time") return offShift ? "Off shift" : `${bar.value}/${bar.max} min`;
  return `${bar.value}/${bar.max}`;
}

const barLabel = (bar: WorkloadBar, offShift: boolean, full: boolean) =>
  `${bar.label}: ${bar.key === "time" && offShift ? "off shift" : `${bar.value} of ${bar.max}${bar.unit ? " minutes" : ""}`}${full ? ", full" : ""}`;

function BarRow({ bar, offShift }: { bar: WorkloadBar; offShift: boolean }) {
  const value = barValue(bar, offShift);
  const full = bar.full && !(bar.key === "time" && offShift);
  return (
    <View
      testID={`map-bar-${bar.key}`}
      accessible
      accessibilityLabel={barLabel(bar, offShift, full)}
      style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, height: 21 }}
    >
      <AppText variant="caption" color={colors.inkSoft} style={{ width: 66, fontWeight: "600" }}>
        {bar.label}
      </AppText>
      <ProgressBar value={bar.value} max={bar.max} height={7} color={full ? colors.danger : colors.ink} />
      <AppText variant="caption" color={colors.ink} style={{ width: 84, textAlign: "right", fontWeight: "600" }} testID={`map-bar-${bar.key}-value`}>
        {value}
      </AppText>
      <View style={{ width: 36, alignItems: "flex-start" }}>
        {full ? (
          <View style={{ backgroundColor: colors.dangerBg, borderRadius: radius.sm, paddingHorizontal: 5, height: 17, justifyContent: "center" }}>
            <AppText variant="caption" color={colors.danger} style={{ fontSize: 10, lineHeight: 12, fontWeight: "700" }} testID={`map-bar-${bar.key}-full`}>
              FULL
            </AppText>
          </View>
        ) : null}
      </View>
    </View>
  );
}

/**
 * The same bar on a short phone: half the width, the figure above the bar. Four bars then take two
 * rows, which leaves the height for the floor plan.
 */
function BarCell({ bar, offShift }: { bar: WorkloadBar; offShift: boolean }) {
  const value = barValue(bar, offShift);
  const full = bar.full && !(bar.key === "time" && offShift);
  return (
    <View testID={`map-bar-${bar.key}`} accessible accessibilityLabel={barLabel(bar, offShift, full)} style={{ width: "47.5%", gap: 3 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 5, height: 16 }}>
        <AppText variant="caption" color={colors.inkSoft} numberOfLines={1} style={{ fontWeight: "600" }}>
          {bar.label}
        </AppText>
        {full ? (
          <View style={{ backgroundColor: colors.dangerBg, borderRadius: radius.sm, paddingHorizontal: 4, height: 15, justifyContent: "center" }}>
            <AppText variant="caption" color={colors.danger} style={{ fontSize: 9.5, lineHeight: 12, fontWeight: "700" }} testID={`map-bar-${bar.key}-full`}>
              FULL
            </AppText>
          </View>
        ) : null}
        <AppText variant="caption" color={full ? colors.danger : colors.ink} numberOfLines={1} style={{ flex: 1, textAlign: "right", fontWeight: "600" }} testID={`map-bar-${bar.key}-value`}>
          {value}
        </AppText>
      </View>
      <View style={{ flexDirection: "row" }}>
        <ProgressBar value={bar.value} max={bar.max} height={6} color={full ? colors.danger : colors.ink} />
      </View>
    </View>
  );
}

export function WorkerPanel({ worker, board, onChange, compact = false }: { worker: BoardWorker; board: BoardResponseT; onChange: () => void; /** a short phone: see MapScreen */ compact?: boolean }) {
  const activity = workerActivity(worker, board);
  const now = useNow(activity.startedAt !== null);
  const bars = workloadBars(worker.role, worker.workload, worker.limits);
  const offShift = worker.shiftState !== "on";
  const next = nextRooms(worker, board);
  const shown = next.slice(0, 6);

  return (
    <Pressable
      testID="map-worker-panel"
      accessibilityRole="button"
      accessibilityLabel={`${worker.name}, ${STAFF_ROLE_LABELS[worker.role]}. Choose someone else`}
      onPress={onChange}
      style={({ pressed }) => ({ paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: 5, backgroundColor: pressed ? colors.canvas : colors.surface })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, paddingBottom: 2 }}>
        <Avatar initials={worker.initials} color={worker.avatarColor} size={40} />
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: spacing.sm }}>
            <AppText variant="subheading" numberOfLines={1} style={{ flexShrink: 1 }} testID="map-worker-name">
              {worker.name}
            </AppText>
            <AppText variant="caption" numberOfLines={1}>
              {STAFF_ROLE_LABELS[worker.role]}
            </AppText>
          </View>
          <AppText variant="small" numberOfLines={1} color={activity.working ? colors.success : offShift ? colors.danger : colors.muted} testID="map-worker-activity" style={{ fontWeight: activity.working ? "600" : "400" }}>
            {activity.text}
            {activity.startedAt !== null ? ` · ${formatElapsed(activity.startedAt, now)}` : ""}
          </AppText>
        </View>
        <View testID="map-worker-change" style={{ flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.chip, borderRadius: radius.pill, paddingHorizontal: spacing.md, height: 32 }}>
          <Ionicons name="swap-horizontal" size={15} color={colors.ink} />
          <AppText variant="caption" color={colors.ink} style={{ fontWeight: "600" }}>
            Change
          </AppText>
        </View>
      </View>

      {compact && bars.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", rowGap: 6 }}>
          {bars.map((bar) => (
            <BarCell key={bar.key} bar={bar} offShift={offShift} />
          ))}
        </View>
      ) : (
        bars.map((bar) => <BarRow key={bar.key} bar={bar} offShift={offShift} />)
      )}
      {worker.role === "maintenance" ? (
        <AppText variant="caption">Room, checkout and floor limits apply to housekeepers only.</AppText>
      ) : null}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, height: 24 }} testID="map-worker-next" accessible accessibilityLabel={next.length > 0 ? `Next rooms: ${next.join(", ")}` : "Nothing queued"}>
        <AppText variant="caption" color={colors.inkSoft} style={{ fontWeight: "600" }}>
          {/* a short phone has no "Cleans for Dana" label on the map; this row says which jobs the taps give */}
          {compact ? (worker.role === "maintenance" ? "Work orders next" : "Cleans next") : "Next"}
        </AppText>
        {shown.length === 0 ? <AppText variant="caption">Nothing queued</AppText> : null}
        {shown.map((number) => (
          <View key={number} style={{ backgroundColor: colors.chip, borderRadius: radius.sm, paddingHorizontal: 7, height: 22, justifyContent: "center" }}>
            <AppText variant="caption" color={colors.ink} style={{ fontWeight: "700" }}>
              {number}
            </AppText>
          </View>
        ))}
        {next.length > shown.length ? <AppText variant="caption">+{next.length - shown.length}</AppText> : null}
      </View>
    </Pressable>
  );
}
