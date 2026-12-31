# Lance prototype: technical plan

Status: **built and deployed** at https://lance.winstondu.com. Test results are in [VERIFICATIONS.md](VERIFICATIONS.md). Behavior comes from [PROPOSED.md](PROPOSED.md) and, for unchanged flows, [ORIGINAL.md](ORIGINAL.md).

## Where the build differs from the original plan

The sections below describe what was built. These parts changed from the plan:

| Planned | Built | Why |
|---|---|---|
| Installation and session in `localStorage`; `?phone=2` for a second phone in one browser | Memory only. Every tab is its own phone, and a reload gives a new one | Requested, so that two tabs work side by side with no stored data |
| No admin site | A demo admin console at https://lance-admin.winstondu.com, on the same Worker | Requested |
| Data in D1 | The same tables in the SQLite storage of one Durable Object, `DatabaseDO` | D1's free allowance of 100,000 written rows a day ran out during testing, and nothing could be saved |
| A staff code approves the person only; an unbound phone still needs an approved phone request | A staff code needs no further approval. Used on an unbound phone, it binds the phone when the PIN is created, and the hotel's admins get a notification (behind a bell) with Ok and Revoke actions. Admins can also review every code issued and revoke any of them | Requested: the code is issued by an admin and already expires |
| Whether password hashing fits the CPU limit was to be measured | PBKDF2-HMAC-SHA-256 with 100,000 iterations, run in Durable Objects | In the Worker, sign-ins failed at random with CPU limit errors |

## Goal

The demo is the Lance React Native app, exported for web and deployed to one Cloudflare URL. It runs against a real Cloudflare backend. People open the URL on a phone or computer, and changes made in one place appear live everywhere else.

## Core requirements

1. One React Native codebase, exported for web, with nothing that prevents a later iOS or Android build.
2. Each browser tab that opens the URL behaves as a separate app installation, with its own session.
3. One SQLite database is the durable source of truth. A Worker serves the REST API. Durable Objects handle live data.
4. Floor plans are stored as data. Every room has its own shape, which can be hit-tested, outlined and colored independently.
5. A seeded mock hotel has 5 floors, with varied room shapes and enough data for every flow.
6. Workload limits and assignment rules hold on the server, even with simultaneous taps.

**Not in the prototype:** messaging, push notifications, photo upload, a floor plan editor, offline writes, and native builds. The Messages tab stays as a placeholder.

## Architecture

```text
Any browser: Expo app at /
            │ REST /api/*          │ WebSocket /api/live/*
            ▼                      ▼
        Cloudflare Worker (Hono) + static assets
            │                      │
            │ reads                ├── PropertyDO (one per hotel)
            │                      └── AccessRequestDO (one per request)
            ▼                      │ writes, then broadcasts
        DatabaseDO (SQLite) ◄──────┘
```

One Worker serves the exported app, the API and the sockets from the same origin, so there is one deployment and no CORS in production.

- The Worker runs first for every request. On the app's hostname, `/api/*` goes to the API, and any other unknown path returns the app's `index.html`, using Cloudflare's built-in single-page app setting.
- `lance-admin.winstondu.com` reaches the same Worker, which routes by hostname and serves the admin console there.
- In development, the Worker serves an export of the app, so the app still sees one origin. Expo's dev server is optional, for fast refresh.

### Stack

| Area | Choice |
|---|---|
| App | Expo SDK 58, TypeScript, Expo Router, web output set explicitly to `single` |
| Floor plan | `react-native-svg`, with Gesture Handler and Reanimated for pan and zoom |
| Server data | TanStack Query; live events update or invalidate its cache |
| API | Hono on Workers, Zod schemas shared with the app |
| Database | SQLite in a Durable Object, with Drizzle for schema, migrations and queries |
| Tests | Vitest in the Workers runtime; Playwright, with several tabs as separate phones |

### Repository

```text
apps/mobile      Expo app
apps/api         Worker, Durable Objects, migrations, seed
packages/shared  Zod schemas, types, assignment rules, geometry
floorplans/      Source SVG for each floor, plus the import script
```

## Running in a browser

- **Layout:** on a phone, the app fills the screen. On a wider screen, it is centered in a single phone-sized frame.
- **Installation:** each tab counts as one phone. Its installation ID, secret and session are kept in memory only: no `localStorage`, `sessionStorage`, IndexedDB, cookies or Cache API.
- **Several users on one computer:** open one tab for each person. Reloading a tab makes it a new, unbound phone.
- **Scanning a code:** the admin scans with their device's real camera, through `expo-camera`'s web support. For example, an admin's phone can scan a code shown on a laptop. The browser asks for camera permission; if it is denied or there is no camera, the admin types the code.
- **Demo menu:** a small menu lists the demo sign-ins and has the **Reset demo** button.

The in-memory state sits behind a small interface, so a native build could keep it in SecureStore later.

## Demo admin console

https://lance-admin.winstondu.com is protected by one shared password and is only for running the demo. It shows:

- whether the backend works and can save changes;
- the app admin's username and password, and the staff PINs;
- every table, with a drawing of each floor;
- buttons to reset everything, only the work, or only the users, and to clear added users or phones and access;
- actions on single rows, such as unlocking a person or ending a session;
- the notifications of phones that were set up with a code.

## Durable Objects

### DatabaseDO: one for the whole demo

It holds every table below and applies migrations when it starts. A batch of statements is one transaction. Its storage also has a free daily allowance of 100,000 written rows, so a reset writes only the rows that differ from the seed.

### PropertyDO: one per hotel

All changes to jobs and assignments go through this object: `Worker -> PropertyDO -> DatabaseDO -> broadcast`.

A Durable Object can interleave other requests while it awaits the database, so single-threading alone does not prevent races. Two safeguards handle this:

- **A queue:** each command reads state, checks the rules, writes to the database in one atomic batch, then broadcasts, before the next begins. A failed command doesn't block those behind it.
- **A version check:** the write succeeds only if the job's `version` is unchanged.

The app shows a tapped room as pending until the server confirms it.

It also holds the live sockets for signed-on phones, using WebSocket hibernation. Each event carries the hotel's `revision`. A client that sees a gap, or reconnects, reloads the board over REST.

A socket's first message carries the session token, because browsers can't set WebSocket headers. Unauthenticated sockets are closed.

Timers are not streamed. Clients calculate them from `started_at`.

### AccessRequestDO: one per request

The requester's phone has no hotel yet, so it can't use PropertyDO. This object:

- refreshes unscanned codes every 10 minutes;
- tells the requester when an admin opens or decides the request;
- cancels the request when the app is closed.

**Detecting a closed app:** a dropped socket could mean a closed app or just a poor connection, so these are told apart:

- **Closed:** when the tab is closed or reloaded, the app closes its socket with a specific code, which cancels the request immediately.
- **Dropped:** the running app reconnects using a secret held only in memory. If it doesn't return within 2 minutes, the request is cancelled.
- **Restarted:** the secret is gone. On launch, the app reports its installation ID, which cancels its earlier requests.

Approval requires the requester to be connected at that moment. Durable Objects have a single alarm, so the code refresh and the timeout share it.

**Limitation:** a phone may suspend or shut down a tab or app in the background. Switching away briefly is fine if the app returns within 2 minutes and is still in memory, but the phone's operating system decides that, not Lance.

## Data schema (SQLite)

IDs are text, and times are UTC in milliseconds. Every operational table has a `property_id`.

### Access

| Table | Main columns |
|---|---|
| `properties` | `id`, `name`, `timezone`, `revision`, `demo_now`, default limits (`max_rooms`, `max_checkouts`, `max_floors`) |
| `admins` | `id`, `username` (unique), `password_hash`, `name` |
| `admin_properties` | `admin_id`, `property_id` |
| `staff` | `id`, `property_id`, `name`, `role`, `avatar_color`, `status`, `pin_hash` (null until created), `failed_pin_count`, `locked_at`, optional limit overrides |
| `installations` | `id`, `secret_hash`, `label` |
| `installation_properties` | `installation_id`, `property_id`, `bound_by_admin_id`, `revoked_at` |
| `sessions` | `token_hash`, `installation_id`, `property_id`, `staff_id` or `admin_id`, `expires_at` |
| `access_requests` | `id`, `installation_id`, `wants_phone`, `wants_user`, `name`, `role`, `code_hash`, `code_expires_at`, `status`, `reviewed_property_id`, `reviewed_by`, `phone_decision`, `user_decision` |
| `staff_codes` | `id`, `staff_id`, `purpose` (`first_login`, `pin_reset`), `code_hash`, `expires_at`, `used_at` |
| Notifications of phones bound by a code (no table of their own: a row of `installation_properties` with `bound_by_code_staff_id` set; `acknowledged_at` and `acknowledged_by_admin_id` record an admin's "Ok") | The hotel, the person, the phone, when it happened, whether an admin has Ok'd it, and whether the binding has since been revoked |
| Added to `staff_codes` for reviewing and revoking codes | `issued_by_admin_id`, `revoked_at`, `revoked_by_admin_id`, `bound_installation_id` (the phone the code set up, if any), `set_pin_hash` (the PIN hash the code stored; while it equals the person's `pin_hash`, their PIN is still the one this code created) |

### Building

| Table | Main columns |
|---|---|
| `floors` | `id`, `property_id`, `number`, `name` |
| `floor_plans` | `id`, `floor_id` (unique), `width`, `height`, `decor_json` |
| `plan_spaces` | `id`, `plan_id`, `room_id` (null for non-rooms), `kind`, `label`, `polygon_json`, `label_x`, `label_y` |
| `rooms` | `id`, `property_id`, `floor_id`, `number`, `room_type`, `occupancy`, `condition` (`dirty`, `clean`, `ready`), `out_of_order`, `checkout_date` |

### Work

| Table | Main columns |
|---|---|
| `shifts` | `id`, `staff_id`, `date`, `starts_at`, `ends_at` |
| `jobs` | `id`, `property_id`, `room_id`, `kind` (`clean`, `work_order`, `strip`), `service_date`, `state`, `assignee_id`, `priority`, `planned_minutes`, `started_at`, `completed_at`, `version`; for cleans: `clean_type`, `category`; for work orders: `title`, `description`, `source` |
| `notes` | `id`, `job_id`, `author_id`, `body`, `created_at` |
| `events` | `id`, `property_id`, `revision`, `actor_id`, `type`, `job_id`, `before_json`, `after_json`, `created_at` |

`events` supplies the Activity tab and the data needed for Undo. Undo names an event and succeeds only if the job's `version` has not changed since and work has not started. Undo also rechecks the workload limits, since the previous worker may have filled up in the meantime.

"In cleaning" is not stored on the room. It is derived from an in-progress clean, which keeps room status and work state separate.

## Floor plans

### Storage

Geometry and operations are kept apart: `rooms` knows nothing about shapes, and `plan_spaces` links a shape to a room. A plan can be redrawn without touching room history. The prototype keeps one plan per floor.

- **Rooms and other spaces:** one row each in `plan_spaces`, as a polygon in plan coordinates. Kinds include guestroom, corridor, stairs, elevator, lobby and service.
- **Drawing detail:** walls, door swings, windows and fixtures are stored as paths in `decor_json`. They are drawn but never tapped.

### Drawing and import

I will draw the five plans as SVG files in the repo, at the level of detail of a simple architectural plan: wall thickness, doors, windows, bathrooms, corridors, stairs and elevators.

Each room is one closed, straight-sided shape named with its number, such as `room-207`. Angled and irregular rooms are supported; curves are not. A script turns the files into seed rows. It rejects missing, duplicate or unclosed rooms and shapes outside the building, and warns about suspicious overlaps.

A real hotel's plan could be traced in a drawing tool and imported the same way.

### Tapping and outlining

A tap is converted from screen to plan coordinates, then tested against the room polygons. This is a shared pure function, so it behaves the same on web and native, and near-misses can snap to the closest room. A selected room's polygon is redrawn with a thick outline. Pan and zoom don't trigger taps. Because a desktop mouse can't pinch, the map also has wheel zoom and +/- buttons.

Rooms also have accessible labels, such as "Room 207, vacant dirty, unassigned".

## Mock hotel

Demo Hotel has 5 floors and 58 rooms. Rooms from the video keep their numbers and types where known.

| Floor | Shape | Rooms |
|---|---|---|
| 1 | Lobby, offices and one guest wing | 8 |
| 2 | L-shaped, with corner suites | 14 |
| 3 | The same building outline with a different room mix | 14 |
| 4 | The same building outline, with connecting and accessible rooms | 14 |
| 5 | Set-back top floor with large, irregular suites | 8 |

The seed also includes:

- the five staff members from the video, plus enough housekeepers for five floors;
- one admin who manages both hotels: username `winston@lance.live`, password `lance`. This is deliberately simple because it only protects demo data;
- cleans, strips and work orders in every state;
- one worker near each workload limit, plus an off-shift worker and an out-of-order room, so every "Can't assign" reason can be shown;
- a second hotel with one floor, to demonstrate the property list and choosing a hotel.

**Demo clock:** shifts run from 5 AM to 1 PM, so with a real clock, everyone would be off shift for anyone opening the demo in the evening. Shift, time-left and "today" rules therefore use a clock frozen at 9:41 AM on a fixed demo date. Cleaning timers and code expiry use real time.

**Shared demo data:** the prototype has one shared copy of the hotel, with a **Reset demo** button that restores the seed and returns everyone to the first screen. People using the link at the same time will see each other's changes. Separate copies per link are possible, but need tenant IDs on several tables, a copy process and scheduled cleanup.

## API

| Area | Endpoints |
|---|---|
| Installation | `POST /installations`, `GET /installations/me/properties`, `GET /properties/:id/staff` (names for sign-on; bound phones only) |
| Sign-on | `POST /auth/admin`, `POST /auth/pin`, `POST /auth/code`, `POST /auth/pin/create`, `POST /auth/logout` |
| Requests | `POST /access-requests`, `POST /access-requests/resolve`, `POST /access-requests/:id/decision` |
| Admin | `GET /admin/properties`, `POST /admin/properties/:id/bind` (this phone), `POST /staff`, `POST /staff/:id/codes` |
| Map | `GET /properties/:id/floors`, `GET /floors/:id/plan`, `GET /properties/:id/board` |
| Work | `GET /me/jobs`, `GET /jobs/:id`, `POST /jobs/:id/start`, `/complete`, `/stop`, `/notes` |
| Assignment | `POST /properties/:id/assignments` (`action`, `roomId`, `workerId`, `version`, `requestId`), `POST /events/:id/undo` |
| Live | `GET /live/property/:id`, `GET /live/request/:id` (WebSocket) |
| Demo | `POST /demo/reset` |

`board` includes each worker's workload, for the Find a worker popup and the worker panel.

**Staff codes work from any phone.** `POST /auth/code` checks a code and `POST /auth/pin/create` uses it up. Neither needs the phone to be bound: the server finds the person, and so the hotel, from the code itself. Checking never binds. Creating the PIN consumes the code, sets the PIN, signs the person on and, if the phone was not yet bound to that hotel, binds it and stores a notification for the hotel's admins. The admin panel lists these notifications and can revoke the phone's binding from one, which ends that phone's sessions for the hotel (`GET /admin/notifications` and `POST /admin/notifications/:id/revoke`, where the id is the phone's installation id; the panel polls the list every 5 seconds). `POST /admin/notifications/:id/ok` records an admin's "Ok" on the server; the bell counts the notifications that are neither Ok'd nor revoked. No notification is stored when the phone was already bound.

**Codes can be reviewed and revoked.** `GET /admin/codes` lists every staff code of the selected hotel with its state (unused, used, expired, revoked); the code text is never returned, because only its hash exists. `POST /admin/codes/:id/revoke` marks the code revoked. An unused code then fails with `CODE_REVOKED`. For a used code the server undoes what it granted: it removes the person's PIN and ends their sessions, but only if the PIN is still the one this code stored (compared by hash, so a PIN created later is never removed), and it revokes the binding of the phone the code set up, if that binding is still the code's. The staff account is kept.

**Assignment requests state their intent.** The app decides from what the supervisor sees whether a tap means `assign` or `unassign`. If the server simply toggled, two supervisors tapping the same room for Priya would assign it and then immediately unassign it. An outdated `version` is refused with "This room just changed", and `requestId` makes retries safe.

Refusals return `409` with a reason code and values, such as `LIMIT_CHECKOUTS, 6, 6`. The app turns these into the "Can't assign" text.

## Security

- Passwords and PINs are stored as salted PBKDF2 hashes with a server-side secret. The seeded admin password goes through the same hashing. PINs only work from a phone bound to the hotel, and lock after five failures. A one-time code from an admin is the exception: it works from an unbound phone and binds it. The risk of a leaked code is limited by its expiry (7 days), by working once, and by the notification with Revoke that every new phone produces.
- Tokens and codes are random and stored only as hashes. Codes are short-lived; general rate limiting is left out of the prototype.
- The Worker checks role and hotel on every request.

**Cloudflare plan:** the demo runs on the Free plan, which allows only 10 ms of CPU per Worker request. One hash takes about 20 ms, so passwords and PINs are hashed in Durable Objects, spread over four instances. The settings are PBKDF2-HMAC-SHA-256, 100,000 iterations, a 16-byte salt and a 256-bit result. The measurements are in [docs/DEV.md](docs/DEV.md).

## Build order

Each step ends with something that can be demonstrated.

1. **Skeleton:** the app deployed to its URL, open in two browsers and talking to the Worker, the database and a Durable Object. Includes the hashing measurement.
2. **Floor plans:** one floor drawn, imported, rendered and tappable first; then the other four, with pan, zoom and outlines.
3. **Map and assignment:** Select, Assign, worker panel, limits and Undo, live across two browsers.
4. **Housekeeper work:** My work, start and complete a clean, with the map updating live.
5. **Access:** binding, sign-up, approval, codes and PINs.
6. **Maintenance and finish:** work orders, all seeded edge cases, reset and visual polish.

Floor plans come first because they are the least proven part. Until step 5, the app uses seeded sign-ins.

## Key tests

- Two supervisors assign to a worker's last slot at once: exactly one succeeds.
- Two supervisors tap the same room for the same worker: it ends up assigned.
- Retrying a request has no further effect.
- A housekeeper starts a clean just before a supervisor reassigns it: the reassignment is refused.
- Closing the requester's app cancels the request at once; a brief connection drop does not.
- Two tabs of one browser stay signed in as different people.
- A clean completed on Maya's phone updates Jordan's map without a refresh.
- A tap in every seeded room's polygon selects that room at several zoom levels.
