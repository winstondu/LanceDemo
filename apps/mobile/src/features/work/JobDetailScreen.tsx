/**
 * OWNER: app-work. One clean, work order or strip (frames/05, 06 and 13): state, facts, notes,
 * activity, and Start / Complete / Stop for the person it is assigned to.
 */
import {
  CLEAN_CATEGORY_LABELS,
  CLEAN_TYPE_LABELS,
  jobTitle,
  roomTypeLabel,
  statusCodeOf,
  type JobDetailResponseT,
} from "@lance/shared";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { routes } from "@/navigation/routes";
import { useStaffSession } from "@/state/phone";
import { colors, radius, spacing } from "@/theme";
import { AppText, Avatar, Button, Card, EmptyState, ErrorState, FactRow, IconButton, InlineError, Loading, Screen, Sheet, showBanner, StatusBadge, TextField } from "@/ui";
import { describeWorkError, useAddNote, useJob, useJobAction, useNow, usePersonLookup } from "./hooks";
import { agoLabel, checkoutLabel, completedBanner, JOB_KIND_LABELS, jobNoun, minutesTaken, SOURCE_LABELS } from "./logic";
import { Dot, ElapsedText, EventList, FocusedBannerSlot, KindIcon, PriorityValue, Segmented, StatePill } from "./parts";

export default function JobDetailScreen() {
  const { jobId = "" } = useLocalSearchParams<{ jobId: string }>();
  // Keyed, so a half-written note or an error never carries over to another job.
  return <JobDetail key={jobId} jobId={jobId} />;
}

function JobDetail({ jobId }: { jobId: string }) {
  const router = useRouter();
  const { staff } = useStaffSession();
  const query = useJob(jobId);
  const action = useJobAction(jobId);
  const [tab, setTab] = useState<"details" | "activity">("details");
  const [confirmStop, setConfirmStop] = useState(false);

  const goBack = () => (router.canGoBack() ? router.back() : router.replace(routes.work));
  const detail = query.data;
  const top = (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.xl, paddingVertical: spacing.md, minHeight: 64 }}>
      <IconButton icon="chevron-back" label="Back" onPress={goBack} testID="header-back" />
      {detail ? (
        <View testID="work-state">
          <StatePill job={detail.job} />
        </View>
      ) : null}
    </View>
  );
  if (!detail) {
    return (
      <Screen header={top} testID="job-screen">
        {query.error ? <ErrorState error={query.error} onRetry={() => void query.refetch()} /> : <Loading />}
      </Screen>
    );
  }

  const { job, room, assignee } = detail;
  const mine = job.assigneeId === staff.id;
  const noun = jobNoun(job.kind);
  const running = job.state === "in_progress" && job.startedAt !== null;

  const start = () => action.mutate("start");
  const complete = () =>
    action.mutate("complete", {
      onSuccess: (result) => {
        showBanner({ ...completedBanner(result), tone: "success" });
        goBack();
      },
    });
  const stop = () => {
    setConfirmStop(false);
    action.mutate("stop", { onSuccess: () => showBanner({ title: `${room.number} ${noun} stopped`, body: "It's back to Not started and still on your list." }) });
  };

  const footer = (
    <>
      <InlineError message={action.error ? describeWorkError(action.error) : null} />
      {job.state === "completed" ? null : !mine ? (
        <AppText variant="small" center testID="work-not-yours">
          {assignee ? `Assigned to ${assignee.name}. Only they can start or complete it.` : "Nobody has this yet. A supervisor can assign it from the map."}
        </AppText>
      ) : job.state === "not_started" ? (
        <Button testID="work-start" label={`Start ${noun}`} onPress={start} loading={action.isPending} />
      ) : (
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          <Button testID="work-complete" label={`Complete ${noun}`} onPress={complete} loading={action.isPending && action.variables === "complete"} disabled={action.isPending} style={{ flex: 1 }} />
          <Button testID="work-stop" label="Stop" variant="secondary" onPress={() => setConfirmStop(true)} loading={action.isPending && action.variables === "stop"} disabled={action.isPending} />
        </View>
      )}
    </>
  );

  return (
    <>
      <Screen
        testID="job-screen"
        scroll
        header={
          <>
            {top}
            <FocusedBannerSlot />
            {running ? (
              <View testID="work-running" style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: colors.successBg, paddingHorizontal: spacing.xl, paddingVertical: spacing.md }}>
                <Dot color={colors.success} />
                <AppText variant="subheading" color={colors.success} style={{ flex: 1 }}>
                  In progress
                </AppText>
                <ElapsedText startedAt={job.startedAt!} />
              </View>
            ) : null}
          </>
        }
        footer={job.state === "completed" && !action.error ? undefined : footer}
        contentStyle={{ gap: spacing.lg, paddingTop: running ? spacing.lg : 0 }}
      >
        <View style={{ gap: spacing.xs }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <KindIcon kind={job.kind} size={14} color={colors.muted} />
            <AppText variant="label">{JOB_KIND_LABELS[job.kind]}</AppText>
          </View>
          <View style={{ flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", columnGap: spacing.md }}>
            <AppText variant="title" style={{ fontSize: 32, lineHeight: 38 }} testID="work-room-number">
              {room.number}
            </AppText>
            <AppText variant="heading" style={{ flexShrink: 1 }}>
              {job.kind === "clean" ? `${jobTitle(job)} · ${roomTypeLabel(room.roomType)}` : job.kind === "strip" ? roomTypeLabel(room.roomType) : jobTitle(job)}
            </AppText>
          </View>
        </View>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { key: "details", label: "Details" },
            { key: "activity", label: "Activity" },
          ]}
        />
        {tab === "details" ? (
          <>
            {job.description ? <AppText variant="body">{job.description}</AppText> : null}
            {job.kind === "strip" && job.state !== "completed" ? <AppText variant="small">Take the used linen out. This closes by itself when the room's clean is completed.</AppText> : null}
            <Facts detail={detail} />
            <Notes detail={detail} />
          </>
        ) : query.isPlaceholderData ? (
          <Loading />
        ) : detail.activity.length === 0 ? (
          <EmptyState title="No activity yet" body="Starts, completions, moves and notes appear here." />
        ) : (
          <EventList events={detail.activity} />
        )}
      </Screen>
      <Sheet
        testID="work-stop-sheet"
        visible={confirmStop && running}
        onClose={() => setConfirmStop(false)}
        title={`Stop this ${noun}?`}
        footer={
          <View style={{ gap: spacing.sm }}>
            <Button testID="work-stop-confirm" label={`Stop ${noun}`} onPress={stop} />
            <Button testID="work-stop-cancel" label="Keep going" variant="secondary" onPress={() => setConfirmStop(false)} />
          </View>
        }
      >
        <AppText variant="body">The timer is cleared and {room.number} goes back to Not started. It stays on your list.</AppText>
      </Sheet>
    </>
  );
}

function Facts({ detail: { job, room, assignee } }: { detail: JobDetailResponseT }) {
  const { staff, property } = useStaffSession();
  const person = assignee ? (
    <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
      <Avatar initials={assignee.initials} color={assignee.avatarColor} size={26} />
      <AppText variant="bodyStrong" style={{ fontSize: 15, flexShrink: 1 }}>
        {assignee.id === staff.id && job.kind !== "clean" ? "You" : assignee.name}
      </AppText>
    </View>
  ) : (
    "Unassigned"
  );
  const taken = minutesTaken(job);
  const now = useNow(true, 30_000);
  const rows: [string, React.ReactNode][] = [["Priority", <PriorityValue key="p" priority={job.priority} />]];
  if (job.kind === "work_order") rows.push(["Area", `Guestroom · ${room.number}`]);
  rows.push([job.kind === "clean" ? "Cleaned by" : "Assignee", person], ["Planned", `${job.plannedMinutes} min`]);
  if (job.kind === "clean") {
    if (job.cleanType) rows.push(["Clean type", CLEAN_TYPE_LABELS[job.cleanType]]);
    if (job.category) rows.push(["Category", CLEAN_CATEGORY_LABELS[job.category]]);
  }
  rows.push(["Room type", `${room.roomType} · ${roomTypeLabel(room.roomType)}`], ["Room status", <StatusBadge key="s" code={statusCodeOf(room)} withLabel />]);
  if (job.kind === "clean") rows.push(["Checkout", checkoutLabel(room.checkoutDate, property.serviceDate)]);
  if (job.startedAt) rows.push(["Started", agoLabel(job.startedAt, now)]);
  if (job.completedAt) rows.push(["Completed", `${agoLabel(job.completedAt, now)}${taken ? ` · took ${taken} min` : ""}`]);
  if (job.kind === "work_order") {
    rows.push(["Created", agoLabel(job.createdAt, now)]);
    if (job.source) rows.push(["Source", SOURCE_LABELS[job.source]]);
  }
  return (
    <Card style={{ padding: 0 }} testID="work-facts">
      {rows.map(([label, value], index) => (
        <FactRow key={label} label={label} value={value} last={index === rows.length - 1} />
      ))}
    </Card>
  );
}

function Notes({ detail: { job } }: { detail: JobDetailResponseT }) {
  const [draft, setDraft] = useState("");
  const add = useAddNote(job.id);
  const person = usePersonLookup();
  const now = useNow(job.notes.length > 0, 30_000);
  const save = () => add.mutate(draft.trim(), { onSuccess: () => setDraft("") });
  return (
    <View style={{ gap: spacing.md }} testID="work-notes">
      <AppText variant="label">Notes</AppText>
      {job.notes.map((note) => {
        const author = person(note.authorId);
        return (
          <View key={note.id} style={{ flexDirection: "row", gap: spacing.md }}>
            {author ? <Avatar initials={author.initials} color={author.avatarColor} size={32} /> : null}
            <View style={{ flex: 1, backgroundColor: colors.canvas, borderRadius: radius.md, padding: spacing.md, gap: 2 }}>
              <AppText variant="body">{note.body}</AppText>
              <AppText variant="small">
                {note.authorName} · {agoLabel(note.createdAt, now)}
              </AppText>
            </View>
          </View>
        );
      })}
      <TextField testID="work-note-input" accessibilityLabel="Add a note" placeholder="Shared with the supervisor's map." multiline maxLength={2000} value={draft} onChangeText={setDraft} style={{ minHeight: 88, paddingTop: spacing.md, textAlignVertical: "top" }} />
      <InlineError message={add.error ? describeWorkError(add.error) : null} />
      {draft.trim() ? <Button testID="work-note-save" label="Add note" variant="secondary" size="medium" onPress={save} loading={add.isPending} /> : null}
    </View>
  );
}
