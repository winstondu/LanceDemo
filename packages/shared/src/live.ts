import { z } from "zod";
import {
  AccessRequestStateSchema,
  ActivityEventSchema,
  BoardRoomSchema,
  BoardWorkerSchema,
} from "./entities";

/**
 * Live WebSocket protocol. Both sockets speak JSON text frames.
 *
 *   GET /api/live/property/:propertyId   → PropertyDO   (signed-on phones of one hotel)
 *   GET /api/live/request/:requestId     → AccessRequestDO (the requester's phone)
 *
 * Browsers cannot set WebSocket headers, so the FIRST client message authenticates.
 * A socket that sends anything else first, or nothing within 10 s, is closed with
 * LIVE_CLOSE.UNAUTHENTICATED.
 *
 * Keep-alive: the client may send the text frame "ping"; the server answers "pong"
 * (handled by the Durable Object's auto-response, so it does not wake a hibernated object).
 */

export const LIVE_CLOSE = {
  /** Client: the app is closing / navigating away on purpose. On a request socket this cancels the request at once. */
  CLIENT_CLOSED: 4001,
  /** Server: first message was not a valid auth message, or the credentials were refused. */
  UNAUTHENTICATED: 4401,
  /** Server: the session ended (logout, reset, staff removed). */
  SESSION_ENDED: 4403,
  /** Server: the request is finished (decided or cancelled); no more events will come. */
  REQUEST_FINISHED: 4410,
  /** Browser default when a tab is closed or reloaded. Treated like CLIENT_CLOSED on request sockets. */
  GOING_AWAY: 1001,
} as const;

export const LIVE_PING = "ping";
export const LIVE_PONG = "pong";
/** How long a requester may stay disconnected before the request is cancelled. */
export const REQUEST_RECONNECT_GRACE_MS = 2 * 60_000;
/** Lifetime of an unscanned request code. */
export const REQUEST_CODE_TTL_MS = 10 * 60_000;
/** Lifetime of a one-time staff code (pre-approval or PIN reset). */
export const STAFF_CODE_TTL_MS = 7 * 24 * 60 * 60_000;
export const MAX_PIN_FAILURES = 5;

// ───────────── property socket ─────────────

/** First message on /api/live/property/:id. */
export const PropertyLiveAuthSchema = z.object({
  type: z.literal("auth"),
  /** Session token, exactly as sent in `Authorization: Bearer`. */
  token: z.string(),
  /** `<installationId>.<secret>`, exactly as sent in `X-Lance-Installation`. */
  installation: z.string(),
});
export type PropertyLiveAuth = z.infer<typeof PropertyLiveAuthSchema>;

const base = { revision: z.number().int().nonnegative() };

export const PropertyLiveMessageSchema = z.discriminatedUnion("type", [
  /** Sent once after a successful auth. If `revision` differs from the board the client holds, it reloads over REST. */
  z.object({ type: z.literal("ready"), ...base }),
  /**
   * Work data changed. `revision` is the hotel's new revision; it increases by exactly 1 per delta.
   * A client that sees a gap (revision > last + 1) reloads the board and its job lists over REST.
   * `rooms` and `workers` are complete replacements for the listed ids.
   */
  z.object({
    type: z.literal("board.delta"),
    ...base,
    rooms: z.array(BoardRoomSchema),
    workers: z.array(BoardWorkerSchema),
    activity: ActivityEventSchema.nullable(),
  }),
  /** Something changed that deltas do not describe (staff added, limits edited, partial reset): refetch everything. */
  z.object({ type: z.literal("board.invalidate"), ...base, reason: z.string() }),
  /**
   * Demo data was reset. scope "all" / "access" / "staff": the phone must forget its session
   * (and for "all" / "access" its installation) and return to the first screen.
   * scope "work": stay signed on, refetch everything.
   */
  z.object({ type: z.literal("demo.reset"), ...base, scope: z.enum(["all", "work", "staff", "access"]) }),
  /** This socket's session was ended by the server; the socket closes with SESSION_ENDED right after. */
  z.object({ type: z.literal("session.ended"), ...base, reason: z.string() }),
]);
export type PropertyLiveMessage = z.infer<typeof PropertyLiveMessageSchema>;
export type PropertyLiveMessageType = PropertyLiveMessage["type"];
/** A live message before PropertyDO stamps the revision on it. */
export type PropertyLiveEvent = PropertyLiveMessage extends infer M ? (M extends unknown ? Omit<M, "revision"> : never) : never;

// ───────────── request socket ─────────────

/** First message on /api/live/request/:id. */
export const RequestLiveAuthSchema = z.object({
  type: z.literal("auth"),
  /** `<installationId>.<secret>` of the phone that created the request. */
  installation: z.string(),
  /** The secret returned by POST /api/access-requests. Held in memory only. */
  connectSecret: z.string(),
});
export type RequestLiveAuth = z.infer<typeof RequestLiveAuthSchema>;

export const RequestLiveMessageSchema = z.discriminatedUnion("type", [
  /**
   * The whole state of the request. Sent after auth and again on every change:
   * code refreshed, admin opened it (status "reviewing"), decided, cancelled.
   * After a state with status "decided" or "cancelled" the server closes with REQUEST_FINISHED.
   */
  z.object({ type: z.literal("request.state"), state: AccessRequestStateSchema }),
]);
export type RequestLiveMessage = z.infer<typeof RequestLiveMessageSchema>;

export const LiveErrorSchema = z.object({ type: z.literal("error"), code: z.string(), message: z.string() });

export function livePropertyPath(propertyId: string): string {
  return `/api/live/property/${encodeURIComponent(propertyId)}`;
}
export function liveRequestPath(requestId: string): string {
  return `/api/live/request/${encodeURIComponent(requestId)}`;
}
