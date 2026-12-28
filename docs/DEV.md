# Lance prototype: run, test, deploy

What to build against is in [CONTRACT.md](CONTRACT.md). This file is how to work in the repo.

## Layout

```text
apps/mobile      Expo app (SDK 58, Expo Router, web output "single")
apps/api         Cloudflare Worker: Hono API, Durable Objects (one of them is the database), schema and migrations, seed, admin console
packages/shared  Zod schemas, types, rules (workload, assignment), geometry, demo clock, colours
floorplans/      Source SVG per floor and the import script (seed stream)
scripts/         build-web, dev, deploy
e2e/             Browser checks (Playwright)
docs/            CONTRACT.md, DEV.md
```

npm workspaces, Node 22. Install once at the root: `npm install`.

## Commands (run at the repo root)

| Command | Does |
|---|---|
| `npm run typecheck` | TypeScript for shared, api (regenerates binding types first) and mobile |
| `npm test` | Vitest: shared (plain) and api (inside the Workers runtime with throw-away Durable Objects, the database among them) |
| `npm run dev` | The whole stack on one origin with a freshly migrated local database |
| `npm run build:web` | Export the Expo app for the web |
| `npm run e2e` | One command: a fresh seeded stack on one port, every browser suite against it, then stop. `-- --serve` leaves the stack up for manual testing |
| `npm run deploy` | Typecheck, test, export, deploy the Worker, check it answers |

Scoped runs while iterating:

```sh
npm run typecheck -w @lance/shared      # or @lance/api, @lance/mobile
npm test -w @lance/shared
npm test -w @lance/api -- test/access   # only your directory
```

## Running locally

```sh
npm run dev
# app:           http://127.0.0.1:8787
# admin console: http://lance-admin.localhost:8787     (password: winstonlance)
```

`npm run dev` copies `apps/api/.dev.vars.example` to `.dev.vars` if needed, wipes the local database, exports the app, and starts the Worker (`cf dev`, which runs Vite with the Cloudflare plugin). The first API request loads the mock hotels when the database is empty (`seedIfEmpty`).

| Flag | Effect |
|---|---|
| `--keep` | keep the local database from the last run |
| `--no-web` | do not export the app first (API-only work, or you export separately) |
| `--hot` | also start Expo's dev server with fast refresh on `LANCE_EXPO_PORT`, pointed at this Worker's API |

| Variable | Default | Purpose |
|---|---|---|
| `LANCE_PORT` | `8787` | port of the Worker |
| `LANCE_STATE_DIR` | `apps/api/.cloudflare/state-dev` | local Durable Object data, which includes the database |
| `LANCE_WEB_DIST` | `apps/mobile/dist` | web export directory served as static assets |
| `LANCE_EXPO_PORT` | `LANCE_PORT + 1` | Expo dev server with `--hot` |
| `LANCE_INSPECTOR_PORT` | off | workerd debugger port |

**Several stacks at once.** Other people (or agents) may run their own stack from the same checkout. Give yours its own port, state and export so they cannot collide (port ranges are in CONTRACT.md §12):

```sh
S=/tmp/claude-0/s/443332858486/scratchpad/<stream>
LANCE_PORT=8750 LANCE_STATE_DIR=$S/state LANCE_WEB_DIST=$S/web npm run dev
```

Start it in the background, remember the PID, and stop it when you are done (`kill <pid>` stops the script and the Worker it started).

**Seeing app changes.** The one-origin app is a static export. After changing app code run `LANCE_WEB_DIST=$S/web npm run build:web` again (about 20 seconds); a running `npm run dev` serves the new files without a restart. Reload the page (which also gives you a new phone). For fast refresh while styling, use `--hot` and open the Expo port instead; the API allows `http://localhost:*` origins for exactly this.

**Things that bite**

- Use `http://127.0.0.1:<port>` in Playwright, not `localhost`: the dev server listens on IPv4 only and Chromium may try IPv6 first. `lance-admin.localhost` works in Chromium.
- The admin console without DNS tricks: `curl -H "X-Lance-Host: admin" http://127.0.0.1:8787/` (the header is honoured only for localhost requests).
- The admin console links to the app of the stack it was opened on: a local console (`lance-admin.localhost:<port>`) links to `http://127.0.0.1:<port>`, the deployed one to https://lance.winstondu.com (`appUrlFor` in `apps/api/src/admin/index.ts`).
- Phones shorter than 760 px get a compact map (`compact` in `apps/mobile/src/features/map/MapScreen.tsx`): map buttons down the side, the worker's bars two to a row, and the panel gives a message its line before the map does. The `tabs` suite checks it at 360 × 640.
- Do not edit `apps/api/.dev.vars` per stack; it is shared by every local stack. Per-stack settings go in the `LANCE_*` variables.
- Local secrets are `HASH_SECRET=local-dev-hash-secret-not-for-production` and `ADMIN_CONSOLE_PASSWORD=winstonlance`. Hashes made locally do not verify in production and vice versa, which is fine: each database is seeded where it runs.
- Schema changes: edit `apps/api/src/db/schema.ts`, then `npm run db:generate -w @lance/api` to add a migration under `apps/api/migrations/`. Nothing applies it by hand: the database object does when it next starts (dev, tests and production alike). The schema is foundation-owned, so say so in your report if you had to.

## Tests

**Shared** (`packages/shared/test`): plain Vitest. Rules and geometry are tested here.

**API** (`apps/api/test`): each file runs in the Workers runtime with its own fresh Durable Objects, so with its own empty database that has every table. `AUTO_SEED` is off: insert what you need, or call `resetAll()` from `src/seed` for the full mock hotel.

```ts
import { call, openSocket, record } from "../helpers";

const res = await call("POST", "/api/auth/pin", { installation, body: { propertyId, staffId, pin: "1234" } });
expect(res.status).toBe(200);

const socket = await openSocket("/api/live/property/p1");
const log = record(socket);
socket.send(JSON.stringify({ type: "auth", token, installation }));
expect(await log.next()).toMatchObject({ type: "ready" });
```

`call` goes through the Worker's real `fetch` (hostname routing, guards, error handler). Pass `origin: ADMIN_ORIGIN` for the admin console. Put your tests in your own directory (`test/access`, `test/work`, `test/seed`, `test/admin`).

**Browser** (`e2e/`): Playwright is preinstalled; `require("playwright")` works anywhere, never run `playwright install`. `e2e/lib.cjs` has `launch`, `openPhone` (one tab = one separate phone), `browserStorage` / `assertNoBrowserStorage`, `shot`, `phoneState`.

One command starts a fresh, migrated and seeded stack on one port (app, API and admin console), runs the suites and stops it:

```sh
S=/tmp/claude-0/s/443332858486/scratchpad/<you>
LANCE_PORT=8900 LANCE_STATE_DIR=$S/state LANCE_WEB_DIST=$S/web LANCE_E2E_OUT=$S/out npm run e2e
npm run e2e -- --only=story,smoke     # some suites
npm run e2e -- --serve                # only start the stack and leave it up: app on http://127.0.0.1:$LANCE_PORT,
                                      # admin console on http://lance-admin.localhost:$LANCE_PORT (password winstonlance)
```

Against a stack that is already running (nothing is started; set both URLs):

```sh
LANCE_URL=http://127.0.0.1:8900 node e2e/story.cjs
LANCE_URL=https://lance.winstondu.com LANCE_ADMIN_URL=https://lance-admin.winstondu.com npm run e2e -- --only=smoke,admin
```

| Suite | File | Covers | Resets the demo data |
|---|---|---|---|
| `smoke` | `e2e/smoke.cjs` | shell renders, guarded paths, tabs are separate phones, nothing stored in the browser, `/api/health`, admin host | no |
| `story` | `e2e/story.cjs` | the main story of VERIFICATIONS.md tapped through the real screens on four phones (admin bind, sign-up and approval, PIN, map, assign, My work, start, complete, live map) | yes |
| `access` | `e2e/access/access.cjs` | binding, requests, PINs, codes, QR scanning with a fake camera, demo reset | yes |
| `work` | `e2e/work/work.cjs` | My work, job detail, timer, notes, activity, live assignment notices | yes |
| `map` | `e2e/map/live.cjs` | all floors, hit testing in every room, assign / undo / refusal, live updates from a second phone | yes |
| `admin` | `e2e/admin/console.cjs` | password gate, status, sign-ins, every data tab; with `LANCE_ALLOW_RESET=1` (set automatically on a local stack) every reset and row action | only with `LANCE_ALLOW_RESET=1` |
| `tabs` | `e2e/tabs/tabs.cjs` | the acceptance suite: every P0 check with all phones as tabs of one browser context, touch gestures, storage, the admin console's resets seen from the app, and the pictures (`LANCE_SHOTS_DIR`). `ONLY=story,look` runs some groups | yes |

Do not run the resetting suites against production while someone is using the demo. Screenshots go to `LANCE_E2E_OUT` (default `e2e/out/`, ignored by git). `npx tsx --test e2e/work/logic.test.ts` runs the work screens' pure logic tests.

Because the app keeps nothing in the browser, an "already bound" phone in a test is made by logging in as admin in that tab, choosing the hotel and logging out again.

## Deploying

```sh
export CLOUDFLARE_ACCOUNT_ID="$CLOUDFLARE_ACCOUNTID"   # the account id is in the environment under a misspelt name; the scripts map it too
npm run deploy
```

| Thing | Value |
|---|---|
| Worker | `lance-demo` |
| App | https://lance.winstondu.com |
| Admin console | https://lance-admin.winstondu.com |
| Database | SQLite in the Durable Object `DatabaseDO`, instance `main` (`apps/api/src/do/database-do.ts`). **Not D1.** |
| Durable Objects | `PropertyDO`, `AccessRequestDO`, `DatabaseDO` (SQLite-backed, declared in `worker.exports`) |
| Secrets | `HASH_SECRET` (random, set once), `ADMIN_CONSOLE_PASSWORD` (`winstonlance`) |

- Configuration is `apps/api/cloudflare.config.ts` (the `cf` CLI; there is no Wrangler config). Adding the `DatabaseDO` class needed nothing beyond its line in `worker.exports`. Static assets are whatever is in `LANCE_WEB_DIST`: `apps/api/vite.config.ts` points Vite's `publicDir` at it, because `cloudflare.config.ts` has no assets directory setting.
- Every request runs the Worker first (`assets.runWorkerFirst: true`) so it can route by hostname; the app host then falls through to the assets binding, which serves `index.html` for unknown paths (`notFoundHandling: "single-page-application"`).
- Expo's export contains files with `+` and `@` in their names. The assets layer only serves the canonical percent-encoded spelling and redirects every other one, which looped in Chromium; `canonicalAssetRequest` in `apps/api/src/app.ts` asks for the canonical path directly. Keep it if you touch the fallback route.
- Secrets stay on the Worker between deploys. To set them again: `npm run deploy -- --secrets-file=/path/to/file.env` (lines `HASH_SECRET=…` and `ADMIN_CONSOLE_PASSWORD=…`), or `echo "$VALUE" | npx cf workers secrets update HASH_SECRET --worker lance-demo --type secret_text`. **Changing `HASH_SECRET` invalidates every stored hash**; run a full reset from the admin console afterwards. Never commit or print it.
- Migrations need no command: `DatabaseDO` applies the files in `apps/api/migrations/` it has not applied yet when it starts, locally, in tests and in production (each file in one transaction, recorded in its `_migrations` table). A deploy restarts the object, so a new migration is applied on the first request after it.
- Other Workers and D1 databases in the account belong to other projects. Do not touch them. The D1 database `lance-demo` (`bb6dac91-d9a9-4027-bf6c-19e4f90cc006`) was this project's database until 2026-12-28; the Worker no longer has a binding to it and nothing reads it. It was left in place, not deleted.
- **Why the database is a Durable Object and not D1.** The account is on the Free plan, and D1 allows 100,000 row writes a day across the whole account (every index entry counts; the count restarts at midnight UTC). On 2026-12-28 a day of browser test runs against production wrote 125,000 rows (a reset then deleted and re-inserted both hotels, about 1,500 rows a time). From then until midnight D1 refused every UPDATE and DELETE, for this demo and for every other D1 database of the account: no phone could be bound, nothing approved or reset. The tables therefore moved, unchanged, into the SQLite storage of one Durable Object (`DatabaseDO`). `apps/api/src/lib/db.ts` is its client and keeps the interface the code was written against (`db()` for Drizzle, `rawDb()` for SQL, `batch` for atomic groups), so routes, seed and admin console are as they were. A batch is one round trip and one real transaction.
  - **Durable Object storage has a daily allowance too: 100,000 written rows and 5 million read rows a day on the Free plan, for all SQLite-backed objects of the account together, restarting at midnight UTC.** It is a separate count from D1's. Over it, Cloudflare's documentation says objects cannot start at all until the count restarts, which would stop this demo completely (and any other project's Durable Objects in the account). So the care about written rows still applies:
  - **A reset writes only what differs from the seed** (`apps/api/src/seed/sql.ts`: `deleteOthers` and `writeRows` with `upsertOn`). A reset of an unused demo writes about 25 rows, a reset after a full story run a few hundred at most; `rowsWritten` in the reset's answer and "Database rows written" in the admin console say how many. `test/seed/reset.test.ts` ("a reset writes only what differs") keeps it that way. Do not go back to `DELETE FROM` plus insert for seeded tables. The first load of an empty database writes a few thousand rows, once.
  - `/api/health` (`writes`) and the admin console's Status ("Database, saving changes") ask the database object whether changes are accepted (`writable` in `database-do.ts`, through `assertWritable`). It answers from the latest real write when there was one in the last minute, and otherwise makes a test change that changes nothing (one written row, at most once a minute). A real write that is refused is reported at once, and while changes are refused every question is a new test. Because it is one object for both sites, the app's health and the console's Status cannot disagree. (Before, each Worker isolate kept its own answer for a minute, and the console could say Working while the app's health said refused.)
  - App users see "The server can't save changes right now. Try again later." (`STORAGE_UNAVAILABLE`, HTTP 503); the database's own text goes to the Worker log and to the admin console only (`errorResponse` in `apps/api/src/lib/errors.ts`). What a Durable Object says when the account is over its allowance has not been seen; `isStorageRefusal` matches the likely wordings, anything else is shown as a plain server error.
  - Do load and repetition tests on a local stack, and do not run the resetting browser suites against production in a loop.
- The API token is in `CLOUDFLARE_API_TOKEN`. Never print or commit it.

## PBKDF2 measurements

TECH_PLAN.md worried that password hashing would not fit the Free plan's 10 ms of CPU per Worker request and planned to run it inside a Durable Object. Measured on the deployed Worker on 2026-12-28 with `GET /api/health/pbkdf2` (PBKDF2-HMAC-SHA-256, 100,000 iterations, which is also the most Workers' WebCrypto accepts):

| Where | Runs in one request | Result |
|---|---|---|
| Worker isolate | 1 | HTTP 200 every time over 12 sequential requests; total request time 0.21–0.54 s (same as the 1-iteration baseline of about 0.3 s) |
| Worker isolate | 10 / 30 / 50 | HTTP 200; 0.64 s / 1.27 s / 1.31 s total, so about **20 ms of CPU per derivation** |
| Worker isolate | 50, six requests in a row (about 1 s of CPU each) | all HTTP 200, 1.06–2.02 s; no CPU-limit error (1102) |
| Worker isolate | 3 per request, 25 concurrent requests | 23 × HTTP 200; 2 connections were reset on the way (the sandbox's outbound proxy, not a Worker error page) |
| Durable Object (RPC from the Worker) | 1 | 65–111 ms per derivation including the RPC (283 ms on a cold object) |
| Durable Object | 10 / 30 | 68 ms / 51 ms per derivation |

The Worker's own clock only advances on I/O, so the in-Worker `ms` field is not meaningful; the totals above are client-side.

**First choice, which was wrong:** deriving in the Worker isolate, because the probe above never failed. Real sign-ins did: an independent test on 2026-12-28 got HTTP 503 with Cloudflare error 1102 (Worker exceeded resource limits) on 5 of 12 admin logins spaced 5 s apart, on 15 of 15 spaced 0.2 s apart, on every second wrong-password login, and on some demo resets (16 derivations in one request). The probe is a bare GET; why the platform let it through and not a sign-in was not established, so do not trust the probe as proof that in-Worker hashing is safe.

**Chosen:** 100,000 iterations, 16-byte salt, 256-bit output, derived **inside a Durable Object** (`PBKDF2.inDurableObject = true` in `apps/api/src/lib/crypto.ts`). Hashing runs in PropertyDO instances named `__hasher_0…3` through `LanceDurableObject.pbkdf2Hex`; the Worker request only waits, which costs it no CPU. A sign-in takes about 60 ms longer. The seed hashes its 15 PINs in parallel over the four objects. After this change the same script that failed (admin login and PIN sign-on, 0.2 s and 5 s apart, wrong passwords, 16 full resets in a row) got no 1102 at all. Stored hashes are unaffected: the format records its iteration count and the derivation is identical in both places.

The local check for it is the `cpu` group of the tabs suite (`ONLY=cpu node e2e/tabs/tabs.cjs`); it only means something against production, because the local runtime has no CPU limit.

The probe: `curl -H "X-Admin-Password: winstonlance" "https://lance.winstondu.com/api/health/pbkdf2?iterations=100000&where=worker&runs=10"` (`where=do` for the Durable Object).

## Installed app dependencies

Already in `apps/mobile` so streams do not need to touch `package.json`: `expo-router`, `react-native-web`, `react-native-svg`, `react-native-gesture-handler`, `react-native-reanimated`, `react-native-safe-area-context`, `react-native-screens`, `@tanstack/react-query`, `expo-camera` (QR scanning on the web too), `react-native-qrcode-svg` (drawing the request code), `@expo/vector-icons`, `zod`. In `apps/api`: `hono`, `drizzle-orm`, `zod`. At the root: `tsx` for scripts (`npx tsx floorplans/import.ts`).
