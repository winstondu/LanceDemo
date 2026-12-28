# Lance prototype: verifications

These are the flows that must work before the demo is considered ready. Behavior is defined in [PROPOSED.md](PROPOSED.md), and the technical approach in [TECH_PLAN.md](TECH_PLAN.md).

Nothing has been built yet, so every check is currently **not run**.

## Setup

- **Start clean:** use **Reset demo** before each group. Reset affects everyone using the URL.
- **Admin sign-in:** `winston@lance.live` / `lance`. Staff PINs are listed in the demo menu.
- **Separate phones:** use different browsers, or tabs opened with `?phone=1`, `?phone=2` and so on.
- **Fixed clock:** shift and workload rules treat the time as 9:41 AM. Cleaning timers and code expiry use real time.

**Priority:** **P0** must pass for the demo to be usable. **P1** must pass before sharing it. **P2** is polish.

**Method:** **E2E** is an automated browser test, **API** is an automated server test, and **Manual** needs a person or a real device.

## The main story

Run this first. It touches every major part of the system.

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

A new housekeeper has no shift yet, so step 7 uses Priya. How new staff get shifts is an open question below.

## 1. Binding and admin login

| ID | Check | Expected | Priority | Method |
|---|---|---|---|---|
| A1 | Open the app for the first time | No properties are listed; **Bind a new property** is offered | P0 | E2E |
| A2 | Log in as the seeded admin on an unbound phone | The admin chooses a hotel, and the phone is bound to it | P0 | E2E |
| A3 | Log in with a wrong password | A clear error; the phone stays unbound | P0 | E2E |
| A4 | Request phone binding only, then approve it | The property appears on the requester's phone; no account is created | P0 | E2E |
| A5 | Bind a phone to both seeded hotels | Both are listed, and each shows only its own staff | P1 | E2E |
| A6 | Reload a bound phone | The property is still listed | P0 | E2E |

## 2. Sign-up and approval

| ID | Check | Expected | Priority | Method |
|---|---|---|---|---|
| B1 | Sign up on a bound phone | The review shows a new user only | P0 | E2E |
| B2 | Sign up on an unbound phone | The review shows both a phone and a user | P0 | E2E |
| B3 | On a combined request, approve only the phone | The phone is bound; the person sees "Not approved" | P1 | E2E |
| B4 | Try to approve only the person on a combined request | Not possible in the app, and refused by the server | P1 | API |
| B5 | Reject a request | The requester sees "Not approved" and can start again | P0 | E2E |
| B6 | Open a request as admin | The requester sees that it is being reviewed | P1 | E2E |
| B7 | Scan the QR code with a real phone | The same review opens as with the typed code | P1 | Manual |
| B8 | Deny camera access | The admin can still enter the code by typing | P0 | Manual |
| B9 | Enter an invalid or expired code | A clear explanation, and the admin can retry | P0 | E2E |
| B10 | Leave a code unscanned for 10 minutes | A new code replaces it, and the old one stops working | P1 | API |
| B11 | Close or reload the requester's tab | The request is cancelled at once, and approval is refused | P0 | E2E |
| B12 | Drop the connection briefly | The request survives and reconnects | P1 | E2E |
| B13 | Drop the connection for over 2 minutes | The request is cancelled | P1 | API |
| B14 | Switch hotels as admin, then open a request | The review names the newly selected hotel | P1 | E2E |
| B15 | Try to approve as a supervisor | Refused by the server; no approval screen is offered | P0 | API |

## 3. PINs and one-time codes

| ID | Check | Expected | Priority | Method |
|---|---|---|---|---|
| C1 | Sign on with the correct PIN | The person lands on the right screen for their role | P0 | E2E |
| C2 | Enter different PINs when creating one | The app asks again; no PIN is saved | P1 | E2E |
| C3 | Enter a wrong PIN five times | The account locks, and the correct PIN no longer works | P0 | API |
| C4 | Use an admin-issued reset code | The person creates a new PIN, and the account unlocks | P0 | E2E |
| C5 | Admin creates a person; they enter their pre-approval code | They create a PIN and sign on without further approval | P0 | E2E |
| C6 | Reuse a code, or use one after 7 days | Refused | P1 | API |
| C7 | Use a pre-approval code on an unbound phone | It does not bind the phone | P1 | API |
| C8 | Close the app after approval but before creating a PIN | An admin-issued code lets the person finish | P1 | E2E |

## 4. Floor plans

| ID | Check | Expected | Priority | Method |
|---|---|---|---|---|
| D1 | Open each of the 5 floors | The correct plan appears, with all of its rooms | P0 | E2E |
| D2 | Tap inside every room at several zoom levels | That room, and only that room, is outlined | P0 | E2E |
| D3 | Tap an angled or irregular room near its edge | The outline follows its real shape | P0 | E2E |
| D4 | Tap a corridor, stairs or empty space | No room is selected | P1 | E2E |
| D5 | Drag or zoom, by touch, wheel and buttons | The map moves; no room is tapped by accident | P0 | Manual |
| D6 | Compare each room's status with the data | Occupancy, cleanliness, in cleaning and out of order all match | P0 | E2E |
| D7 | View the map without relying on color | Every status is still distinguishable | P2 | Manual |
| D8 | Use the map on a real phone | Rooms are readable, and tapping feels accurate | P1 | Manual |

## 5. Select tool

| ID | Check | Expected | Priority | Method |
|---|---|---|---|---|
| E1 | Tap a room with an assignment and notes | The panel shows its details, notes and worker | P0 | E2E |
| E2 | Tap an unassigned room | The panel says that nobody is assigned | P0 | E2E |
| E3 | Tap many rooms with Select | No assignment ever changes | P0 | E2E |
| E4 | Tap a room being cleaned | The panel shows a running timer | P1 | E2E |

## 6. Assign tool

| ID | Check | Expected | Priority | Method |
|---|---|---|---|---|
| F1 | Choose Assign | The worker popup opens; rooms can't be assigned until someone is chosen | P0 | E2E |
| F2 | Search for a worker | The list filters, with current workloads shown | P1 | E2E |
| F3 | Tap an unassigned room | Assigned at once; every workload bar updates correctly | P0 | E2E |
| F4 | Tap one of the selected worker's rooms | Unassigned, and the workload goes down | P0 | E2E |
| F5 | Tap another worker's room | Moved, with a message naming the previous owner | P0 | E2E |
| F6 | Tap **Undo** after each of F3 to F5 | The previous state returns | P0 | E2E |
| F7 | Undo after the clean has started, or after the previous worker has filled up | Refused with a reason | P1 | API |
| F8 | Go over each limit in turn: time, rooms, checkouts, floors | "Can't assign" names that limit; nothing changes | P0 | API |
| F9 | Reach a limit exactly | Allowed; the next assignment is refused | P0 | API |
| F10 | Tap a room with no matching work, one in progress, one done, or one out of order | "Can't assign" gives the right reason for each | P0 | API |
| F11 | Assign to an off-shift worker | Refused, naming the shift | P0 | API |
| F12 | Select a maintenance worker and tap a room with a work order | The work order is assigned; the clean is unaffected | P1 | E2E |
| F13 | Switch floors while assigning | The selected worker and panel stay | P1 | E2E |

## 7. Housekeeper and maintenance work

These flows should match the original demo.

| ID | Check | Expected | Priority | Method |
|---|---|---|---|---|
| G1 | Open My work as Maya | Only Maya's rooms appear, dirty ones first, with correct counts | P0 | E2E |
| G2 | Start a clean | The timer runs; the room stays dirty and shows as in cleaning | P0 | E2E |
| G3 | Reload during a clean | The timer continues from the correct time | P1 | E2E |
| G4 | Complete a clean | The room becomes clean, moves to Done today, and the count updates | P0 | E2E |
| G5 | Add a note | It appears in the supervisor's Select panel | P1 | E2E |
| G6 | Complete a work order | It leaves My work; the room's cleanliness doesn't change | P0 | E2E |
| G7 | Change another person's job through the API | Refused | P0 | API |

## 8. Live updates and conflicts

| ID | Check | Expected | Priority | Method |
|---|---|---|---|---|
| H1 | Assign a room while its worker has My work open | It appears without a refresh | P0 | E2E |
| H2 | Two supervisors fill a worker's last slot at once | Exactly one succeeds | P0 | API |
| H3 | Two supervisors tap the same room for the same worker | It ends up assigned, not toggled off | P0 | API |
| H4 | A clean starts just before a supervisor reassigns it | The reassignment is refused | P0 | API |
| H5 | Send the same request twice | It takes effect once | P1 | API |
| H6 | Disconnect, make changes elsewhere, then reconnect | The phone catches up fully | P0 | E2E |

## 9. Deployment

| ID | Check | Expected | Priority | Method |
|---|---|---|---|---|
| I1 | Open the public URL on an iPhone, an Android phone and a desktop | It fills the phone screens and sits in a phone frame on desktop | P0 | Manual |
| I2 | Reload while on an inner screen | The same screen loads, not an error | P0 | E2E |
| I3 | Use two tabs with different `?phone=` values | They stay signed in as different people | P0 | E2E |
| I4 | Tap **Reset demo** with other phones open | Seed data returns, and every phone goes to the first screen | P0 | E2E |
| I5 | Read one hotel's data while signed in to the other | Refused | P0 | API |
| I6 | Repeat admin login and PIN sign-on on the deployed site | No CPU limit errors | P0 | Manual |
| I7 | Use the demo in the evening | Shifts still behave as 9:41 AM | P0 | API |

## Ready to share

- The main story passes on the deployed URL.
- Every P0 and P1 check passes.
- The main story has been completed once using a real phone's camera.

## Open question

**How do new staff get a shift?** Assigning work needs a shift, but no flow in the proposal creates one. Until this is decided, someone who signs up can sign on but can't be assigned rooms. A simple option for the prototype is to give each new person today's 5 AM to 1 PM shift on approval.
