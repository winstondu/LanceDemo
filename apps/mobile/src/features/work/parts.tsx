/** Small pieces shared by the work screens. */
import { Ionicons } from "@expo/vector-icons";
import { formatElapsed, jobTitle, JOB_STATE_LABELS, PRIORITY_LABELS, roomStatusLabel, statusCodeOf, type ActivityEvent, type Job, type JobKind, type MyJob, type Priority } from "@lance/shared";
import { useIsFocused } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { colors, jobStateColors, radius, spacing } from "@/theme";
import { AppText, Avatar, BannerSlot, Card, Pill, StatusBadge } from "@/ui";
import { useNow, usePersonLookup } from "./hooks";
import { agoLabel, JOB_KIND_LABELS } from "./logic";

const KIND_ICONS: Record<JobKind, keyof typeof Ionicons.glyphMap> = { clean: "sparkles-outline", work_order: "build-outline", strip: "bed-outline" };
export function KindIcon({ kind, size = 18, color = colors.inkSoft }: { kind: JobKind; size?: number; color?: string }) {
  return <Ionicons name={KIND_ICONS[kind]} size={size} color={color} />;
}

/**
 * The banner's place in the layout, claimed only while this screen is in front. Tabs and stacked
 * screens stay mounted behind the visible one, and must not swallow its banners.
 */
export function FocusedBannerSlot() {
  return useIsFocused() ? <BannerSlot /> : null;
}

export function Dot({ color, size = 8 }: { color: string; size?: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />;
}

const PRIORITY_DOTS: Record<Priority, string> = { high: "#D99A2B", standard: colors.faint, low: colors.line };
export function PriorityValue({ priority }: { priority: Priority }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
      <Dot color={PRIORITY_DOTS[priority]} />
      <AppText variant="bodyStrong">{PRIORITY_LABELS[priority]}</AppText>
    </View>
  );
}

/** "In progress · 4 min", "Completed", "Not started", with the state's one colour. */
export function StatePill({ job, short }: { job: Job; short?: boolean }) {
  const running = job.state === "in_progress" && job.startedAt !== null;
  const now = useNow(running, 5000);
  const { bg, fg } = jobStateColors(job.state);
  const minutes = running ? Math.floor(Math.max(0, now - job.startedAt!) / 60_000) : 0;
  const label = running && !short ? `${JOB_STATE_LABELS.in_progress} · ${minutes} min` : JOB_STATE_LABELS[job.state];
  const icon = job.state === "completed" ? <Ionicons name="checkmark" size={14} color={fg} /> : job.state === "in_progress" ? <Dot color={fg} size={7} /> : null;
  return <Pill label={label} bg={bg} fg={fg} icon={icon} />;
}

/** The running timer, computed from startedAt every second. */
export function ElapsedText({ startedAt, variant = "timer" }: { startedAt: number; variant?: "timer" | "bodyStrong" }) {
  const now = useNow(true);
  return (
    <AppText testID="work-timer" variant={variant} color={colors.success} style={{ fontVariant: ["tabular-nums"] }}>
      {formatElapsed(startedAt, now)}
    </AppText>
  );
}

/** A job on My work: room number, title, kind icon, room status and type. */
export function WorkCard({ item, onPress }: { item: MyJob; onPress: () => void }) {
  const { job, room } = item;
  const done = job.state === "completed";
  const title = jobTitle(job);
  return (
    <Card testID={`work-job-${job.id}`} onPress={onPress} dimmed={done} accessibilityLabel={`${room.number} ${title}, ${JOB_STATE_LABELS[job.state].toLowerCase()}, ${roomStatusLabel(room).toLowerCase()}`} style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm }}>
        <View style={{ backgroundColor: colors.chip, borderRadius: radius.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs }}>
          <AppText variant="roomNumber">{room.number}</AppText>
        </View>
        <View style={{ flex: 1 }} />
        {job.priority === "high" && !done ? <Pill label="High" icon={<Dot color={PRIORITY_DOTS.high} />} /> : null}
        {job.state === "not_started" ? null : <StatePill job={job} />}
      </View>
      <AppText variant="subheading" numberOfLines={2}>
        {title}
      </AppText>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: spacing.sm }}>
        <KindIcon kind={job.kind} />
        {job.kind === "strip" ? null : (
          <AppText variant="smallStrong" color={colors.inkSoft}>
            {JOB_KIND_LABELS[job.kind]}
          </AppText>
        )}
        <StatusBadge code={statusCodeOf(room)} withLabel />
        <AppText variant="small">{room.roomType}</AppText>
      </View>
    </Card>
  );
}

/** Collapsible section: title, count, chevron. */
export function Section({ title, count, children, testID }: { title: string; count: number; children: React.ReactNode; testID: string }) {
  const [open, setOpen] = useState(true);
  return (
    <View testID={testID} style={{ gap: spacing.md }}>
      <Pressable testID={`${testID}-toggle`} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${title}, ${count}`} onPress={() => setOpen(!open)} style={{ flexDirection: "row", alignItems: "center", gap: spacing.sm, minHeight: 32 }}>
        <AppText variant="subheading">{title}</AppText>
        <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" }}>
          <AppText variant="caption" color="#FFFFFF" testID={`${testID}-count`} style={{ fontWeight: "700" }}>
            {count}
          </AppText>
        </View>
        <Ionicons name={open ? "chevron-down" : "chevron-forward"} size={16} color={colors.muted} />
      </Pressable>
      {open ? children : null}
    </View>
  );
}

/** "Details | Activity": two halves of one pill. */
export function Segmented<K extends string>({ value, options, onChange }: { value: K; options: { key: K; label: string }[]; onChange: (key: K) => void }) {
  return (
    <View accessibilityRole="tablist" style={{ flexDirection: "row", backgroundColor: colors.chip, borderRadius: radius.pill, padding: 3 }}>
      {options.map(({ key, label }) => {
        const selected = key === value;
        return (
          <Pressable key={key} testID={`work-segment-${key}`} accessibilityRole="tab" accessibilityState={{ selected }} onPress={() => onChange(key)} style={{ flex: 1, minHeight: 40, alignItems: "center", justifyContent: "center", borderRadius: radius.pill, backgroundColor: selected ? colors.surface : "transparent" }}>
            <AppText variant="smallStrong" color={selected ? colors.ink : colors.muted}>
              {label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Events, newest first: the person, what happened, when. */
export function EventList({ events, onOpenJob }: { events: readonly ActivityEvent[]; onOpenJob?: (jobId: string) => void }) {
  const person = usePersonLookup();
  const now = useNow(true, 30_000);
  return (
    <View testID="work-events">
      {events.map((event) => {
        const who = person(event.actorId);
        const row = (
          <View style={{ flexDirection: "row", gap: spacing.md, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.line }}>
            {who ? <Avatar initials={who.initials} color={who.avatarColor} size={36} /> : <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: colors.chip }} />}
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="bodyStrong" style={{ fontSize: 15 }}>
                {event.message}
              </AppText>
              <AppText variant="small">
                {event.actorName} · {agoLabel(event.createdAt, now)}
              </AppText>
            </View>
          </View>
        );
        return onOpenJob ? (
          <Pressable key={event.id} testID={`work-event-${event.id}`} accessibilityRole="button" onPress={() => onOpenJob(event.jobId)}>
            {row}
          </Pressable>
        ) : (
          <View key={event.id}>{row}</View>
        );
      })}
    </View>
  );
}
