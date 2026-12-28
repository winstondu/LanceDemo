/**
 * Pure rules behind the work screens: order, filters, search, wording. No React here, so
 * e2e/work/logic.test.ts can run them directly.
 */
import {
  DEMO_DATE,
  formatDemoTime,
  jobTitle,
  roomStatusLabel,
  roomTypeLabel,
  serviceDateAt,
  STAFF_ROLE_LABELS,
  type ActivityEvent,
  type Job,
  type JobActionResponseT,
  type JobKind,
  type MyJob,
  type Priority,
  type StaffRole,
  type WorkOrderSource,
} from "@lance/shared";

export const JOB_KIND_LABELS: Record<JobKind, string> = { clean: "Clean", work_order: "Work order", strip: "Strip" };
export const SOURCE_LABELS: Record<WorkOrderSource, string> = { guest: "Reported by a guest", staff: "Reported by staff", inspection: "Found on inspection" };

/** The noun on the main buttons: "Start clean", "Complete work order". */
export function jobNoun(kind: JobKind): string {
  return JOB_KIND_LABELS[kind].toLowerCase();
}

// ───────────── order ─────────────

const PRIORITY_RANK: Record<Priority, number> = { high: 0, standard: 1, low: 2 };

/** In progress first, then dirty rooms (work orders: most urgent), then by room number. */
export function compareOpen(a: MyJob, b: MyJob): number {
  const running = Number(b.job.state === "in_progress") - Number(a.job.state === "in_progress");
  if (running) return running;
  if (a.job.kind === "work_order" && b.job.kind === "work_order") {
    const urgent = PRIORITY_RANK[a.job.priority] - PRIORITY_RANK[b.job.priority];
    if (urgent) return urgent;
  } else {
    const dirty = Number(b.room.condition === "dirty") - Number(a.room.condition === "dirty");
    if (dirty) return dirty;
  }
  return a.room.number.localeCompare(b.room.number, "en", { numeric: true }) || a.job.id.localeCompare(b.job.id);
}

/** Done today: the latest first, so what was just completed is on top. */
export function compareDone(a: MyJob, b: MyJob): number {
  return (b.job.completedAt ?? 0) - (a.job.completedAt ?? 0) || a.room.number.localeCompare(b.room.number, "en", { numeric: true });
}

// ───────────── filters and search ─────────────

export interface WorkFilter {
  key: string;
  label: string;
  match: (item: MyJob) => boolean;
}
const ALL: WorkFilter = { key: "all", label: "All", match: () => true };

/** Categories are Checkout and Stayover (the demo's "Refresh" chip mixed a clean type with a category). */
export function filtersFor(role: StaffRole): WorkFilter[] {
  if (role === "housekeeper") {
    return [
      ALL,
      { key: "checkout", label: "Checkout", match: ({ job }) => job.category === "checkout" },
      { key: "stayover", label: "Stayover", match: ({ job }) => job.category === "stayover" },
    ];
  }
  if (role === "maintenance") {
    return [
      ALL,
      { key: "high", label: "High priority", match: ({ job }) => job.priority === "high" },
      { key: "guest", label: "From guests", match: ({ job }) => job.source === "guest" },
    ];
  }
  return [
    ALL,
    { key: "strip", label: "Strips", match: ({ job }) => job.kind === "strip" },
    { key: "work_order", label: "Work orders", match: ({ job }) => job.kind === "work_order" },
  ];
}

export function matchesSearch({ job, room }: MyJob, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = [room.number, room.roomType, roomTypeLabel(room.roomType), roomStatusLabel(room), jobTitle(job), JOB_KIND_LABELS[job.kind], job.category, job.description]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return words.every((word) => text.includes(word));
}

// ───────────── sections ─────────────

export interface WorkSection {
  key: string;
  title: string;
  items: MyJob[];
  done: boolean;
}
const OWN_KIND: Record<StaffRole, JobKind | null> = { housekeeper: "clean", maintenance: "work_order", supervisor: null };

/** "Assigned to you" for the role's own kind of work, a named section for any other kind, then "Done today". */
export function sectionsFor(role: StaffRole, items: readonly MyJob[]): WorkSection[] {
  const open = items.filter(({ job }) => job.state !== "completed").sort(compareOpen);
  const done = items.filter(({ job }) => job.state === "completed").sort(compareDone);
  const own = OWN_KIND[role];
  const titles: Record<JobKind, string> = { clean: "Cleans", work_order: "Work orders", strip: "Strips" };
  const kinds: JobKind[] = role === "maintenance" ? ["work_order", "clean", "strip"] : ["clean", "work_order", "strip"];
  const sections: WorkSection[] = [];
  for (const kind of kinds) {
    const ofKind = open.filter(({ job }) => job.kind === kind);
    if (ofKind.length > 0) sections.push({ key: kind, title: kind === own ? "Assigned to you" : titles[kind], items: ofKind, done: false });
  }
  if (done.length > 0) sections.push({ key: "done", title: "Done today", items: done, done: true });
  return sections;
}

// ───────────── wording ─────────────

/** "103 completed" · "3 rooms left on your board." / "305 AC not cooling completed" · "Filed and off your list." */
export function completedBanner({ job, room, remaining }: Pick<JobActionResponseT, "job" | "room" | "remaining">): { title: string; body: string } {
  if (job.kind === "work_order") return { title: `${room.number} ${jobTitle(job)} completed`, body: "Filed and off your list." };
  const one = job.kind === "clean" ? "room" : "job";
  const body = remaining === 0 ? "Nothing left on your board." : `${remaining} ${remaining === 1 ? one : `${one}s`} left on your board.`;
  return { title: job.kind === "strip" ? `${room.number} strip completed` : `${room.number} completed`, body };
}

/** The notice for the person whose list changed because someone else assigned, moved or removed work. */
export function assignmentNotice(event: ActivityEvent, staffId: string): { title: string; body: string } | null {
  if (event.actorId === staffId) return null;
  const before = event.before?.assigneeId ?? null;
  const after = event.after?.assigneeId ?? null;
  if (before === after) return null;
  const what = event.jobKind === "work_order" ? `Work order in ${event.roomNumber}` : event.roomNumber;
  const by = event.actorName.split(" ")[0];
  if (after === staffId) return { title: `${what} is now yours`, body: `Assigned by ${by}.` };
  if (before === staffId) return { title: `${what} is off your list`, body: after ? `Moved to someone else by ${by}.` : `Taken off by ${by}.` };
  return null;
}

/** Events a person cares about in their own feed: what they did, and what happened to work they had or got. */
export function concernsPerson(event: ActivityEvent, staffId: string): boolean {
  return event.actorId === staffId || event.before?.assigneeId === staffId || event.after?.assigneeId === staffId;
}

// ───────────── time ─────────────

const MINUTE = 60_000;
/**
 * A clock time for a stored instant. Seeded history sits on the demo date and reads in hotel time;
 * everything done during the demo is real time and reads in the phone's own time zone.
 */
export function clockLabel(ms: number): string {
  if (serviceDateAt(ms) === DEMO_DATE) return formatDemoTime(ms);
  return new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/**
 * "Just now", "4 min ago", "2 h ago". Work done during the demo is always relative, because the
 * demo clock stands at 9:41 while real time runs. Older (seeded) history gets a clock time.
 */
export function agoLabel(ms: number, now: number): string {
  const minutes = Math.floor((now - ms) / MINUTE);
  if (minutes < 1 && minutes > -5) return "Just now";
  if (minutes >= 1 && minutes < 60) return `${minutes} min ago`;
  if (minutes >= 60 && minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return clockLabel(ms);
}

/** "2026-10-22" → "Oct 22". Dates are hotel-local, so no time zone may touch them. */
export function dateLabel(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function checkoutLabel(checkoutDate: string | null, serviceDate: string): string {
  if (!checkoutDate) return "No checkout";
  return checkoutDate === serviceDate ? `Today · ${dateLabel(checkoutDate)}` : dateLabel(checkoutDate);
}

/** Whole minutes a finished job took. */
export function minutesTaken(job: Job): number | null {
  if (!job.startedAt || !job.completedAt || job.completedAt < job.startedAt) return null;
  return Math.max(1, Math.round((job.completedAt - job.startedAt) / MINUTE));
}

export function roleLabel(role: StaffRole): string {
  return STAFF_ROLE_LABELS[role];
}
