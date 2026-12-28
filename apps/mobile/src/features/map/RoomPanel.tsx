/**
 * OWNER: app-map. The status panel of the Select tool. It only shows information:
 * room number, type and status · the clean, its state and running timer · open work orders ·
 * notes · who is assigned. With no room selected it lists the crew and their progress.
 */
import { Ionicons } from "@expo/vector-icons";
import {
  CLEAN_CATEGORY_LABELS,
  formatElapsed,
  formatShift,
  jobTitle,
  JOB_STATE_LABELS,
  openWorkOrders,
  PRIORITY_LABELS,
  roomClean,
  roomStrip,
  roomTypeLabel,
  STAFF_ROLE_LABELS,
  statusCodeOf,
  type BoardResponseT,
  type BoardRoom,
  type BoardWorker,
  type Job,
} from "@lance/shared";
import { Pressable, ScrollView, View } from "react-native";
import { colors, radius, spacing } from "@/theme";
import { AppText, Avatar, Pill, SegmentBar, StatusBadge } from "@/ui";
import { useNow } from "./useNow";
import { workerActivity } from "./WorkerPanel";

function StatePill({ job, now }: { job: Job; now: number }) {
  if (job.state === "in_progress") {
    return (
      <Pill
        label={`In progress · ${job.startedAt !== null ? formatElapsed(job.startedAt, now) : "0:00"}`}
        bg={colors.successBg}
        fg={colors.success}
        icon={<Ionicons name="time-outline" size={14} color={colors.success} />}
      />
    );
  }
  if (job.state === "completed") return <Pill label="Completed" bg={colors.successBg} fg={colors.success} icon={<Ionicons name="checkmark" size={14} color={colors.success} />} />;
  return <Pill label={JOB_STATE_LABELS[job.state]} />;
}

function Assignee({ job, workersById }: { job: Job; workersById: ReadonlyMap<string, BoardWorker> }) {
  const worker = job.assigneeId ? workersById.get(job.assigneeId) : undefined;
  if (worker) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Avatar initials={worker.initials} color={worker.avatarColor} size={22} />
        <AppText variant="small" color={colors.ink} style={{ fontWeight: "600" }}>
          {worker.name}
        </AppText>
      </View>
    );
  }
  const open = job.state !== "completed";
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderStyle: "dashed", borderColor: open ? colors.danger : colors.faint, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name="person" size={11} color={open ? colors.danger : colors.faint} />
      </View>
      <AppText variant="small" color={open ? colors.danger : colors.muted} style={{ fontWeight: "600" }}>
        Nobody is assigned
      </AppText>
    </View>
  );
}

function JobBlock({ kind, title, detail, job, now, workersById, onOpen }: { kind: string; title: string; detail: string; job: Job; now: number; workersById: ReadonlyMap<string, BoardWorker>; onOpen?: (jobId: string) => void }) {
  return (
    <View testID={`map-room-job-${job.kind}`} style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: spacing.sm, gap: 5 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <AppText variant="label" style={{ fontSize: 11 }}>
            {kind}
          </AppText>
          <AppText variant="smallStrong" numberOfLines={1}>
            {title}
          </AppText>
        </View>
        <StatePill job={job} now={now} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm }}>
        <Assignee job={job} workersById={workersById} />
        <AppText variant="caption" numberOfLines={1} style={{ flexShrink: 1 }}>
          {detail}
        </AppText>
      </View>
      {job.notes.map((note) => (
        <View key={note.id} testID="map-room-note" style={{ backgroundColor: colors.canvas, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: 6 }}>
          <AppText variant="caption" color={colors.inkSoft} style={{ fontWeight: "600" }}>
            Note · {note.authorName}
          </AppText>
          <AppText variant="small" color={colors.ink}>
            {note.body}
          </AppText>
        </View>
      ))}
      {onOpen ? (
        <Pressable accessibilityRole="link" onPress={() => onOpen(job.id)} hitSlop={6} testID={`map-room-open-${job.kind}`} style={{ alignSelf: "flex-start" }}>
          <AppText variant="caption" color={colors.info} style={{ fontWeight: "600" }}>
            Open details ›
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

export function RoomPanel({ room, workersById, onOpenJob, onClose }: { room: BoardRoom; workersById: ReadonlyMap<string, BoardWorker>; onOpenJob?: (jobId: string) => void; onClose: () => void }) {
  const clean = roomClean(room.jobs);
  const strip = roomStrip(room.jobs);
  const workOrders = openWorkOrders(room.jobs);
  const now = useNow(room.jobs.some((j) => j.state === "in_progress"));
  return (
    <ScrollView testID="map-room-panel" style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, paddingBottom: spacing.sm }}>
        <AppText variant="roomNumber" testID="map-room-number" accessibilityRole="header">
          {room.number}
        </AppText>
        <View style={{ flex: 1 }}>
          <AppText variant="small" numberOfLines={1}>
            Floor {room.floorNumber} · {roomTypeLabel(room.roomType)}
          </AppText>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap", paddingTop: 2 }}>
            <StatusBadge code={statusCodeOf({ occupancy: room.occupancy, condition: room.condition, outOfOrder: false })} withLabel />
            {room.outOfOrder ? <StatusBadge code="OOO" withLabel /> : null}
            {room.inCleaning ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, height: 24, borderRadius: radius.sm, backgroundColor: colors.infoBg }} testID="map-room-in-cleaning">
                <Ionicons name="sparkles" size={12} color={colors.info} />
                <AppText variant="caption" color={colors.info} style={{ fontWeight: "700" }}>
                  In cleaning
                </AppText>
              </View>
            ) : null}
          </View>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Clear selection" onPress={onClose} hitSlop={8} testID="map-room-clear" style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: colors.chip, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="close" size={16} color={colors.ink} />
        </Pressable>
      </View>

      {clean ? (
        <JobBlock
          kind="Clean"
          title={`${jobTitle(clean)}${clean.category ? ` · ${CLEAN_CATEGORY_LABELS[clean.category]}` : ""}`}
          detail={`${clean.plannedMinutes} min planned`}
          job={clean}
          now={now}
          workersById={workersById}
          onOpen={onOpenJob}
        />
      ) : (
        <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingVertical: spacing.sm }} testID="map-room-no-clean">
          <AppText variant="small">No clean is planned for this room today.</AppText>
        </View>
      )}
      {workOrders.map((order) => (
        <JobBlock key={order.id} kind="Work order" title={jobTitle(order)} detail={`${PRIORITY_LABELS[order.priority]} priority · ${order.plannedMinutes} min`} job={order} now={now} workersById={workersById} onOpen={onOpenJob} />
      ))}
      {strip && strip.state !== "completed" ? <JobBlock kind="Strip" title="Strip the room" detail={`${strip.plannedMinutes} min planned`} job={strip} now={now} workersById={workersById} /> : null}
    </ScrollView>
  );
}

/** Nothing selected: the crew and their progress (this is what Housekeeping crew used to show). */
export function CrewPanel({ board }: { board: BoardResponseT }) {
  const crew = board.workers.filter((w) => w.role !== "supervisor");
  const now = useNow(crew.some((w) => w.currentJobId !== null));
  return (
    <ScrollView testID="map-crew-panel" style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: 4 }}>
        <AppText variant="smallStrong">Tap a room to see its status</AppText>
        <AppText variant="caption">
          {crew.filter((w) => w.shiftState === "on").length} of {crew.length} on shift
        </AppText>
      </View>
      {crew.map((worker) => {
        const activity = workerActivity(worker, board);
        const housekeeper = worker.role === "housekeeper";
        return (
          <View key={worker.id} testID={`map-crew-${worker.id}`} style={{ flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: 7, borderTopWidth: 1, borderTopColor: colors.line }}>
            <Avatar initials={worker.initials} color={worker.avatarColor} size={34} />
            <View style={{ flex: 1, gap: 3 }}>
              <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: spacing.sm }}>
                <AppText variant="smallStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {worker.name}
                </AppText>
                <AppText variant="caption" color={colors.ink} style={{ fontWeight: "700" }}>
                  {housekeeper ? `${worker.workload.roomsDone} of ${worker.workload.rooms}` : `${worker.workload.openJobs} open`}
                </AppText>
              </View>
              {housekeeper ? <SegmentBar done={worker.workload.roomsDone} total={worker.workload.rooms} /> : null}
              <View style={{ flexDirection: "row", justifyContent: "space-between", gap: spacing.sm }}>
                <AppText variant="caption" numberOfLines={1} color={activity.working ? colors.success : worker.shiftState === "on" ? colors.muted : colors.danger} style={{ flexShrink: 1 }}>
                  {housekeeper ? "" : `${STAFF_ROLE_LABELS[worker.role]} · `}
                  {activity.text}
                  {activity.startedAt !== null ? ` · ${formatElapsed(activity.startedAt, now)}` : ""}
                </AppText>
                <AppText variant="caption">{worker.shift ? formatShift(worker.shift.startsAt, worker.shift.endsAt) : "No shift"}</AppText>
              </View>
            </View>
          </View>
        );
      })}
    </ScrollView>
  );
}
