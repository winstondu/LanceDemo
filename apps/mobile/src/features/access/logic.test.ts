import type { AccessRequestState } from "@lance/shared";
import { describe, expect, it } from "vitest";
import { codeFromQr, countdown, decisionSummary, formatCodeInput, isCompleteCode, pressPinKey, requestOutcome, reviewChoices, timeLeft } from "./logic";

const hotel = { id: "p1", name: "Demo Hotel", timezone: "UTC", floorCount: 5, roomCount: 58 };
const state = (patch: Partial<AccessRequestState>): AccessRequestState => ({
  requestId: "r1",
  status: "decided",
  wantsPhone: true,
  wantsUser: true,
  code: null,
  codeExpiresAt: null,
  phoneDecision: null,
  userDecision: null,
  property: null,
  staff: null,
  setupCode: null,
  ...patch,
});

describe("codes", () => {
  it("formats while typing", () => {
    expect(formatCodeInput("k7m2")).toBe("K7M2");
    expect(formatCodeInput("k7m29")).toBe("K7M2-9");
    expect(formatCodeInput(" k7m2 9qxp extra")).toBe("K7M2-9QXP");
    expect(isCompleteCode("K7M2-9QX")).toBe(false);
    expect(isCompleteCode("k7m29qxp")).toBe(true);
  });
  it("accepts only request codes from a QR", () => {
    expect(codeFromQr("K7M2-9QXP")).toBe("K7M2-9QXP");
    expect(codeFromQr("https://example.com/K7M2-9QXP")).toBeNull();
    expect(codeFromQr("WIFI:S:x;;")).toBeNull();
  });
});

describe("times", () => {
  it("counts down and never goes negative", () => {
    expect(countdown(600_000, 0)).toBe("10:00");
    expect(countdown(61_000, 0)).toBe("1:01");
    expect(countdown(0, 5_000)).toBe("0:00");
  });
  it("words the time left", () => {
    expect(timeLeft(7 * 86_400_000, 1_000)).toBe("7 days");
    expect(timeLeft(5 * 3_600_000, 0)).toBe("5 hours");
    expect(timeLeft(1, 0)).toBe("less than an hour");
  });
});

describe("PIN keys", () => {
  it("takes four digits and goes back", () => {
    expect([..."12345"].reduce(pressPinKey, "")).toBe("1234");
    expect(pressPinKey("12", "back")).toBe("1");
    expect(pressPinKey("", "back")).toBe("");
    expect(pressPinKey("1", "x")).toBe("1");
  });
});

describe("requester outcome", () => {
  it("waits for a decision", () => {
    expect(requestOutcome(state({ status: "reviewing" }))).toBeNull();
    expect(requestOutcome(state({ status: "cancelled" }))).toBeNull();
  });
  it("maps every decision", () => {
    expect(requestOutcome(state({ phoneDecision: "approved", userDecision: "approved", property: hotel, setupCode: "ABCD-EFGH" }))).toEqual({
      kind: "create-pin",
      propertyId: "p1",
      setupCode: "ABCD-EFGH",
    });
    expect(requestOutcome(state({ wantsPhone: false, userDecision: "approved", property: hotel, setupCode: "ABCD-EFGH" }))?.kind).toBe("create-pin");
    expect(requestOutcome(state({ phoneDecision: "approved", userDecision: "rejected", property: hotel }))?.kind).toBe("person-rejected");
    expect(requestOutcome(state({ wantsUser: false, phoneDecision: "approved", property: hotel }))?.kind).toBe("phone-approved");
    expect(requestOutcome(state({ phoneDecision: "rejected", userDecision: "rejected" }))?.kind).toBe("rejected");
    expect(requestOutcome(state({ wantsPhone: false, userDecision: "rejected", property: hotel }))?.kind).toBe("rejected");
  });
});

describe("admin choices", () => {
  it("never offers approving only the person of a combined request", () => {
    const choices = reviewChoices({ wantsPhone: true, wantsUser: true });
    expect(choices.map((c) => c.id)).toEqual(["approve", "approve-phone", "reject"]);
    expect(choices.some((c) => c.decision.user === "approved" && c.decision.phone !== "approved")).toBe(false);
  });
  it("sends a decision exactly for the parts requested", () => {
    expect(reviewChoices({ wantsPhone: true, wantsUser: false }).map((c) => c.decision)).toEqual([
      { phone: "approved", user: null },
      { phone: "rejected", user: null },
    ]);
    expect(reviewChoices({ wantsPhone: false, wantsUser: true }).map((c) => c.decision)).toEqual([
      { phone: null, user: "approved" },
      { phone: null, user: "rejected" },
    ]);
  });
  it("summarises", () => {
    expect(decisionSummary({ phoneDecision: "approved", userDecision: "rejected", hotel: "Demo Hotel", person: "Nina" })).toEqual({
      title: "Phone approved for Demo Hotel",
      body: "Nina was not approved.",
    });
  });
});
