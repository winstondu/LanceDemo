# Lance prototype: the contract

Everything the seven workstreams code against. Behaviour comes from [PROPOSED.md](../PROPOSED.md), [ORIGINAL.md](../ORIGINAL.md) and [TECH_PLAN.md](../TECH_PLAN.md); where this file and TECH_PLAN.md differ, **this file wins** (it carries the later user decisions). How to run, test and deploy: [DEV.md](DEV.md).

The source of truth for every shape is `packages/shared/src` (`@lance/shared`). This document explains it; it does not repeat every field.

| Topic | File in `packages/shared/src` |
|---|---|
| Enums and labels | `enums.ts` |
| Entities (Property, Staff, Room, Job, Board…, FloorPlan, AccessRequestState…) | `entities.ts` |
| Requests, responses, the endpoint table | `api.ts` |
| Error codes and the error body | `errors.ts` |
| Live WebSocket messages, close codes, timings | `live.ts` |
| Demo clock | `clock.ts` |
| Room status, totals, "which job does a tap mean" | `status.ts` |
| Workload and limits | `workload.ts` |
| Assignment and undo rules, "Can't assign" sentences | `assignment.ts` |
| Polygon hit testing, view transforms | `geometry.ts` |
| Floor plan import output | `floorplan-import.ts` |
| Status and person colours, base palette | `theme.ts` |
| Demo admin, hostnames | `demo.ts` |

## 1. Decisions that override TECH_PLAN.md

1. **No browser storage in the app.** No localStorage, sessionStorage, IndexedDB, cookies or Cache API, in app code or libraries (no TanStack Query persister, no AsyncStorage). Installation id, its secret, the session token and all state live in JavaScript memory (`apps/mobile/src/state`). Every tab is its own phone; a reload gives a brand-new unbound phone. There is no `?phone=N`. Checks in VERIFICATIONS.md that assume a reload keeps state (A6, G3 "reload", I3) are superseded: after a reload the phone is new, and "several phones" means several tabs. `e2e/lib.cjs` has `assertNoBrowserStorage`.
2. **One Worker, two hostnames.** `lance.winstondu.com` serves the app and `/api/*`; `lance-admin.winstondu.com` serves the admin console (password `winstonlance`). Routing is in `apps/api/src/index.ts`.
3. **Cloudflare through the `cf` CLI** with `cloudflare.config.ts`. No Wrangler config.
4. **Out of scope:** messaging, push, photo upload, floor plan editor, offline writes, native builds.

## 2. Ownership

Each workstream edits only its own files. The foundation's files are frozen: if you need a change there, make the smallest additive edit and say so in your report. `package.json` files and the lockfile are foundation-owned; the dependencies listed in DEV.md are already installed, so adding one should be rare (report it).

| Stream | Owns |
|---|---|
| **foundation** (frozen) | root files, `scripts/`, `docs/`, `e2e/lib.cjs`, `e2e/smoke.cjs`, `packages/shared/**`, `apps/api/{cloudflare.config.ts,vite.config.ts,vitest.config.ts,drizzle.config.ts,migrations/**}`, `apps/api/src/{index.ts,app.ts,db/**,lib/**,routes/health.ts,seed/types.ts}`, `apps/api/test/{setup.ts,helpers.ts,env.d.ts,foundation.test.ts}`, `apps/mobile/{app.json,metro.config.js,tsconfig.json}`, `apps/mobile/app/{_layout.tsx,index.tsx,+not-found.tsx}`, `apps/mobile/src/{api,state,theme,ui,navigation}/**` |
| **a. seed** | `floorplans/**`, `apps/api/src/seed/**` except `types.ts`, `apps/api/src/routes/demo.ts`, `apps/api/test/seed/**` |
| **b. api-access** | `apps/api/src/routes/access.ts`, `apps/api/src/routes/access/**`, `apps/api/src/do/access-request-do.ts`, `apps/api/test/access/**` |
| **c. api-work** | `apps/api/src/routes/work.ts`, `apps/api/src/routes/work/**`, `apps/api/src/do/property-do.ts`, `apps/api/src/do/property-protocol.ts`, `apps/api/test/work/**` |
| **d. admin-site** | `apps/api/src/admin/**`, `apps/api/test/admin/**`, `e2e/admin/**` |
| **e. app-access** | `apps/mobile/src/features/access/**`, `apps/mobile/app/{demo.tsx,create-pin.tsx,bind/**,property/**,admin/**}`, `e2e/access/**` |
| **f. app-map** | `apps/mobile/src/features/map/**`, `apps/mobile/app/map.tsx` (and `app/map/**`), `e2e/map/**` |
| **g. app-work** | `apps/mobile/src/features/work/**`, `apps/mobile/app/(staff)/**`, `apps/mobile/app/job/**`, `e2e/work/**` |

Two rules keep streams independent while they build in parallel:

- **API streams** may read any table directly with Drizzle (`db()`), but **write** only the tables of their area: access tables for b (`installations`, `installation_properties`, `sessions`, `access_requests`, `staff_codes`, and `staff`/`shifts` rows when creating people), work tables for c (`jobs`, `notes`, `events`, `rooms.condition`, `properties.revision`). Seed and the admin console write everything.
- **App streams** talk to the server only through `api(...)` and the live clients in `apps/mobile/src/api`, navigate only with `routes` from `apps/mobile/src/navigation/routes.ts`, and build screens from `apps/mobile/src/ui` and `src/theme`. A stream's backend may not be finished while you build: code against the shapes here and, for your own checks, a stack with the seed loaded.

## 3. Conventions

- **IDs** are opaque text: `randomId("job")` → `job_7k2m9q4x8w3n5p1c`. Seeded rows may use readable ids (`room_207`). Never parse ids.
- **Times** are UTC milliseconds (numbers). **Dates** are hotel-local `YYYY-MM-DD` strings.
- **Demo clock.** Shift, time-left and "today" rules use the clock frozen at **9:41 AM on 2026-10-22** hotel time (`DEMO_NOW_MS`, also stored per hotel in `properties.demo_now` and returned as `demoNow` / `serviceDate`). Timers (`startedAt`, `completedAt`), code expiry and sessions use **real** time. Server code reads `properties.demo_now`; client code uses the `demoNow` it was given. The default shift is 5 AM – 1 PM (`defaultShiftBounds`).
- **JSON** field names are camelCase; database columns are snake_case (Drizzle maps them).
- **Row → contract shape** goes through `apps/api/src/lib/mappers.ts` (`toJob`, `toRoom`, `toStaffPublic`, `loadProperty`, …) so every route returns the same thing for the same entity. Derived board shapes use the shared pure functions: `toBoardRoom`, `computeTotals`, `computeWorkload`, `resolveLimits`, `shiftStateAt`.
- **One colour per status and per person everywhere**: `STATUS_COLORS[statusCode]` and `PERSON_COLORS[avatarColor]` (app: `statusColors()` / `personColors()`; the admin console uses the same constants). Status is always shown with its code (`OD`, `VC`, …) as well as colour.
- **Names**: "Messages" (not "Messaging"), "work order" for maintenance, "request" only for access approval. Clean types are Full service / Refresh; categories are Checkout / Stayover.
- **testIDs.** Interactive elements get a stable `testID` (rendered as `data-testid` on the web). Existing ones: `phone-frame`, `phone-surface`, `first-screen`, `bind-new-property`, `open-demo-menu`, `property-<id>`, `no-properties`, `banner`, `banner-title`, `banner-action`, `sheet-close`, `header-back`, `tab-messages`, `tab-work`, `tab-more`. Keep them; name new ones `<area>-<thing>`.

## 4. Auth

### Headers

```
X-Lance-Installation: <installationId>.<secret>     every call except auth level "none"
Authorization: Bearer <sessionToken>                every call with a session auth level
```

- A phone registers once per page load with `POST /api/installations` (the app does this automatically: `ensureInstallation`). The secret is returned once and only its keyed hash is stored.
- A session belongs to the installation that created it; a token presented with another installation is refused. Sessions last 12 hours (`SESSION_TTL_MS`). There are two kinds:
  - **staff session**: `staffId` + the hotel. Created by `POST /auth/pin` or `/auth/pin/create`.
  - **admin session**: `adminId` + the *selected* hotel (null until one is chosen). Admins are not staff: an admin session sees only the in-app admin panel.
- The app never sends cookies (`credentials: "omit"`). The admin console on the other hostname is a separate site and may use a cookie for its own password gate.

### Auth levels

Each endpoint has one level (`endpoints.<name>.auth`); `route(app, endpoint, handler)` in `apps/api/src/lib/route.ts` enforces it with `guard(level)`.

| Level | Requires | Failure |
|---|---|---|
| `none` | nothing | |
| `installation` | valid installation header | 401 `INSTALLATION_REQUIRED` |
| `bound` | installation; **the handler** checks it is bound to the hotel with `requireBound(c, propertyId)` | 403 `PHONE_NOT_BOUND` |
| `session` | installation + any session | 401 `SESSION_REQUIRED` |
| `staff` | staff session; **the handler** checks the hotel with `requireProperty(c, propertyId)` for every hotel-scoped resource, including ones reached through another id (a job's or floor's `property_id`) | 403 `STAFF_REQUIRED`, `WRONG_PROPERTY` |
| `supervisor` | staff session with role supervisor | 403 `ROLE_FORBIDDEN` |
| `admin` | admin session | 403 `ADMIN_REQUIRED` |
| `adminProperty` | admin session with a selected hotel (`adminPropertyOf(c)`) | 403 `NO_PROPERTY_SELECTED` |

Accessors after the guard: `installationOf(c)`, `sessionOf(c)`, `staffOf(c, roles?)`, `adminOf(c)`, `adminPropertyOf(c)`. Sessions: `createSession(...)`, `deleteSession(tokenHash)`.

### Secrets, tokens, codes (`apps/api/src/lib/crypto.ts`)

| Thing | Made with | Stored as |
|---|---|---|
| installation secret, session token, connect secret | `randomToken()` | `keyedHash(value)` (HMAC-SHA-256 with `HASH_SECRET`) |
| request code, staff code | `randomCode()`, shown as `formatCode()` → `K7M2-9QXP` | `codeHash(code)` (normalises case, spaces, dashes first) |
| admin password, PIN | typed by a person | `hashSecret(plain)`, checked with `verifySecret(plain, stored)`: PBKDF2-HMAC-SHA-256, 100,000 iterations, 16-byte salt, `HASH_SECRET` mixed in |

`hashSecret` and `verifySecret` cost about 20 ms of CPU, which is more than a Worker request may use on this account, so they run inside a Durable Object (`PBKDF2.inDurableObject` in `apps/api/src/lib/crypto.ts`; about 60 ms per call including the round trip). Never call the raw `pbkdf2` from a route. A batch may be hashed in parallel. The seeded admin password and PINs go through the same function.

## 5. Errors

Every failure is `{ "error": { "code", "message", "values"? } }` (`ApiErrorBodySchema`) with the HTTP status from `ERROR_CODES[code].status`. In routes: `fail("WRONG_PIN", { attemptsLeft: 2 })`. Inside a Durable Object, return `refused(code, values, message)` / wrap with `toResult(...)`, and the caller uses `unwrap(...)` (thrown classes do not survive RPC). The app turns codes into sentences with `describeError(error)`.

| Status | Codes |
|---|---|
| 400 | `VALIDATION` |
| 401 | `INSTALLATION_REQUIRED`, `SESSION_REQUIRED`, `WRONG_CREDENTIALS`, `WRONG_PIN {attemptsLeft}`, `ADMIN_CONSOLE_PASSWORD` |
| 403 | `ADMIN_REQUIRED`, `STAFF_REQUIRED`, `ROLE_FORBIDDEN {role}`, `PHONE_NOT_BOUND`, `WRONG_PROPERTY`, `NOT_YOUR_JOB`, `PIN_LOCKED`, `NO_PROPERTY_SELECTED` |
| 404 | `NOT_FOUND`, `CODE_INVALID` |
| 409 access | `CODE_EXPIRED`, `CODE_USED`, `CODE_REVOKED`, `PIN_NOT_SET`, `PIN_INVALID`, `REQUEST_CLOSED`, `REQUESTER_OFFLINE`, `USER_REQUIRES_PHONE`, `DECISION_MISMATCH`, `PHONE_NOT_BOUND_TO_HOTEL` |
| 409 assignment | `LIMIT_TIME`, `LIMIT_ROOMS`, `LIMIT_CHECKOUTS`, `LIMIT_FLOORS` (all `{workerName, current, max, adding}`), `NO_MATCHING_WORK {roomNumber, work}`, `WORK_IN_PROGRESS {roomNumber, assigneeName, work}`, `WORK_DONE {roomNumber, work}`, `ROOM_OUT_OF_ORDER {roomNumber}`, `WORKER_OFF_SHIFT {workerName, shiftState}`, `WORKER_NOT_ASSIGNABLE {workerName}`, `STALE_VERSION {roomNumber}` |
| 409 undo | `UNDO_STARTED`, `UNDO_STALE`, `UNDO_NOT_UNDOABLE` (all `{roomNumber}`), or a `LIMIT_*` for the previous worker |
| 409 work | `JOB_WRONG_STATE {state}`, `ALREADY_WORKING {roomNumber}` |
| 501 / 500 / 503 | `NOT_IMPLEMENTED` (a stub), `INTERNAL`, `STORAGE_UNAVAILABLE` (the database refuses changes, e.g. the free plan's daily allowance of written rows). The last two carry a plain sentence for the app; the cause is logged, and sent as `values.detail` on the admin console only |

`work` is `"clean"` or `"work_order"`; `shiftState` is `"ended"`, `"not_started"` or `"none"`. For limits, `current` is the worker's value before the tap and `max` the limit (for time: planned minutes and minutes left in the shift). `describeCantAssign(code, values)` produces "Can't assign: Priya is at 6 of 6 checkouts." and is used for `error.message` too.

The app reacts to two codes globally: `SESSION_REQUIRED` drops the session (back to the first screen) and `INSTALLATION_REQUIRED` wipes the phone and registers a new one (this is how phones recover after a demo reset).

## 6. REST API

All paths are under `/api`. Bodies are JSON. The table is `endpoints` in `packages/shared/src/api.ts`; register a route with `route(app, endpoints.x, async ({ c, body, params }) => response)`, which also validates the response against its schema.

### Installation and sign-on (b. api-access)

| Endpoint | Auth | Body → response | Notes |
|---|---|---|---|
| `POST /installations` | none | `CreateInstallationBody` → `{installationId, secret}` | |
| `GET /installations/me/properties` | installation | → `{properties: PropertySummary[]}` | bound, not revoked; hotel `sortOrder` |
| `GET /properties/:id/staff` | bound | → `{property, staff: StaffPublic[]}` | active staff only; `hasPin`, `locked`, `onShift` |
| `POST /auth/admin` | installation | `{username, password, propertyId?}` → `{session, admin, properties: AdminProperty[], selectedPropertyId}` | 401 `WRONG_CREDENTIALS`. With `propertyId` (must be bound to this phone and managed by the admin) the session starts with it selected. Without it nothing is selected or bound yet, even when the admin has a single hotel: the app then calls bind. |
| `POST /auth/pin` | bound | `{propertyId, staffId, pin}` → `{session, staff: StaffSelf, property: Property}` | 401 `WRONG_PIN {attemptsLeft}`; the fifth failure locks (403 `PIN_LOCKED`, and the correct PIN no longer works); 409 `PIN_NOT_SET`. Success resets the failure count. |
| `POST /auth/code` | installation | `{code, propertyId?}` → `{staff: {id,name,role}, purpose, property, phoneBound}`. With `propertyId`, a code of another hotel is `CODE_INVALID` | checks a one-time staff code without consuming it and **without binding anything**. The phone need not be bound: the server finds the person and the hotel from the code. 404 `CODE_INVALID`, 409 `CODE_EXPIRED` / `CODE_USED` / `CODE_REVOKED` (an admin revoked it). |
| `POST /auth/pin/create` | installation | `{code, pin, propertyId?}` → as `/auth/pin` | consumes the code, sets the PIN, clears lock and failures, signs on. If this phone is not yet bound to the person's hotel it is bound now, and a notification is stored for the hotel's admins (none when it was already bound). Used by "I have a code" (both purposes, bound or unbound phone) and after an approved sign-up (`setupCode`). |
| `POST /auth/logout` | session | → `{}` | deletes the session and closes its live socket (`endPropertySessions`) |
| `GET /auth/me` | session | → `MeResponse` | |

### Access requests (b. api-access)

| Endpoint | Auth | Body → response | Notes |
|---|---|---|---|
| `POST /access-requests` | installation | `{wantsPhone, wantsUser, name?, role?}` → `{connectSecret, state: AccessRequestState}` | the three kinds: phone, user, phone + user. The request names no hotel (the phone cannot know one before it is bound). Creating a request cancels the installation's earlier open requests. |
| `POST /access-requests/resolve` | adminProperty | `{code}` → `{review: AccessRequestReview}` | marks the request `reviewing` for the admin's **selected** hotel and tells the requester. 404 `CODE_INVALID`, 409 `CODE_EXPIRED` (a replaced code), `REQUEST_CLOSED`. A user-only request from a phone not bound to the selected hotel: 409 `PHONE_NOT_BOUND_TO_HOTEL`. Resolving again (same or another admin, or after switching hotel) is allowed while `reviewing` and re-targets the review to the caller's selected hotel. |
| `POST /access-requests/:id/decision` | adminProperty | `{phone, user}` each `"approved" \| "rejected" \| null` → `DecideAccessRequestResponse` | each part must be given exactly when it was requested (409 `DECISION_MISMATCH`); approving the user without the phone on a combined request: 409 `USER_REQUIRES_PHONE`; the requester must be connected: 409 `REQUESTER_OFFLINE`; not `reviewing`: 409 `REQUEST_CLOSED`. |

Approval effects, in one batch: phone approved → `installation_properties` row; user approved → a `staff` row without PIN, **a shift for the service date (5 AM – 1 PM)** so the person can be assigned work (this answers the open question in VERIFICATIONS.md), the next free `avatarColor`, and a `first_login` staff code whose plain text is handed to the requester as `state.setupCode`. Then `broadcastToProperty(propertyId, { type: "board.invalidate", reason: "staff" })`.

### In-app admin panel (b. api-access)

| Endpoint | Auth | Body → response | Notes |
|---|---|---|---|
| `GET /admin/properties` | admin | → `{properties: AdminProperty[], selectedPropertyId}` | hotels the admin manages, with `boundToThisPhone` |
| `POST /admin/properties/:id/bind` | admin | → `{property, selectedPropertyId, boundToThisPhone: true}` | binds this phone to the hotel **and** selects it. 403 `WRONG_PROPERTY` if the admin does not manage it. |
| `POST /admin/properties/:id/select` | admin | → same shape | selects without binding (switching hotels in the panel) |
| `GET /admin/staff` | adminProperty | → `{property, staff: AdminStaff[]}` | selected hotel |
| `POST /staff` | adminProperty | `{name, role}` → `{staff, code: IssuedCode}` | creates the account (no PIN, shift as above) and a `first_login` code valid 7 days |
| `POST /staff/:id/codes` | adminProperty | → `{staff, code}` | purpose is `first_login` while there is no PIN, else `pin_reset`; earlier unused codes of that person stop working |

A staff code needs no further approval, on any phone. Issuing it was the admin's approval, and it expires (7 days) and works once. `/auth/code` and `/auth/pin/create` are therefore level `installation`, not `bound`. Checking never binds; consuming the code on a phone that is not bound to the person's hotel binds it and notifies the hotel's admins.

**Notifications of phones bound by a code.** Stored on the server per hotel (no table of their own: a notification is a row of `installation_properties` whose `bound_by_code_staff_id` is set; a later admin bind or approval of the same phone clears it), so they are there at the admin's next login, and refreshed every 5 seconds while the panel or the list is open (admin sessions have no live socket). The panel shows a bell with the count of notifications that are neither Ok'd nor revoked (`isOpenNotification`); the bell opens the list at `/admin/notifications`, newest first. Each names the person and the time and has two actions, Ok and Revoke. "Ok" is stored on the binding row (`acknowledged_at`, `acknowledged_by_admin_id`), so it holds for every admin and login; binding the phone again clears it.

| Endpoint | Auth | Body → response | Notes |
|---|---|---|---|
| `GET /admin/notifications` | adminProperty | → `{notifications: AdminNotification[]}`: `{id, kind: "phone_bound_by_code", staff, message, phoneLabel, at, revokedAt, acknowledgedAt}`, at most 50 | newest first; says whether each binding is still in place |
| `POST /admin/notifications/:id/revoke` | adminProperty | `:id` is the phone's installation id; empty body → `{notification}`; idempotent; 404 `NOT_FOUND` for another hotel's | sets `revoked_at` on the phone's binding, ends that phone's sessions for the hotel (`endPropertySessions`), and the phone returns to the first screen without the hotel. The staff account and PIN are kept. |
| `POST /admin/notifications/:id/ok` | adminProperty | as revoke | "Ok": sets `acknowledged_at` once; idempotent; a no-op on a revoked notification. Changes nothing on the phone, and Revoke stays possible. |

All resets that clear phones and bindings also clear these notifications (`resetAll` and `clearAccessData` empty `installation_properties`; `resetStaffAndPins` removes those of the people it removes).

**Review codes.** The admin panel's fourth action lists every one-time staff code of the selected hotel at `/admin/codes` and lets the admin revoke unused and used ones. Added columns on `staff_codes`: `revoked_at`, `revoked_by_admin_id`, `bound_installation_id` (set when using the code bound a phone) and `set_pin_hash` (the PIN hash stored when the code was used).

| Endpoint | Auth | Body → response | Notes |
|---|---|---|---|
| `GET /admin/codes` | adminProperty | → `{codes: AdminCode[]}`: `{id, staff, purpose, state, issuedAt, issuedBy, expiresAt, usedAt, revokedAt, boundPhone, phoneStillBound, pinFromThisCode, canRevoke}`, at most 100 | newest first. `state` is `unused`, `used`, `expired` or `revoked` (revoked wins over used, used over expired). Never the code or its hash. `phoneStillBound` and `pinFromThisCode` say what revoking a used code would undo, so the app can say it in the confirmation. |
| `POST /admin/codes/:id/revoke` | adminProperty | empty body → `{code}`; idempotent; 404 `NOT_FOUND` for another hotel's; 409 `CODE_EXPIRED` for an expired unused code | Unused: the code stops working (`CODE_REVOKED` from `/auth/code` and `/auth/pin/create`). Used: if the person's `pin_hash` still equals the code's `set_pin_hash`, the PIN is removed, their sessions for the hotel are deleted and ended (`endPropertySessions`); if the phone the code bound is still bound by that code, its binding is revoked as in the notification's revoke. A PIN created by a later code is never removed. The staff account is kept. |

`resetAll`, `clearAccessData` and `resetStaffAndPins` delete `staff_codes`, which empties this list.

### Map and work (c. api-work)

| Endpoint | Auth | Body → response | Notes |
|---|---|---|---|
| `GET /properties/:id/floors` | staff | → `{floors: Floor[]}` | by floor number |
| `GET /floors/:id/plan` | staff | → `{floor, plan: FloorPlan}` | geometry only; the app caches it |
| `GET /properties/:id/board` | staff | → `BoardResponse` | every room with its jobs for the service date, every active staff member with workload, totals. Any staff role may read it. |
| `GET /properties/:id/activity?limit=` | staff | → `{events: ActivityEvent[]}` | newest first |
| `GET /me/jobs` | staff | → `MyJobsResponse` | the caller's jobs for the service date, any state (completed ones are "Done today") |
| `GET /jobs/:id` | staff | → `JobDetailResponse` | job with notes, room, assignee, activity newest first |
| `POST /jobs/:id/start` | staff | → `JobActionResponse` | assignee only (403 `NOT_YOUR_JOB`); `not_started → in_progress`, sets `startedAt`; 409 `JOB_WRONG_STATE`; 409 `ALREADY_WORKING` if the person has another job in progress |
| `POST /jobs/:id/complete` | staff | → `JobActionResponse` | assignee only; `in_progress → completed`. Completing a **clean** sets the room's condition to `clean` and completes the room's open strip. Completing a work order or a strip leaves the room's condition alone. `remaining` counts the caller's unfinished jobs. |
| `POST /jobs/:id/stop` | staff | → `JobActionResponse` | assignee only; `in_progress → not_started`, clears `startedAt` |
| `POST /jobs/:id/notes` | staff | `{body}` → `{note, job, revision}` | any staff member of the hotel |
| `POST /properties/:id/assignments` | supervisor | `AssignmentBody` → `AssignmentResponse` | see §8 |
| `POST /events/:id/undo` | supervisor | `{requestId}` → `AssignmentResponse` | see §8 |

Every write above goes through PropertyDO (`sendPropertyCommand`), bumps the job's `version` and the hotel's `revision` by 1, records an `events` row (with a ready `message`) and broadcasts one `board.delta`.

### Demo (a. seed) and health (foundation)

| Endpoint | Auth | Body → response | Notes |
|---|---|---|---|
| `GET /demo/info` | none | → `DemoInfoResponse` | admin sign-in and each hotel's staff with seeded PINs, for the demo menu |
| `POST /demo/reset` | none | `{scope?: "all" \| "work" \| "staff" \| "access"}` (default `all`) → `ResetResult` | calls the seed functions of §9 |
| `GET /health` | none | → `HealthResponse` | The database (read, and a test change) and a Durable Object round trip |

## 7. Live sockets

Both sockets speak JSON text frames. Browsers cannot set WebSocket headers, so **the first client message authenticates**; anything else first, or nothing within 10 seconds, closes the socket with `4401`. The client may send the text `ping`; the server answers `pong` without waking a hibernated object. Constants are in `LIVE_CLOSE`, `REQUEST_CODE_TTL_MS` (10 min), `REQUEST_RECONNECT_GRACE_MS` (2 min), `STAFF_CODE_TTL_MS` (7 days), `MAX_PIN_FAILURES` (5).

| Close code | Meaning |
|---|---|
| `4001` `CLIENT_CLOSED` | the app closed on purpose |
| `1001` `GOING_AWAY` | browser default when a tab closes or reloads |
| `4401` `UNAUTHENTICATED` | first message refused |
| `4403` `SESSION_ENDED` | logout, reset, staff removed |
| `4410` `REQUEST_FINISHED` | the request was decided or cancelled |

### Hotel socket: `GET /api/live/property/:propertyId` → PropertyDO (c. api-work)

First message: `{ "type": "auth", "token": "<sessionToken>", "installation": "<installationId>.<secret>" }`. The session's hotel must be `:propertyId`. Server messages (`PropertyLiveMessageSchema`), each with the hotel's `revision`:

| `type` | Payload | The app |
|---|---|---|
| `ready` | | reloads over REST when it is a reconnect |
| `board.delta` | `rooms: BoardRoom[]`, `workers: BoardWorker[]`, `activity: ActivityEvent \| null` | replaces those rooms and workers in the cached board and refetches job lists. `revision` rises by exactly 1 per delta; a gap makes the client reload. Send **complete** objects for everything the change touched: the room, and every worker whose workload or current job changed. |
| `board.invalidate` | `reason` | refetches everything about the hotel (staff added, limits changed) |
| `demo.reset` | `scope` | `work`: refetch; `staff`: drop the session; `all` / `access`: wipe the phone |
| `session.ended` | `reason` | drops the session; the socket then closes with `4403` |

Timers are not streamed: clients compute them from `startedAt`.

From other code: `broadcastToProperty(propertyId, event)`, `broadcastToAllProperties(event)`, `endPropertySessions(propertyId, filter, reason)` in `apps/api/src/lib/live.ts`. PropertyDO stamps the revision. The foundation's PropertyDO already implements sockets, `broadcast`, `endSessions` and `connectionCount`; api-work adds the command queue and may restructure the class as long as those methods and `ping` / `pbkdf2Hex` (from `LanceDurableObject`) keep working.

In the app this is handled once by `<LiveBridge/>`; features subscribe with `useLiveMessage(type, handler)` and read `useLiveStatus()`.

### Request socket: `GET /api/live/request/:requestId` → AccessRequestDO (b. api-access)

First message: `{ "type": "auth", "installation": "<installationId>.<secret>", "connectSecret": "<from POST /access-requests>" }`. The only server message is `{ "type": "request.state", "state": AccessRequestState }`: the whole state, sent after auth and on every change.

| What happens | `state` |
|---|---|
| code shown | `status: "pending"`, `code`, `codeExpiresAt` |
| 10 minutes pass unscanned | same request, new `code` and `codeExpiresAt`; the old code stops working |
| an admin resolves the code | `status: "reviewing"`, `code: null` ("Your admin is reviewing this.") |
| decided | `status: "decided"`, `phoneDecision`, `userDecision`; `property` when the phone was approved (or was already bound, for a user-only request); `staff` and `setupCode` when the person was approved. Then close `4410`. |
| cancelled | `status: "cancelled"`, then close `4410` |

- A close with `4001` or `1001` cancels the request **at once**. Any other close (a dropped connection) starts the 2-minute grace period; the app reconnects with the same `connectSecret`, which only lives in memory. One alarm serves both the code refresh and the grace timeout.
- Approval needs the requester connected at that moment (`REQUESTER_OFFLINE`).
- On every wake the object treats a missing `access_requests` row as "gone" and closes with `4410`.
- `cancel(reason)` and `isConnected()` on AccessRequestDO keep their signatures: the seed calls `cancelAccessRequest(requestId, reason)` before deleting requests, and the admin console shows connection state.
- After a decision the app: phone approved → refetch `myProperties`; person approved → go to `routes.createPin(state.property.id, state.setupCode)`; anything rejected → "Not approved", start again. On a combined request with only the phone approved, the hotel is added and the person sees "Not approved".

In the app: `RequestLiveClient` (`apps/mobile/src/api/live.ts`) registers the `pagehide` handler itself; call `cancel()` when the person leaves the screen.

## 8. Assignment rules

The rules are pure functions in `packages/shared/src/assignment.ts`, with tests. **The server is authoritative**: api-work runs `evaluateAssignment` / `evaluateUndo` inside PropertyDO on freshly read data, one command at a time, and writes with a `WHERE version = ?` guard. The app runs the same function without `version` for an instant "Can't assign" and still sends the tap when it passes.

- **Intent, not toggle.** `tapIntent(roomJobs, worker)` gives the app `{action, version}`: `unassign` when the matching job belongs to the selected worker, else `assign` (which covers moving it from someone else). The body is `{action, roomId, workerId, version, requestId}`; `version` is the matching job's version as seen (0 if none), `requestId` is a fresh `newRequestId()` per tap.
- **Matching job** (`matchingJob`): housekeeper → the room's clean; maintenance → the room's most urgent open work order. Supervisors are not assignable. Strips are never assigned from the map (the seed gives them to the supervisor).
- **Check order for `assign`:** `WORKER_NOT_ASSIGNABLE` → `WORKER_OFF_SHIFT` → `ROOM_OUT_OF_ORDER` (housekeepers only; maintenance may take work orders in such rooms) → `NO_MATCHING_WORK` → `WORK_DONE` / `WORK_IN_PROGRESS` → already this worker's: **`noop`** success (two supervisors tapped the same room) → `STALE_VERSION` → `LIMIT_ROOMS`, `LIMIT_CHECKOUTS`, `LIMIT_FLOORS`, `LIMIT_TIME`.
- **`unassign`** checks role, matching work and state, then: nobody has it → `noop`; someone else has it, or the version differs → `STALE_VERSION`. Shift, out-of-order and limits never block an unassign.
- **Limits** (`computeWorkload`, `findLimitBreach`): Time = planned minutes of the worker's unfinished jobs against minutes left in the shift at the demo clock (housekeepers and maintenance). Rooms, Checkouts and Floors count the worker's cleans for the service date, finished or not (housekeepers only). Reaching a limit exactly is allowed; the next one is refused. Limits are the hotel defaults with the worker's overrides (`resolveLimits`).
- **Idempotency.** The same `requestId` for the same hotel returns the first outcome again and changes nothing (`events.request_id` is unique per hotel, `events.response_json` holds the response to replay). A `noop` writes no event and returns `eventId: null`.
- **Result.** `{result: "assigned" | "unassigned" | "moved" | "noop", job, roomNumber, fromWorkerId, toWorkerId, eventId, message, revision}`; `message` is "207 moved from Maya to Priya".
- **Undo** (`POST /events/:id/undo`): only assignment events, only once (`events.undone_by_event_id`), only while the job is `not_started` (`UNDO_STARTED`) and its version still equals the event's `after.version` (`UNDO_STALE`). The previous worker's limits are rechecked (`LIMIT_*`); their shift is not (so no `LIMIT_TIME` merely because that shift is over). Undo is itself an event (`assignment.undone`) and is not undoable.

## 9. Seed interface (a. seed implements; d. admin-site and `/demo/reset` call)

Signatures are frozen in `apps/api/src/seed/types.ts` (`SeedApi`); import the functions from `apps/api/src/seed/index.ts`.

| Function | Scope | Does |
|---|---|---|
| `resetAll()` | `all` | wipes every table and loads the mock hotels: properties, the admin (`DEMO_ADMIN`: `winston@lance.live` / `lance`), staff with seeded PINs, floors, plans, rooms, shifts, jobs, notes. Phones, sessions, requests and codes are removed. |
| `resetWorkData()` | `work` | rooms, shifts, jobs, notes and events back to the seed. `properties.revision` only moves forward. People stay signed on. |
| `resetStaffAndPins()` | `staff` | staff back to the seeded people, PINs and starting state (which includes Grace locked and Tomas without a PIN, see DEMO_DATA.md); people added since are removed with their sessions, codes and shifts, and their jobs become unassigned. All staff sessions end; phones stay bound. |
| `clearAccessData()` | `access` | removes installations, bindings, sessions, access requests and codes |
| `seedIfEmpty()` | | runs `resetAll()` when there are no properties. The API calls it on the first request of an isolate when `AUTO_SEED` is `"1"` (production and `npm run dev`; tests set `"0"` and call `resetAll()` themselves when they want the mock hotel). |
| `demoSignIns()` | | the admin and each hotel's staff with seeded PINs (for `/demo/info` and the admin console) |

Every reset works on a database in any state, returns `ResetResult` (`{scope, counts, rowsWritten, durationMs}`), writes only the rows that differ from the seed (DEV.md "Deploying" says why), calls `cancelAccessRequest` for open requests it removes (before deleting them, so requesters are told), and after the data is in place `endPropertySessions` for sessions it removed, and `broadcastToAllProperties({ type: "demo.reset", scope })`.

Seed requirements the other streams rely on:

- Hotel 1 is "Demo Hotel" (`DEMO_HOTEL_NAME`), 5 floors and 58 rooms as in TECH_PLAN.md; a second hotel with one floor. The admin manages both. Hotel ids are stable across resets.
- Staff: Jordan Blake (supervisor), Maya Chen, Priya Patel, Rosa Alvarez (housekeepers), Sam Okafor (maintenance), plus more housekeepers. Each has a distinct `avatarColor`. Strips are assigned to the supervisor.
- Every "Can't assign" reason can be shown: one worker near each limit, an off-shift worker, an out-of-order room with a clean, rooms with work in progress and done, a room with no clean, work orders in several states (each with `plannedMinutes`).
- `rooms.checkout_date` equal to the service date ⇔ the clean's `category` is `checkout`; stayover cleans only for occupied rooms.
- A statement takes at most 100 bound parameters: use `chunkRows(rows, columnCount)` from `lib/db.ts` for multi-row inserts, and `db().batch([...])` for atomic groups. Delete in `TABLES_DELETE_ORDER`.

**Floor plan import.** `floorplans/` holds one SVG per floor and the import script; its output is `apps/api/src/seed/generated/floorplans.json`, validated by `FloorPlanImportSchema`: `{formatVersion: 1, properties: [{key, floors: [{number, name, source, width, height, decor: DecorPath[], spaces: [{kind, label, roomNumber, polygon, labelX, labelY}]}]}], warnings}`. Polygons are closed, straight-sided, in plan coordinates (origin top-left, y down), last point not repeated. `labelX` / `labelY` must lie inside the polygon (`interiorPoint`). Run scripts with `npx tsx` (they can import `@lance/shared`).

## 10. Admin console (d. admin-site)

Everything on the admin hostname is the Hono app exported from `apps/api/src/admin/index.ts` (`adminApp`); the app's `/api` is **not** reachable there. Locally: `http://lance-admin.localhost:<port>/`, or any localhost URL with the header `X-Lance-Host: admin`. In tests: `call("GET", "/", { origin: ADMIN_ORIGIN })`.

- Gate everything behind the password in `env.ADMIN_CONSOLE_PASSWORD` (`winstonlance`); compare with `safeEqualStrings`. A cookie on this hostname is fine.
- It shows the current app admin username and password (`DEMO_ADMIN`, and whether the stored hash still matches), backend status (`/api/health`-style checks, revision and live connection count per hotel via `propertyStub(id).connectionCount()`), debug views of every table (`schema`, `TABLES_DELETE_ORDER` in `db/schema.ts`), and reset / clear buttons that call the seed functions of §9, plus per-entity resets that make sense (unlock a person, end a session, cancel a request, unbind a phone).
- It lists the notifications of phones bound by a code (the Bindings table, columns "Set up with the code of" and "Ok'd at"; its per-row Unbind is the revoke).
- Its Staff codes table shows each code's state including revoked ("Revoked", or "Revoked (was used)"), when it was revoked, and whether it set up a phone.
- When it deletes sessions or changes staff, it tells phones the same way the seed does (`endPropertySessions`, `broadcastToProperty(... "board.invalidate" ...)`).
- It uses `STATUS_COLORS` / `PERSON_COLORS` for statuses and people.

## 11. The app (e, f, g)

- **Routes** are in `apps/mobile/src/navigation/routes.ts`. Route files in `apps/mobile/app/` only re-export feature screens. The root layout guards groups by session: signed out → `bind/*`, `property/[propertyId]/*`, `create-pin`; staff → `(staff)/*` tabs, `map`, `job/[jobId]`; admin → `admin/*`; always → `/` and `demo`. Add screens inside your own directories.
- **After sign-on** call `setStaffSession(response)` or `setAdminSession(response)` and `router.replace(routes.home)`: `/` sends staff to `routes.work` and admins to `routes.admin`. **Sign off** with `signOut()` (`src/state/sign-out.ts`).
- **Where things land:** housekeepers and maintenance get Messages · My work · More; supervisors get the same tabs, and More has the **Map** entry (`routes.map`), which replaces Housekeeping crew, Move rooms and Property. More also has sign off and the demo menu. The map opens rooms' jobs with `routes.job(jobId)` if it wants to.
- **Data:** `api("name", { params, body })`, `useBoard(propertyId)`, `useMyJobs()`, `queryKeys` (`src/api/queries.ts`). Live deltas already patch the board and invalidate job queries.
- **UI:** `Screen`, `Header`, `IconButton`, `Button`, `Card`, `FactRow`, `Chip`, `Pill`, `StatusBadge`, `Avatar`, `TextField`, `Sheet`, `ProgressBar`, `SegmentBar`, `Loading`, `ErrorState`, `EmptyState`, `InlineError`, `showBanner` / `BannerSlot`. Anything that must stay inside the phone (sheets, popups) renders through `Portal` / `Sheet`, never React Native's `Modal`; use `useFrame()` for the phone's size, not `useWindowDimensions()`.
- **Banners do not cover controls:** put `<BannerSlot />` where the screen wants them.
- **Map geometry:** `hitTest(spaces, screenToPlan(point, transform), { snapDistance: snapDistanceInPlan(8, transform) })`, `fitTransform`, `zoomAt`, `clampTransform`, `TAP_SLOP_PX`. Corridors and other non-rooms never select a room.
- **Demo handle:** `window.__lance` (`src/state/debug.ts`) exposes the in-memory phone state and `dropLive()` for browser checks.

## 12. Ports and scratch

Each stream runs its own stack with its own port, state directory and web export (see DEV.md). Scratch files go under `/tmp/claude-0/s/443332858486/scratchpad/<stream>/`.

| Stream | Ports |
|---|---|
| foundation | 8800–8809 |
| a. seed | 8810–8819 |
| b. api-access | 8820–8829 |
| c. api-work | 8830–8839 |
| d. admin-site | 8840–8849 |
| e. app-access | 8850–8859 |
| f. app-map | 8860–8869 |
| g. app-work | 8870–8879 |
| integration and verification | 8900–8999 |

Use the first port of your range as `LANCE_PORT`.
