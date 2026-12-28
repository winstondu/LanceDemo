/**
 * Live sockets (protocol: @lance/shared live.ts).
 *
 *   PropertyLiveClient  one per signed-on staff session; started by <LiveBridge/> in the root layout.
 *                       Feature code does not create it: use `useLiveMessage` (live-hooks.tsx).
 *   RequestLiveClient   one per access request, created by the request-code screen.
 *
 * Both authenticate with the first message, answer drops by reconnecting with backoff, and send a
 * "ping" text frame every 25 s.
 */
import {
  LIVE_CLOSE,
  LIVE_PING,
  LIVE_PONG,
  PropertyLiveMessageSchema,
  RequestLiveMessageSchema,
  livePropertyPath,
  liveRequestPath,
  type AccessRequestState,
  type PropertyLiveMessage,
} from "@lance/shared";
import { liveOrigin } from "./config";

export type LiveStatus = "connecting" | "open" | "reconnecting" | "closed";

const PING_INTERVAL_MS = 25_000;
const BACKOFF_MS = [500, 1_000, 2_000, 4_000, 8_000];

abstract class ReconnectingSocket {
  protected socket: WebSocket | null = null;
  protected stopped = false;
  private attempts = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  status: LiveStatus = "connecting";
  private readonly statusListeners = new Set<(status: LiveStatus) => void>();

  protected abstract url(): string;
  protected abstract authMessage(): unknown;
  protected abstract onText(text: string): void;
  /** Return false to stop reconnecting after this close. */
  protected abstract shouldReconnect(code: number): boolean;
  protected onOpenAgain(): void {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  onStatus(listener: (status: LiveStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  protected setStatus(status: LiveStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of [...this.statusListeners]) listener(status);
  }

  private connect(): void {
    if (this.stopped) return;
    const socket = new WebSocket(this.url());
    this.socket = socket;
    socket.onopen = () => {
      socket.send(JSON.stringify(this.authMessage()));
      this.pingTimer = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) socket.send(LIVE_PING);
      }, PING_INTERVAL_MS);
    };
    socket.onmessage = (event) => {
      if (typeof event.data !== "string" || event.data === LIVE_PONG) return;
      if (this.attempts > 0) this.onOpenAgain();
      this.attempts = 0;
      this.setStatus("open");
      this.onText(event.data);
    };
    socket.onclose = (event) => {
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      if (this.socket === socket) this.socket = null;
      if (this.stopped || !this.shouldReconnect(event.code)) {
        this.setStatus("closed");
        return;
      }
      this.setStatus("reconnecting");
      const delay = BACKOFF_MS[Math.min(this.attempts, BACKOFF_MS.length - 1)]!;
      this.attempts++;
      this.retryTimer = setTimeout(() => this.connect(), delay);
    };
    socket.onerror = () => {
      // onclose follows
    };
  }

  /** Close for good. `code` defaults to LIVE_CLOSE.CLIENT_CLOSED ("the app is closing on purpose"). */
  stop(code: number = LIVE_CLOSE.CLIENT_CLOSED): void {
    this.stopped = true;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.retryTimer = null;
    this.pingTimer = null;
    try {
      this.socket?.close(code, "client closed");
    } catch {
      // not open
    }
    this.socket = null;
    this.setStatus("closed");
  }

  /** For tests and demos: drop the connection as a network failure would, and let it reconnect. */
  simulateDrop(): void {
    try {
      this.socket?.close(4000, "simulated drop");
    } catch {
      // not open
    }
  }
}

// ───────────── hotel socket ─────────────

export interface PropertyLiveOptions {
  propertyId: string;
  token: string;
  /** "<installationId>.<secret>" */
  installation: string;
  onMessage: (message: PropertyLiveMessage) => void;
  /**
   * The client may have missed something: first connect, reconnect, or a gap in revisions.
   * Reload everything over REST.
   */
  onResync: (reason: "connected" | "reconnected" | "gap") => void;
  /** The server refused or ended the session; the socket will not reconnect. */
  onSessionEnded: () => void;
}

export class PropertyLiveClient extends ReconnectingSocket {
  /** Revision of the last message seen; deltas must arrive as last + 1. */
  private lastRevision: number | null = null;
  constructor(private readonly options: PropertyLiveOptions) {
    super();
  }
  protected url(): string {
    return `${liveOrigin()}${livePropertyPath(this.options.propertyId)}`;
  }
  protected authMessage(): unknown {
    return { type: "auth", token: this.options.token, installation: this.options.installation };
  }
  protected shouldReconnect(code: number): boolean {
    if (code === LIVE_CLOSE.UNAUTHENTICATED || code === LIVE_CLOSE.SESSION_ENDED) {
      this.options.onSessionEnded();
      return false;
    }
    return true;
  }
  protected onText(text: string): void {
    let parsed;
    try {
      parsed = PropertyLiveMessageSchema.safeParse(JSON.parse(text));
    } catch {
      return;
    }
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.type === "ready") {
      const reason = this.lastRevision === null ? "connected" : "reconnected";
      this.lastRevision = message.revision;
      this.options.onResync(reason);
      return;
    }
    if (message.type === "board.delta") {
      const expected = this.lastRevision === null ? null : this.lastRevision + 1;
      this.lastRevision = Math.max(this.lastRevision ?? 0, message.revision);
      if (expected !== null && message.revision > expected) {
        this.options.onResync("gap");
        return;
      }
      if (expected !== null && message.revision < expected) return; // an old delta, already covered
    }
    this.options.onMessage(message);
  }
}

// ───────────── access request socket ─────────────

export interface RequestLiveOptions {
  requestId: string;
  connectSecret: string;
  /** "<installationId>.<secret>" */
  installation: string;
  /** The whole state, after connecting and on every change. */
  onState: (state: AccessRequestState) => void;
  /** The socket ended for good without a final state (refused, or the request no longer exists). */
  onGone: () => void;
}

/**
 * The requester's socket. Closing the app must cancel the request at once, so `start()` also
 * registers a `pagehide` handler (web) that closes with LIVE_CLOSE.CLIENT_CLOSED. Call
 * `cancel()` when the person leaves the screen; a dropped connection reconnects by itself and
 * the server keeps the request for two minutes.
 */
export class RequestLiveClient extends ReconnectingSocket {
  private finished = false;
  private removePageHide: (() => void) | null = null;
  constructor(private readonly options: RequestLiveOptions) {
    super();
  }
  override start(): void {
    super.start();
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const onPageHide = () => this.stop(LIVE_CLOSE.CLIENT_CLOSED);
      window.addEventListener("pagehide", onPageHide);
      this.removePageHide = () => window.removeEventListener("pagehide", onPageHide);
    }
  }
  protected url(): string {
    return `${liveOrigin()}${liveRequestPath(this.options.requestId)}`;
  }
  protected authMessage(): unknown {
    return { type: "auth", installation: this.options.installation, connectSecret: this.options.connectSecret };
  }
  protected shouldReconnect(code: number): boolean {
    if (this.finished) return false;
    if (code === LIVE_CLOSE.UNAUTHENTICATED || code === LIVE_CLOSE.REQUEST_FINISHED) {
      this.options.onGone();
      return false;
    }
    return true;
  }
  protected onText(text: string): void {
    let parsed;
    try {
      parsed = RequestLiveMessageSchema.safeParse(JSON.parse(text));
    } catch {
      return;
    }
    if (!parsed.success) return;
    const { state } = parsed.data;
    if (state.status === "decided" || state.status === "cancelled") this.finished = true;
    this.options.onState(state);
  }
  /** Leave the request on purpose (back button, "start again"): the server cancels it immediately. */
  cancel(): void {
    this.stop(LIVE_CLOSE.CLIENT_CLOSED);
  }
  override stop(code: number = LIVE_CLOSE.CLIENT_CLOSED): void {
    this.removePageHide?.();
    this.removePageHide = null;
    super.stop(code);
  }
}
