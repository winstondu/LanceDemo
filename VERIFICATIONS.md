# Lance prototype: verifications

These are the flows that must work before the demo is considered ready. Behavior is defined in [PROPOSED.md](PROPOSED.md), and the technical approach in [TECH_PLAN.md](TECH_PLAN.md).

The app is built and deployed: https://lance.winstondu.com, with its admin console at https://lance-admin.winstondu.com.

## Status on 2026-12-28

**The main story and the full acceptance suite pass on the deployed site, and every automated check passes on a local stack. Nothing has been tried on a real phone.** Codes that need no approval (C7 and C8) passed their own checks locally and on the deployed site. The latest change, the notification bell with Ok and Revoke and **Review codes** (C9 and C11 to C14), has passed locally only and is recorded as not run on the deployed site until it is deployed and checked there; the full acceptance suite has not been repeated since either change. In the per-check tables below, a Live result of "earlier" predates this last run; the acceptance suite has since passed on the current version.

| Where | What ran | Result |
|---|---|---|
| Local, the committed code | `npm run typecheck`, `npm test` | Pass: 259 tests |
| Local, the committed code | `npm run e2e`: all seven browser suites (Chromium) | Pass. The largest, `tabs`, has 213 checks |
| Live, the current version (`9c9316de`, deployed 08:51 UTC) | `smoke`, `story`, `admin`, and every group of `tabs` (the acceptance suite: 214 checks, all phones as tabs of one browser) | Pass |
| Live, the current version | the separate `access`, `work` and `map` suites | **Not run** (their P0 checks are covered by `tabs`) |
| Real iPhone, Android phone or camera | | **Not run** |

How the deployed site got here, oldest first:

1. **First version (06:14 UTC).** `tabs` passed 208 of 209 checks; the failure was a double tap on Start clean showing an error, since fixed. `story`, `work` and `map` passed. `access` and `admin` stopped part way when the server answered a reset with an error page.
2. **Sign-ins failing at random.** Hashing passwords in the Worker went over Cloudflare's CPU limit. Hashing moved into a Durable Object.
3. **Nothing could be saved (07:57 to 08:16 UTC, when last checked).** The account had used up D1's free daily allowance of written rows, so binding a phone and resetting failed with HTTP 503. This was the result of the last full live verification, which therefore **failed**. The database then moved from D1 to a Durable Object, and the current version was deployed.
4. **Tables failing at random (08:51 UTC).** About 1 request in 25 that ran several database queries at once failed with "Network connection lost". Queries within a request now run one at a time (`apps/api/src/lib/db.ts`); 280 repeat requests then showed no failures, and the acceptance suite passed.

The new database has a daily allowance too: 100,000 written rows, shared with any other Durable Objects in the account. Running the suites against the live site in a loop could use it up and stop the demo until midnight UTC. See [docs/DEV.md](docs/DEV.md).

### Reading the results

Each check below has two results.

- **Local:** the committed code on a local stack. "pass" means an automated test covers it and passed.
- **Live:** the deployed site. "pass" is the current version. **"earlier"** means it passed on the first version but has not been repeated since hashing and the database changed. "not run" means never tried there.

### Checks changed by the no-browser-storage decision

The app keeps nothing in the browser, so each tab is its own phone and a reload gives a new, unbound one. This replaces `?phone=N` and changes A6, G3, I2 and I3, marked **amended** below.

### Running them again

```sh
npm run typecheck && npm test
npm run e2e                          # fresh local stack, all suites, then stops it
npm run e2e -- --only=story,smoke    # some suites

# The deployed site. This resets the demo for everyone using it. Run it once, not in a loop.
export LANCE_URL=https://lance.winstondu.com LANCE_ADMIN_URL=https://lance-admin.winstondu.com
npm run e2e -- --only=smoke,story
LANCE_ALLOW_RESET=1 npm run e2e -- --only=admin

# What is still "earlier" on the deployed site
npm run e2e -- --only=access,work
ONLY=access,map,assign,work,double,live,storage,reset node e2e/tabs/tabs.cjs
```

### Pictures

- [verification/prod](verification/prod): the deployed site. `story-*.png`, `smoke-*.png` and `11-admin-console.png` show the current version. Picture 17 is a simulated failure, and 18 to 23 show the refused changes from step 3. The rest are from earlier versions.
- [verification/local](verification/local): a local stack, before the first deployment.

## Setup

- **Start clean:** use **Reset demo** before each group. Reset affects everyone using the URL.
- **Admin sign-in:** `winston@lance.live` / `lance`. Staff PINs are listed in the demo menu.
- **Separate phones:** open another tab. Every tab is its own phone, and reloading one makes it a new phone.
- **Fixed clock:** shift and workload rules treat the time as 9:41 AM. Cleaning timers and code expiry use real time.

**Priority:** **P0** must pass for the demo to be usable. **P1** must pass before sharing it. **P2** is polish.

**Method:** **E2E** is an automated browser test, **API** is an automated server test, and **Manual** needs a person or a real device.

## The main story

Run this first. It touches every major part of the system. **All nine steps pass, locally and live on the current version.**

| # | Step | Expected |
|---|---|---|
| 1 | On phone 1, choose **Bind a new property** and log in as admin | The phone is bound to Demo Hotel |
| 2 | On phone 2, choose **Bind a new property**, then **Sign up and bind this phone** | A QR code and a typed code appear |
| 3 | On phone 1, enter that code | The review names the hotel, the phone and the person |
| 4 | Approve both | Phone 2 moves to PIN creation without a refresh |
| 5 | Create a PIN on phone 2 | The new housekeeper lands on My work, with no rooms |
| 6 | On phone 3, already bound, sign on as Jordan and open the map | The floor plan shows every room's status and assignee |
| 7 | Choose Assign, select Priya, and tap an unassigned dirty room | The room shows Priya, and the workload panel goes up |
| 8 | On phone 4, already bound, sign on as Priya | The assigned room is in My work |
| 9 | Start, then complete, that clean | Jordan's map shows in cleaning, then clean, without a refresh |

Step 7 uses Priya, but the new housekeeper can be assigned rooms too: new staff get today's shift on approval.

## 1. Binding and admin login

| ID | Check | Expected | Priority | Method | Local | Live |
|---|---|---|---|---|---|---|
| A1 | Open the app for the first time | No properties are listed; **Bind a new property** is offered | P0 | E2E | pass | pass |
| A2 | Log in as the seeded admin on an unbound phone | The admin chooses a hotel, and the phone is bound to it | P0 | E2E | pass | pass |
| A3 | Log in with a wrong password | A clear error; the phone stays unbound | P0 | E2E | pass | earlier |
| A4 | Request phone binding only, then approve it | The property appears on the requester's phone; no account is created | P0 | E2E | pass | earlier |
| A5 | Bind a phone to both seeded hotels | Both are listed, and each shows only its own staff | P1 | E2E | pass | earlier |
| A6 | Reload a bound phone (**amended**) | The tab is a new, unbound phone; nothing was stored | P0 | E2E | pass | pass |

## 2. Sign-up and approval

| ID | Check | Expected | Priority | Method | Local | Live |
|---|---|---|---|---|---|---|
| B1 | Sign up on a bound phone | The review shows a new user only | P0 | E2E | pass | earlier |
| B2 | Sign up on an unbound phone | The review shows both a phone and a user | P0 | E2E | pass | pass |
| B3 | On a combined request, approve only the phone | The phone is bound; the person sees "Not approved" | P1 | E2E | pass | earlier |
| B4 | Try to approve only the person on a combined request | Not possible in the app, and refused by the server | P1 | API | pass | earlier (app only) |
| B5 | Reject a request | The requester sees "Not approved" and can start again | P0 | E2E | pass | earlier |
| B6 | Open a request as admin | The requester sees that it is being reviewed | P1 | E2E | pass | earlier |
| B7 | Scan the QR code with a real phone | The same review opens as with the typed code | P1 | Manual | pass with a simulated camera; real phone not run | earlier, simulated camera |
| B8 | Deny camera access | The admin can still enter the code by typing | P0 | Manual | pass without a camera; a denied prompt not run | earlier, without a camera |
| B9 | Enter an invalid or expired code | A clear explanation, and the admin can retry | P0 | E2E | pass | earlier |
| B10 | Leave a code unscanned for 10 minutes | A new code replaces it, and the old one stops working | P1 | API | pass | not run |
| B11 | Close or reload the requester's tab | The request is cancelled at once, and approval is refused | P0 | E2E | pass | earlier |
| B12 | Drop the connection briefly | The request survives and reconnects | P1 | E2E | pass | earlier |
| B13 | Drop the connection for over 2 minutes | The request is cancelled | P1 | API | pass | not run |
| B14 | Switch hotels as admin, then open a request | The review names the newly selected hotel | P1 | E2E | pass | earlier |
| B15 | Try to approve as a supervisor | Refused by the server; no approval screen is offered | P0 | API | pass | earlier |

## 3. PINs and one-time codes

| ID | Check | Expected | Priority | Method | Local | Live |
|---|---|---|---|---|---|---|
| C1 | Sign on with the correct PIN | The person lands on the right screen for their role | P0 | E2E | pass | pass |
| C2 | Enter different PINs when creating one | The app asks again; no PIN is saved | P1 | E2E | pass | earlier |
| C3 | Enter a wrong PIN five times | The account locks, and the correct PIN no longer works | P0 | API | pass | earlier |
| C4 | Use an admin-issued reset code | The person creates a new PIN, and the account unlocks | P0 | E2E | pass | earlier |
| C5 | Admin creates a person; they enter their pre-approval code | They create a PIN and sign on without further approval | P0 | E2E | pass | earlier |
| C6 | Reuse a code, or use one after 7 days | Refused | P1 | API | pass | earlier (reuse only) |
| C7 | On an unbound phone, enter a valid code but stop before creating a PIN | Checking the code alone does not bind the phone; creating the PIN does | P1 | API | pass | pass |
| C8 | On an unbound phone, choose **Bind a new property**, then **I have a code**, enter an admin-issued code and create a PIN | The person is signed on and the phone is bound to their hotel, with no admin action. A wrong, used or expired code is explained on the code screen, and the phone stays unbound | P0 | E2E | pass | pass |
| C9 | After C8, look at the admin panel; tap the bell; answer one notification with **Ok** and another with **Revoke** | The bell at the top right counts unanswered notifications without a refresh, and opens the list as its own screen, newest first. Ok marks a notification "Ok'd", takes it off the count for every admin login, and leaves the phone working and revocable. Revoke sends that phone back to the first screen without the hotel; the account and PIN are kept. A code used on an already-bound phone produces no notification | P0 | E2E | pass | not run |
| C10 | Close the app after approval but before creating a PIN | An admin-issued code lets the person finish | P1 | E2E | pass | earlier |
| C11 | In the admin panel, open **Review codes** | It is the fourth action. Every code issued at the hotel is listed newest first with the person, purpose, issuer and state (unused with expiry, used and whether it set up a phone, expired, revoked). The code itself is never shown | P0 | E2E | pass | not run |
| C12 | Revoke an unused code, then enter it on an unbound phone | The confirmation says the code stops working and the account is kept. The code screen then says "That code was revoked. Ask an admin for a new one.", and the phone stays unbound | P0 | E2E | pass | not run |
| C13 | Revoke a used code that set up a phone | The confirmation says the PIN is removed, the person signed off, and the phone removed from the hotel. The person is signed off, that phone returns to the first screen without the hotel, its notification reads Revoked, and on another phone the person is asked for a new code. The account is kept | P0 | E2E | pass | not run |
| C14 | Revoke an older used code after a later code created a newer PIN | The newer PIN and its session are kept; only the phone the older code set up is removed | P1 | API | pass | not run |

## 4. Floor plans

| ID | Check | Expected | Priority | Method | Local | Live |
|---|---|---|---|---|---|---|
| D1 | Open each of the 5 floors | The correct plan appears, with all of its rooms | P0 | E2E | pass | earlier |
| D2 | Tap inside every room at several zoom levels | That room, and only that room, is outlined | P0 | E2E | pass | earlier |
| D3 | Tap an angled or irregular room near its edge | The outline follows its real shape | P0 | E2E | pass | earlier |
| D4 | Tap a corridor, stairs or empty space | No room is selected | P1 | E2E | pass | earlier |
| D5 | Drag or zoom, by touch, wheel and buttons | The map moves; no room is tapped by accident | P0 | Manual | pass with simulated touch; by hand not run | earlier, simulated touch |
| D6 | Compare each room's status with the data | Occupancy, cleanliness, in cleaning and out of order all match | P0 | E2E | pass | earlier |
| D7 | View the map without relying on color | Every status is still distinguishable | P2 | Manual | not run | not run |
| D8 | Use the map on a real phone | Rooms are readable, and tapping feels accurate | P1 | Manual | not run | not run |

## 5. Select tool

| ID | Check | Expected | Priority | Method | Local | Live |
|---|---|---|---|---|---|---|
| E1 | Tap a room with an assignment and notes | The panel shows its details, notes and worker | P0 | E2E | pass | earlier |
| E2 | Tap an unassigned room | The panel says that nobody is assigned | P0 | E2E | pass | earlier |
| E3 | Tap many rooms with Select | No assignment ever changes | P0 | E2E | pass | earlier |
| E4 | Tap a room being cleaned | The panel shows a running timer | P1 | E2E | pass | earlier |

## 6. Assign tool

| ID | Check | Expected | Priority | Method | Local | Live |
|---|---|---|---|---|---|---|
| F1 | Choose Assign | The worker popup opens; rooms can't be assigned until someone is chosen | P0 | E2E | pass | earlier |
| F2 | Search for a worker | The list filters, with current workloads shown | P1 | E2E | partial: search is used, but the list isn't checked | earlier, partial |
| F3 | Tap an unassigned room | Assigned at once; every workload bar updates correctly | P0 | E2E | pass | pass; all bars earlier |
| F4 | Tap one of the selected worker's rooms | Unassigned, and the workload goes down | P0 | E2E | pass | earlier |
| F5 | Tap another worker's room | Moved, with a message naming the previous owner | P0 | E2E | pass | earlier |
| F6 | Tap **Undo** after each of F3 to F5 | The previous state returns | P0 | E2E | pass | earlier |
| F7 | Undo after the clean has started, or after the previous worker has filled up | Refused with a reason | P1 | API | pass | not run |
| F8 | Go over each limit in turn: time, rooms, checkouts, floors | "Can't assign" names that limit; nothing changes | P0 | API | pass | earlier |
| F9 | Reach a limit exactly | Allowed; the next assignment is refused | P0 | API | pass | earlier |
| F10 | Tap a room with no matching work, one in progress, one done, or one out of order | "Can't assign" gives the right reason for each | P0 | API | pass | earlier |
| F11 | Assign to an off-shift worker | Refused, naming the shift | P0 | API | pass | earlier |
| F12 | Select a maintenance worker and tap a room with a work order | The work order is assigned; the clean is unaffected | P1 | E2E | pass | earlier |
| F13 | Switch floors while assigning | The selected worker and panel stay | P1 | E2E | pass | earlier |

## 7. Housekeeper and maintenance work

These flows should match the original demo.

| ID | Check | Expected | Priority | Method | Local | Live |
|---|---|---|---|---|---|---|
| G1 | Open My work as Maya | Only Maya's rooms appear, dirty ones first, with correct counts | P0 | E2E | pass | earlier |
| G2 | Start a clean | The timer runs; the room stays dirty and shows as in cleaning | P0 | E2E | pass | earlier |
| G3 | Reload during a clean, then sign on again (**amended**) | The timer continues from the correct time | P1 | E2E | pass | earlier |
| G4 | Complete a clean | The room becomes clean, moves to Done today, and the count updates | P0 | E2E | pass | earlier |
| G5 | Add a note | It appears in the supervisor's Select panel | P1 | E2E | pass | earlier |
| G6 | Complete a work order | It leaves My work; the room's cleanliness doesn't change | P0 | E2E | pass | earlier |
| G7 | Change another person's job through the API | Refused | P0 | API | pass | earlier |

## 8. Live updates and conflicts

| ID | Check | Expected | Priority | Method | Local | Live |
|---|---|---|---|---|---|---|
| H1 | Assign a room while its worker has My work open | It appears without a refresh | P0 | E2E | pass | earlier |
| H2 | Two supervisors fill a worker's last slot at once | Exactly one succeeds | P0 | API | pass | earlier |
| H3 | Two supervisors tap the same room for the same worker | It ends up assigned, not toggled off | P0 | API | pass | earlier |
| H4 | A clean starts just before a supervisor reassigns it | The reassignment is refused | P0 | API | pass | earlier |
| H5 | Send the same request twice | It takes effect once | P1 | API | pass | not run |
| H6 | Disconnect, make changes elsewhere, then reconnect | The phone catches up fully | P0 | E2E | pass | earlier |

## 9. Deployment

| ID | Check | Expected | Priority | Method | Local | Live |
|---|---|---|---|---|---|---|
| I1 | Open the public URL on an iPhone, an Android phone and a desktop | It fills the phone screens and sits in a phone frame on desktop | P0 | Manual | not run | not run on real devices; layout passes in Chromium at phone and desktop size |
| I2 | Reload while on an inner screen (**amended**) | The first screen of a new phone loads, not an error | P0 | E2E | pass | pass |
| I3 | Use two tabs of one browser (**amended**) | They stay signed in as different people | P0 | E2E | pass | pass |
| I4 | Tap **Reset demo** with other phones open | Seed data returns, and every phone goes to the first screen | P0 | E2E | pass | earlier |
| I5 | Read one hotel's data while signed in to the other | Refused | P0 | API | pass | earlier |
| I6 | Repeat admin login and PIN sign-on on the deployed site | No CPU limit errors | P0 | Manual | pass, but has no CPU limit locally | pass |
| I7 | Use the demo in the evening | Shifts still behave as 9:41 AM | P0 | API | pass | not run |

## Admin console

| Check | Local | Live |
|---|---|---|
| A wrong password is refused; `winstonlance` opens the console | pass | pass |
| It shows the app admin's username and password, and every seeded PIN | pass | pass |
| Status shows whether the backend works and can save changes | pass | pass |
| Every data table opens, and the floors are drawn | pass | pass |
| Every reset, clear and single-row action does what it says | pass | pass |
| Notifications of phones set up with a code are listed in Bindings, with when they were Ok'd | not run | not run |
| Staff codes show whether a code was revoked and whether it set up a phone | not run | not run |
| Open phones react to each reset | pass | earlier |

## Ready to share

- [x] The main story passes on the deployed URL.
- [ ] Every P0 and P1 check passes. **Still to do:** repeat the "earlier" checks on the current version, and run the checks that need a real phone (B7, B8, D5, D8, I1). F2 needs a fuller test.
- [ ] The main story has been completed once using a real phone's camera.

## Resolved question

**How do new staff get a shift?** Each new person gets today's 5 AM to 1 PM shift when they are approved, or when an admin creates their account.
