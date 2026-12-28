/**
 * The demo clock. Shift, time-left and "today" rules use a clock frozen at
 * 9:41 AM on a fixed demo date, so the demo behaves the same at any real time.
 * Cleaning timers (started_at / completed_at), code expiry and sessions use REAL time.
 *
 * The frozen instant is also stored per hotel in `properties.demo_now`; the server
 * always reads it from there and returns it in responses (`demoNow`). Client code must
 * use the `demoNow` it was given rather than this constant, so the seed stays the only
 * source of truth.
 */
export const DEMO_TIMEZONE = "America/New_York";
/** Offset of the demo timezone on the demo date (EDT), minutes east of UTC. */
export const DEMO_UTC_OFFSET_MINUTES = -240;
/** The service date, hotel-local, as YYYY-MM-DD. */
export const DEMO_DATE = "2026-10-22";
/** 9:41 AM hotel-local on DEMO_DATE, as UTC milliseconds. */
export const DEMO_NOW_MS = Date.UTC(2026, 9, 22, 9, 41) - DEMO_UTC_OFFSET_MINUTES * 60_000;
export const DEMO_CLOCK_LABEL = "9:41";

export const DEFAULT_SHIFT_START_HOUR = 5;
export const DEFAULT_SHIFT_END_HOUR = 13;

/** UTC ms of `hour:minute` hotel-local on `date` (YYYY-MM-DD) in the demo timezone. */
export function demoLocalTime(date: string, hour: number, minute = 0): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d, hour, minute) - DEMO_UTC_OFFSET_MINUTES * 60_000;
}

/** The default 5 AM – 1 PM shift on `date`. */
export function defaultShiftBounds(date: string = DEMO_DATE): { startsAt: number; endsAt: number } {
  return {
    startsAt: demoLocalTime(date, DEFAULT_SHIFT_START_HOUR),
    endsAt: demoLocalTime(date, DEFAULT_SHIFT_END_HOUR),
  };
}

/** "5:00 AM" style hotel-local time for a UTC ms instant. */
export function formatDemoTime(ms: number): string {
  const local = new Date(ms + DEMO_UTC_OFFSET_MINUTES * 60_000);
  const h24 = local.getUTCHours();
  const m = local.getUTCMinutes();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h24 < 12 ? "AM" : "PM"}`;
}

/** "5 AM – 1 PM" style label. */
export function formatShift(startsAt: number, endsAt: number): string {
  const short = (ms: number) => formatDemoTime(ms).replace(":00", "");
  return `${short(startsAt)} – ${short(endsAt)}`;
}

/** Elapsed timer text, "m:ss" or "h:mm:ss", for a running job. Uses REAL time. */
export function formatElapsed(startedAt: number, now: number): string {
  const total = Math.max(0, Math.floor((now - startedAt) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Hotel-local date (YYYY-MM-DD) of a UTC ms instant, in the demo timezone. `properties.demo_now` → service date. */
export function serviceDateAt(ms: number): string {
  return new Date(ms + DEMO_UTC_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}
