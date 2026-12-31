/**
 * The typed API client. Every call goes through the shared endpoint table:
 *
 *   const board = await api("board", { params: { id: propertyId } });
 *   await api("assign", { params: { id: propertyId }, body: { action, roomId, workerId, version, requestId } });
 *
 * Headers are added from the in-memory phone state. Failures throw ApiClientError with the
 * server's code and values (use `describeError` for a sentence, `isApiError(e, "WRONG_PIN")` to branch).
 */
import {
  API_PREFIX,
  HEADER_AUTHORIZATION,
  HEADER_INSTALLATION,
  ApiErrorBodySchema,
  buildPath,
  describeCantAssign,
  endpoints,
  isCantAssignCode,
  type EndpointBody,
  type EndpointName,
  type EndpointParams,
  type EndpointResponse,
  type ErrorCode,
  type ErrorValues,
} from "@lance/shared";
import { clearSession, getPhone, resetPhone, setInstallation, setRegistrationError, type Installation } from "@/state/phone";
import { apiOrigin } from "./config";

export class ApiClientError extends Error {
  readonly code: ErrorCode | "NETWORK" | "BAD_RESPONSE";
  readonly status: number;
  readonly values: ErrorValues;
  constructor(code: ApiClientError["code"], status: number, message: string, values: ErrorValues = {}) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.status = status;
    this.values = values;
  }
}

export function isApiError(error: unknown, code?: ApiClientError["code"]): error is ApiClientError {
  return error instanceof ApiClientError && (code === undefined || error.code === code);
}

/** A sentence for an error, suitable for a banner or inline message. */
export function describeError(error: unknown): string {
  if (!(error instanceof ApiClientError)) return error instanceof Error ? error.message : "Something went wrong.";
  if (isCantAssignCode(error.code)) return describeCantAssign(error.code, error.values);
  switch (error.code) {
    case "NETWORK":
      return "Can't reach Lance. Check your connection and try again.";
    case "WRONG_CREDENTIALS":
      return "That username or password isn't right.";
    case "WRONG_PIN": {
      const left = Number(error.values.attemptsLeft ?? 0);
      return left > 0 ? `Wrong PIN. ${left} ${left === 1 ? "try" : "tries"} left.` : "Wrong PIN.";
    }
    case "PIN_LOCKED":
      return "This account is locked after five wrong PINs. Ask an admin for a reset code.";
    case "PIN_NOT_SET":
      return "This account has no PIN yet. Use “I have a code”.";
    case "CODE_INVALID":
      return "That code isn't recognised. Check it and try again.";
    case "CODE_EXPIRED":
      return "That code has expired. Ask for a new one.";
    case "CODE_USED":
      return "That code has already been used.";
    case "CODE_REVOKED":
      return "That code was revoked. Ask an admin for a new one.";
    case "REQUEST_CLOSED":
      return "That request is no longer open.";
    case "REQUESTER_OFFLINE":
      return "The other phone isn't connected. Ask them to keep the app open, then try again.";
    case "PHONE_NOT_BOUND":
    case "PHONE_NOT_BOUND_TO_HOTEL":
      return "That phone isn't set up for this hotel.";
    case "STORAGE_UNAVAILABLE":
      return "The server can't save changes right now. Try again later.";
    case "INTERNAL":
      return "Something went wrong on the server. Try again.";
    case "NOT_IMPLEMENTED":
      return "This part of the demo isn't built yet.";
    default:
      return error.message || "Something went wrong.";
  }
}

type CallArgs<N extends EndpointName> = (keyof EndpointParams<N> extends never ? { params?: undefined } : { params: EndpointParams<N> }) &
  (Record<string, never> extends EndpointBody<N> ? { body?: EndpointBody<N> } : { body: EndpointBody<N> }) & { signal?: AbortSignal };

type Args<N extends EndpointName> = keyof EndpointParams<N> extends never
  ? Record<string, never> extends EndpointBody<N>
    ? [args?: CallArgs<N>]
    : [args: CallArgs<N>]
  : [args: CallArgs<N>];

export function installationHeader(installation: Installation): string {
  return `${installation.installationId}.${installation.secret}`;
}

/** Call an endpoint by name. See the top of this file. */
export async function api<N extends EndpointName>(name: N, ...rest: Args<N>): Promise<EndpointResponse<N>> {
  const endpoint = endpoints[name];
  const args = (rest[0] ?? {}) as { params?: Record<string, string>; body?: unknown; signal?: AbortSignal };
  const phone = getPhone();
  if (endpoint.auth !== "none" && !phone.installation) await ensureInstallation();

  let url = `${apiOrigin()}${API_PREFIX}${buildPath(endpoint.path, args.params)}`;
  const headers: Record<string, string> = { Accept: "application/json" };
  const current = getPhone();
  if (endpoint.auth !== "none" && current.installation) headers[HEADER_INSTALLATION] = installationHeader(current.installation);
  if (current.session && !["none", "installation", "bound"].includes(endpoint.auth)) {
    headers[HEADER_AUTHORIZATION] = `Bearer ${current.session.token}`;
  }
  let body: string | undefined;
  if (endpoint.method === "POST") {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(args.body ?? {});
  } else if (args.body && typeof args.body === "object") {
    const query = new URLSearchParams(Object.entries(args.body as Record<string, unknown>).map(([k, v]) => [k, String(v)])).toString();
    if (query) url += `?${query}`;
  }

  let response: Response;
  try {
    // credentials "omit": the app never sends or stores cookies.
    response = await fetch(url, { method: endpoint.method, headers, body, signal: args.signal, credentials: "omit", cache: "no-store" });
  } catch (error) {
    if ((error as { name?: string })?.name === "AbortError") throw error;
    throw new ApiClientError("NETWORK", 0, "Network request failed.");
  }

  let json: unknown = null;
  try {
    json = await response.json();
  } catch {
    // handled below
  }

  if (!response.ok) {
    const parsed = ApiErrorBodySchema.safeParse(json);
    if (!parsed.success) {
      // Not our API's answer: a gateway or platform error page in front of the Worker.
      const message = response.status >= 500 ? "The server is busy. Try again in a moment." : `Unexpected response (HTTP ${response.status}).`;
      throw new ApiClientError("BAD_RESPONSE", response.status, message);
    }
    const { code, message, values } = parsed.data.error;
    // The server no longer knows this phone (demo reset) or this session (expired, signed out elsewhere).
    if (code === "INSTALLATION_REQUIRED") resetPhone();
    else if (code === "SESSION_REQUIRED") clearSession();
    throw new ApiClientError(code, response.status, message, values);
  }
  // Responses are validated by the server against the same schema; trust the shape here.
  return json as EndpointResponse<N>;
}

let registering: Promise<Installation> | null = null;
/**
 * Make sure this tab is registered as a phone. Called on launch and after a wipe; concurrent
 * callers share one request.
 */
export function ensureInstallation(): Promise<Installation> {
  const existing = getPhone().installation;
  if (existing) return Promise.resolve(existing);
  registering ??= (async () => {
    try {
      const created = await api("createInstallation", { body: { label: phoneLabel() } });
      const installation = { installationId: created.installationId, secret: created.secret };
      setInstallation(installation);
      return installation;
    } catch (error) {
      setRegistrationError(describeError(error));
      throw error;
    } finally {
      registering = null;
    }
  })();
  return registering;
}

function phoneLabel(): string {
  if (typeof navigator === "undefined" || !navigator.userAgent) return "Phone";
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

/** A fresh idempotency key for an assignment tap or an undo. */
export function newRequestId(): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
