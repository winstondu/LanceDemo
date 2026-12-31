# Demo data: who is who, and which room shows what

The mock hotels that every reset loads. The source is `apps/api/src/seed/hotel.ts` (people, rooms,
work) and `floorplans/` (geometry); `apps/api/test/seed` checks everything on this page against
the shared rules. If this page and the code disagree, the code wins.

- **Clock.** Shift, time-left and "today" rules use 9:41 AM on 2026-10-22. A 5 AM – 1 PM shift
  therefore has 199 minutes left. Timers of work in progress run on real time.
- **Reset.** `POST /api/demo/reset` (the app's Reset demo button, or the admin console) puts all
  of this back. Scopes: `all`, `work`, `staff`, `access` (see "Resets" at the end).

## Sign-ins

| Who | Sign-in |
|---|---|
| Admin (both hotels) | `winston@lance.live` / `lance` |
| Admin console at lance-admin.winstondu.com | password `winstonlance` |

The same list, machine-readable: `GET /api/demo/info` (for the demo menu) and `demoSignIns()` in
`apps/api/src/seed/index.ts` (for the admin console).

### Demo Hotel (5 floors, 58 rooms)

Hotel limits: 10 rooms, 6 checkouts, 2 floors per housekeeper. Bars are value / limit at the start.

| Name | Role | PIN | Shift | Time (min) | Rooms | Checkouts | Floors | Use them for |
|---|---|---|---|---|---|---|---|---|
| Jordan Blake | Supervisor | 4444 | 5 AM – 1 PM | | | | | The map. My work holds the 10 open strips. |
| Maya Chen | Housekeeper | 1111 | 5 AM – 1 PM | 105/199 | 7/10 | 3/6 | 1/2 | The video's housekeeper flow: 4 rooms to do (103, 104, 105, 106), 3 done. Nothing in progress, so she can start 103. |
| Priya Patel | Housekeeper | 2222 | 5 AM – 1 PM | 80/199 | 6/10 | 3/**4** | 1/2 | The main story: 207 goes to her. Her own checkout limit is 4 (an override of the hotel's 6). |
| Rosa Alvarez | Housekeeper | 3333 | 5 AM – 9:30 AM | 0/0 | 2/10 | 1/6 | 1/2 | Off shift: her shift has ended. Both her rooms are done; the rest of floor 3 is unassigned. |
| Sam Okafor | Maintenance | 5555 | 5 AM – 1 PM | 175/199 | | | | Working on "AC not cooling" in 305 (running for 1 h 53 min). Near the time limit. |
| Dana Kim | Housekeeper | 6666 | 5 AM – 1 PM | 55/199 | 5/10 | 1/6 | 1/2 | The free pair of hands: most taps for Dana succeed. |
| Luis Ortega | Housekeeper | 7777 | 5 AM – 1 PM | 185/199 | 6/10 | 2/6 | 1/2 | Floor 5 suites. At the time limit. |
| Aisha Bello | Housekeeper | 8888 | 5 AM – 1 PM | 140/199 | 9/10 | 3/6 | 2/2 | Cleaning 402 right now (timer started 12:40 before the reset). At the floors limit. |
| Grace Lin | Housekeeper | 9999, **locked** | 5 AM – 1 PM | 155/199 | 10/10 | 4/6 | 2/2 | At the rooms limit. Locked out after five wrong PINs: 9999 is refused until an admin issues a reset code. |
| Ben Carter | Maintenance | 1212 | 5 AM – 1 PM | 30/199 | | | | Maintenance with room for any open work order. |
| Tomas Reyes | Housekeeper | **none yet** | 1 PM – 9 PM | 0/0 | 0/10 | 0/6 | 0/2 | New hire whose account the admin created ahead of time: no PIN, needs a code. Off shift: his shift hasn't started. |

One avatar colour is still free (rust), so the first person who signs up gets a colour of their own.

### Harbor Inn (1 floor, 6 rooms)

Hotel limits: 8 rooms, 5 checkouts, 1 floor.

| Name | Role | PIN |
|---|---|---|
| Casey Morgan | Supervisor | 1010 |
| Lena Fischer | Housekeeper | 2020 |
| Marco Silva | Housekeeper | 3030 |
| Pat Nguyen | Maintenance | 4040 |

It exists to show the property list, choosing a hotel as admin, and that each hotel lists only its
own staff. Rooms 101–106: 101 and 102 to do for Lena, 103 done; 104 done and 105 to do for Marco;
106 unassigned; a work order "Dripping tap" in 105 for Pat.

## Hotel totals at the start (Demo Hotel)

`20 of 45 assigned rooms done · 10 unassigned`

| Rooms | Occupied | Dirty | Ready | Out of order | Departures | Stayovers |
|---|---|---|---|---|---|---|
| 58 | 33 | 35 | 4 | 1 | 25 | 30 |

55 rooms have a clean today; 101, 214 and 410 do not. Unassigned: 207, 210, 302, 303, 304, 305,
306, 407, 413, 505 (floors 2, 3, 4 and 5). There are 23 strips (10 open, all with Jordan) and 12
work orders (1 in progress, 2 done, 5 assigned and waiting, 4 unassigned).

## One tap per "Can't assign" reason

On a freshly reset hotel: sign on as Jordan (4444), open the map, tap **Assign**, pick the worker,
tap the room.

| Reason | Pick | Tap | The app says |
|---|---|---|---|
| Rooms limit | Grace | 407 (floor 4) | Can't assign: Grace is at 10 of 10 rooms. |
| Checkouts limit | Priya | 207, then 210 (floor 2) | 207 is assigned (4 of 4, reaching a limit exactly is allowed); then: Can't assign: Priya is at 4 of 4 checkouts. |
| Floors limit | Aisha | 303 (floor 3) | Can't assign: Aisha is at 2 of 2 floors. |
| Floors limit, the long way | Maya | 303, then 407 | 303 is assigned (2 of 2 floors); then: Can't assign: Maya is at 2 of 2 floors. |
| Time limit (housekeeper) | Luis | 505 (floor 5) | Can't assign: Luis has 185 of 199 minutes planned, and this needs 30. |
| Time limit (maintenance) | Sam | 302 (floor 3) | Can't assign: Sam has 175 of 199 minutes planned, and this needs 60. |
| Time limit, the long way | Sam | 413, then 501 | 413's work order is assigned (190 of 199); then: Can't assign: Sam has 190 of 199 minutes planned, and this needs 30. |
| No matching work (clean) | Dana | 101 (floor 1) | Can't assign: 101 doesn't need a clean. |
| No matching work (work order) | Ben | 207 | Can't assign: 207 has no open work order. |
| Work in progress (clean) | Dana | 402 (floor 4) | Can't assign: Aisha is already cleaning 402. |
| Work in progress (work order) | Ben | 305 (floor 3) | Can't assign: Sam is already working on 305. |
| Work done (clean) | Dana | 102 (floor 1) | Can't assign: 102 is already cleaned. |
| Work done (work order) | Ben | 211 (floor 2) | Can't assign: the work order in 211 is done. |
| Room out of order | Dana | 302 (floor 3) | Can't assign: 302 is out of order. |
| Worker off shift (ended) | Rosa | any room with a clean | Can't assign: Rosa's shift has ended. |
| Worker off shift (not started) | Tomas | any room with a clean | Can't assign: Tomas's shift hasn't started. |

Taps that succeed:

| Pick | Tap | Result |
|---|---|---|
| Priya | 207 | "207 assigned to Priya". Her panel goes to 100/199 min, 7/10 rooms, 4/4 checkouts FULL, 1/2 floors. |
| Dana | 210, 407, 413 or 505 | Assigned. Dana has room for anything; a third floor is refused. |
| Dana | 204 | "204 moved from Priya to Dana". |
| Dana | 208 | Unassigned (it is hers). |
| Maya | 303, 304, 306 | Assigned, up to 10 of 10 rooms. |
| Ben | 302 | The leak's work order is assigned: maintenance may work in an out-of-order room. |
| Ben | 409 | The work order is assigned; the clean stays with Grace. |

Every unassigned room except 302 can be taken by at least one housekeeper.

## Rooms that demonstrate a case

| Case | Room |
|---|---|
| The video's clean: Vacant dirty, Full service, 30 min, Standard, then Vacant clean | 103 (Maya) |
| The video's unassigned rooms | 207 (KING) and 306 (SUITE), both Refresh |
| The video's work order: High priority, in progress, the guest's complaint | 305 "AC not cooling" (Sam) |
| In cleaning, with a running timer | 402 (Aisha) |
| Out of order, with a clean nobody may take and a work order | 302 |
| Does not need a clean | 101 and 410 (vacant ready), 214 (occupied clean: the guest declined service) |
| Already cleaned | 102, 107, 108, 201, 202, 203 and 14 more |
| Ready (inspected) | 101, 201, 301, 410 |
| Due out: occupied, checking out today, so the clean is a checkout | 408, 409 |
| Notes on a clean | 104, 206, 302, 402, 503 |
| Note on a work order | 305 |
| Clean assigned and an unassigned work order in the same room | 409 (Grace has the clean), 501 (Luis has the clean) |
| A strip still open / already closed while the clean waits | 103 open; 106 closed |
| Work orders in every state | 305 in progress; 108 and 211 done; 106, 204, 312, 402, 503 waiting; 302, 409, 413, 501 unassigned |
| Angled or irregular shapes on the map | 106, 206, 210, 214, 306, 309, 310, 314, 405, 406, 410, 414, 503, 506, 508 |

## Every room

Clean: category · type · planned minutes · who · state. Strips are always with the supervisor.

| Room | Type | Status | Clean | Strip | Work order |
|---|---|---|---|---|---|
| 101 | KING | VR | none |  |  |
| 102 | KING | VC | Checkout · Full service · 30 min · Maya · done | done |  |
| 103 | KING | VD | Checkout · Full service · 30 min · Maya · not started | not started |  |
| 104 | QNQN | OD | Stayover · Refresh · 15 min · Maya · not started |  |  |
| 105 | KING | OD | Stayover · Refresh · 15 min · Maya · not started |  |  |
| 106 | SUITE | VD | Checkout · Full service · 45 min · Maya · not started | done | Bathroom fan rattles (standard, 30 min, Sam, not started) |
| 107 | QNQN | OC | Stayover · Refresh · 15 min · Maya · done |  |  |
| 108 | KING | OC | Stayover · Refresh · 15 min · Maya · done |  | Loose towel rail (low, 20 min, Sam, done) |
| 201 | KING | VR | Checkout · Full service · 30 min · Priya · done | done |  |
| 202 | QNQN | OC | Stayover · Refresh · 15 min · Priya · done |  |  |
| 203 | KING | VC | Checkout · Full service · 30 min · Priya · done | done |  |
| 204 | QNQN | OD | Stayover · Refresh · 15 min · Priya · not started |  | TV remote not working (low, 15 min, Sam, not started) |
| 205 | KING | VD | Checkout · Full service · 30 min · Priya · not started | not started |  |
| 206 | SUITE | OD | Stayover · Full service · 35 min · Priya · not started |  |  |
| 207 | KING | VD | Checkout · Refresh · 20 min · unassigned · not started | not started |  |
| 208 | KING | OD | Stayover · Refresh · 15 min · Dana · not started |  |  |
| 209 | QNQN | OD | Stayover · Refresh · 15 min · Dana · not started |  |  |
| 210 | SUITE | VD | Checkout · Full service · 45 min · unassigned · not started | not started |  |
| 211 | KING | OC | Stayover · Refresh · 15 min · Dana · done |  | Bedside lamp out (low, 15 min, Ben, done) |
| 212 | QNQN | OD | Stayover · Full service · 25 min · Dana · not started |  |  |
| 213 | KING | VC | Checkout · Full service · 30 min · Dana · done | done |  |
| 214 | SUITE | OC | none |  |  |
| 301 | KING | VR | Checkout · Full service · 30 min · Rosa · done | done |  |
| 302 | QNQN | OOO (VD) | Checkout · Full service · 30 min · unassigned · not started | not started | Water leak from ceiling (high, 60 min, unassigned, not started) |
| 303 | KING | OD | Stayover · Refresh · 15 min · unassigned · not started |  |  |
| 304 | KING | VD | Checkout · Full service · 30 min · unassigned · not started | done |  |
| 305 | QNQN | OD | Stayover · Refresh · 15 min · unassigned · not started |  | AC not cooling (high, 45 min, Sam, in progress) |
| 306 | SUITE | VD | Checkout · Refresh · 20 min · unassigned · not started | not started |  |
| 307 | KING | OC | Stayover · Refresh · 15 min · Grace · done |  |  |
| 308 | SUITE | OD | Stayover · Full service · 35 min · Grace · not started |  |  |
| 309 | STUD | OC | Stayover · Refresh · 15 min · Grace · done |  |  |
| 310 | STUD | VD | Checkout · Full service · 30 min · Grace · not started | done |  |
| 311 | KING | OD | Stayover · Refresh · 15 min · Grace · not started |  |  |
| 312 | KING | OC | Stayover · Refresh · 15 min · Grace · done |  | Low shower pressure (standard, 40 min, Sam, not started) |
| 313 | QNQN | VC | Checkout · Full service · 30 min · Grace · done | done |  |
| 314 | SUITE | OC | Stayover · Full service · 35 min · Rosa · done |  |  |
| 401 | KNGA | OD | Stayover · Refresh · 15 min · Aisha · not started |  |  |
| 402 | KNGA | VD | Checkout · Full service · 30 min · Aisha · in progress | done | Window latch broken (standard, 45 min, Sam, not started) |
| 403 | QNQC | OC | Stayover · Refresh · 15 min · Aisha · done |  |  |
| 404 | QNQC | OC | Stayover · Refresh · 15 min · Aisha · done |  |  |
| 405 | KING | VC | Checkout · Full service · 30 min · Aisha · done | done |  |
| 406 | KING | OD | Stayover · Refresh · 15 min · Aisha · not started |  |  |
| 407 | KING | VD | Checkout · Full service · 30 min · unassigned · not started | not started |  |
| 408 | QNQC | OD | Checkout · Full service · 30 min · Grace · not started |  |  |
| 409 | QNQC | OD | Checkout · Full service · 30 min · Grace · not started |  | Sink drains slowly (standard, 30 min, unassigned, not started) |
| 410 | SUITE | VR | none |  |  |
| 411 | QNQC | OD | Stayover · Refresh · 15 min · Grace · not started |  |  |
| 412 | QNQC | OC | Stayover · Refresh · 15 min · Aisha · done |  |  |
| 413 | KING | VD | Checkout · Full service · 30 min · unassigned · not started | not started | Squeaky door closer (low, 15 min, unassigned, not started) |
| 414 | SUITE | OD | Stayover · Full service · 35 min · Aisha · not started |  |  |
| 501 | SUITE | OD | Stayover · Full service · 35 min · Luis · not started |  | Minibar not cold (standard, 30 min, unassigned, not started) |
| 502 | SUITE | VD | Checkout · Full service · 45 min · Luis · not started | done |  |
| 503 | PENT | VD | Checkout · Full service · 60 min · Luis · not started | not started | Balcony door sticks (standard, 30 min, Ben, not started) |
| 504 | SUITE | OC | Stayover · Refresh · 20 min · Luis · done |  |  |
| 505 | STUD | VD | Checkout · Full service · 30 min · unassigned · not started | not started |  |
| 506 | PENT | OD | Stayover · Full service · 45 min · Luis · not started |  |  |
| 507 | SUITE | OC | Stayover · Refresh · 20 min · Luis · done |  |  |
| 508 | SUITE | VD | Checkout · Full service · 45 min · Aisha · not started | done |  |

Planned minutes: checkout full service 30 (suite 45, penthouse 60); stayover full service 25
(suite 35, penthouse 45); refresh 15 (suite 20, and 20 for the two vacant refreshes of the video);
strip 10.

## Where the data follows the video, and where it does not

- Rooms 101–107, 201–207 and 301–306 keep their numbers. The room types the video shows (103 KING,
  104 QNQN, 105 KING, 106 SUITE, 207 KING, 306 SUITE) and its clean types are kept.
- Statuses are the video's at its start: 103 is still dirty, 207 and 306 are unassigned, the AC
  work order in 305 is in progress. Maya has four rooms to do and three done.
- The hotel is bigger (58 rooms on 5 floors instead of 20 on 3), so floor 1 has a room 108 and
  floors 2 and 3 have fourteen rooms.
- Two things follow PROPOSED.md's examples instead of the video: 302 is out of order ("302 is out
  of order"), and Rosa's shift has ended ("Rosa's shift has ended"), so her floor 3 rooms other
  than the two she finished are unassigned.
- The AC work order belongs to Sam, the maintenance worker (in the video it sits on the
  supervisor's phone). Sign on as Sam (5555) to complete it.
- The proposal's corrections apply: categories are Checkout and Stayover (only occupied rooms are
  stayovers, so 207 and 306 are checkouts with a Refresh clean), a strip is closed before its
  clean starts, each person has one colour, and work orders have planned minutes.

## Resets

| Scope | Puts back | Leaves alone | Phones |
|---|---|---|---|
| `all` | Everything on this page | Nothing: phones, sessions, requests, codes and notifications of phones set up with a code are removed | Every phone returns to the first screen as a new phone |
| `work` | Rooms, shifts, jobs, notes, activity, floor plans | People, PINs, phones, sessions. People added during the demo stay and get the default shift again. | Stay signed on and reload the hotel |
| `staff` | The seeded people with their seeded PINs and limits: Grace locked and Tomas without a PIN, as above | Rooms and work, except that work of removed people becomes unassigned (and not started if it was running). Phones stay bound. | Every staff session ends |
| `access` | Nothing | Hotels, people, PINs, work | Phones, bindings, sessions, access requests, one-time codes and notifications of phones set up with a code are removed; every phone starts again |

Every reset is one atomic database batch, can be repeated, and works on a database in any state: a
partial reset on a database without the hotels loads everything. Each moves the hotels' `revision`
forward, never back. Hotel ids (`prop_demo_hotel`, `prop_harbor_inn`), staff ids (`staff_maya`),
room ids (`room_207`) and job ids (`job_clean_207`, `job_strip_207`, `job_wo_305_ac`) are the same
after every reset.
