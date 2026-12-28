import { describe, expect, it } from "vitest";
import { DEMO_DATE, DEMO_NOW_MS, defaultShiftBounds, demoLocalTime, formatDemoTime, formatElapsed, formatShift } from "../src/index";

describe("demo clock", () => {
  it("is frozen at 9:41 AM hotel time on the demo date", () => {
    expect(new Date(DEMO_NOW_MS).toISOString()).toBe("2026-10-22T13:41:00.000Z");
    expect(formatDemoTime(DEMO_NOW_MS)).toBe("9:41 AM");
    expect(demoLocalTime(DEMO_DATE, 9, 41)).toBe(DEMO_NOW_MS);
  });
  it("puts the default shift at 5 AM – 1 PM", () => {
    const s = defaultShiftBounds();
    expect(formatShift(s.startsAt, s.endsAt)).toBe("5 AM – 1 PM");
    expect((s.endsAt - DEMO_NOW_MS) / 60_000).toBe(199);
  });
  it("formats elapsed timers", () => {
    expect(formatElapsed(0, 6_000)).toBe("0:06");
    expect(formatElapsed(0, 760_000)).toBe("12:40");
    expect(formatElapsed(0, 3_725_000)).toBe("1:02:05");
    expect(formatElapsed(10, 0)).toBe("0:00");
  });
});
