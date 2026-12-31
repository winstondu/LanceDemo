# Lance mobile: proposed changes

This builds on the current behavior described in [ORIGINAL.md](ORIGINAL.md). It changes two areas:

1. **Access:** how phones are bound to a hotel, and how staff and admins get in.
2. **Supervisor map:** one floor-plan view for checking rooms and assigning work.

Everything else stays the same, including My work, the cleaning flow, completing work orders, and messaging.

Points marked **Assumption** fill gaps we did not discuss and are easy to change.

## Why change it

| Change | Motivation |
|---|---|
| Bind a phone with a code | An admin shouldn't have to type their password on a phone other people use, or be standing next to it. |
| Separate phone binding from staff accounts | Phones are shared and staff come and go. Changing one shouldn't disturb the other. |
| Let staff request their own account | New hires can enter their own details. The admin only has to check and approve them. |
| Let admins create accounts ahead of time | A new hire can be ready to work on arrival, without waiting for an admin. Their code is all they need, on any phone. |
| Use one approval screen for every request | Admins learn one action: scan, review, decide. |
| Put rooms on the real floor plan | Supervisors think in terms of where rooms are. A plan shows distance and clusters that a list hides. |
| Assign by tapping rooms | Choosing the worker once and then tapping rooms is faster than repeating a form, and the effect on workload is visible with each tap. |
| Enforce workload limits | Overloading someone should be prevented when work is assigned, not discovered at the end of the shift. |

## Part 1: Access

### Concepts

| Concept | Meaning |
|---|---|
| **Bound property** | A hotel this app installation can be used with. One phone can have several. |
| **Request code** | A temporary code shown **by the person asking** and read by an admin. Shown as a QR code and as letters and numbers. |
| **Pre-approval code** | A one-time code issued **by an admin** and entered by a staff member. It needs no further approval: on an unbound phone it also binds the phone, and the admin is notified. |
| **PIN** | The staff member's 4-digit sign-on, created by them. |

Only admins can approve requests and issue codes. Supervisors cannot, unless they are also admins.

### Entry points

The first screen lists the properties bound to this phone, plus **Bind a new property**.

```text
Open app
├── Choose a bound property
│   ├── Staff
│   │   ├── Select your name -> enter PIN
│   │   ├── Sign up -> request code -> approval -> create PIN
│   │   └── I have a code -> create PIN
│   └── Admin -> username and password
└── Bind a new property
    ├── Staff
    │   ├── Bind this phone -> request code -> approval
    │   ├── I have a code -> create PIN (binds the phone; the admin is notified)
    │   └── Sign up and bind this phone -> request code -> approval -> create PIN
    └── Admin -> username and password (also binds the phone)
```

An admin can log in on an unbound phone, which binds it. This is how a hotel's first phone gets set up, since nobody is logged in yet to approve it. **Assumption:** an admin with several hotels chooses which one to bind.

### Flow A: Request approval

There are three kinds of request:

| Request | When it is used | What approval does |
|---|---|---|
| New phone | An existing staff member has an unbound phone | Binds the phone |
| New user | A new staff member is on a bound phone | Creates the account |
| New phone and new user | A new staff member is on an unbound phone | Binds the phone and creates the account |

The combined request is offered only as part of signing up. Someone holding a code from an admin makes no request at all: see Flow C.

**On the requester's phone**

1. If signing up, the person enters their details. **Assumption:** name and role.
2. The app shows the QR code, the typed code, and this message:

   > **Show this code to your admin**
   > Keep the app open and your phone on until you're approved. If you close the app, you'll need a new code.

3. When an admin opens the request, the screen changes to "Your admin is reviewing this."
4. The result appears automatically:
   - **Phone approved:** the property is added to the phone.
   - **Person approved:** the person creates a PIN, enters it again to confirm, and is signed on.
   - **Not approved:** the person can start again.

**Code rules**

- An unscanned code lasts 10 minutes, then refreshes on the same screen.
- Once an admin opens the request, it stays pending until they decide or the requester's app is closed.
- Force-closing the app or powering off cancels the request and voids the code. Locking the screen or briefly switching apps does not.

**Edge case:** if the app is closed after approval but before a PIN is created, the account exists without a PIN. The admin issues a one-time code to finish setup, as in Flow C.

### Flow B: Review a request (admin)

1. The admin opens **Approve a request** in the admin panel. The camera scanner opens.
2. The admin scans the QR code, or taps the small **Enter request code instead** button.
3. A valid code opens the review screen. An invalid or expired code shows an explanation and lets the admin try again.
4. The review screen shows:
   - **Hotel:** the hotel currently selected in the admin's app, displayed prominently. The requesting phone can't name a hotel before it is bound, so the admin must check this.
   - **Phone:** "Bind this phone", if requested.
   - **Person:** the name and role to be created, if requested.
5. The admin approves or rejects.

For a combined request, the admin can approve both parts, reject both, or approve only the phone. They cannot approve only the person.

### Flow C: Admin creates the account first

1. The admin enters the new person's details.
2. Lance creates the account and shows a pre-approval code to pass on.
3. The person taps **I have a code**, enters it, and creates a PIN. They are then signed on.

The code works once and expires after 7 days. No further approval is needed, because issuing the code was the admin's approval.

**Where the person finds I have a code**

- **On a phone already bound to the hotel:** on the hotel's sign-on screen.
- **On an unbound phone:** under **Bind a new property**. The code identifies the hotel, so nothing else is asked. Creating the PIN also binds the phone to that hotel.

A wrong, used, expired or revoked code is explained on the code screen. Entering a code does not bind anything by itself; the phone is bound only when the PIN is created, which is also when the code is used up.

**Notification and Revoke**

When a code binds a new phone, the hotel's admins get a notification, such as "Nora Quist set up a new phone with their code", with the time. Nothing needs to be approved; the binding is assumed to be fine.

Notifications sit behind a **bell** at the top right of the admin panel. The bell shows a count of the notifications nobody has answered yet. The count changes within a few seconds if the panel is open, and otherwise is there at the admin's next login. Tapping the bell opens the list, which slides in from the right, newest first.

Each notification has two actions:

- **Ok:** the admin has seen it and is fine with it. The notification stays in the list, marked "Ok'd" and shown more quietly, and no longer counts on the bell. The answer is kept for every admin of the hotel, not just on this phone.
- **Revoke:** asks for confirmation, then removes the hotel from that phone. Anyone signed on there for the hotel is signed off, and the phone returns to the first screen without the hotel. The person's account and PIN are kept, so they can still sign on from another bound phone. The notification then reads "Revoked" and has no actions.

Ok is not final: an Ok'd notification can still be revoked later.

A code used on a phone that is already bound produces no notification, since no phone was added.

**Reviewing codes**

Below the three main actions, the admin panel has **Review codes**. It lists every code issued at the selected hotel, newest first: whose it is, whether it was for a first sign-on or a PIN reset, when it was issued and by whom, and what became of it:

| State | Meaning |
|---|---|
| Unused | Still valid; shows when it expires |
| Used | Shows when, and whether it set up a new phone |
| Expired | Ran out, or was replaced by a newer code, without being used |
| Revoked | An admin revoked it |

The code itself is never shown again after it is issued.

An admin can revoke any unused or used code. The confirmation says exactly what will happen:

- **Unused code:** it stops working. Someone who enters it is told "That code was revoked. Ask an admin for a new one."
- **Used code:** what the code granted is undone. The PIN it created is removed, so the person is signed off everywhere and needs a new code. If the code set up a phone, that phone is removed from the hotel too, as with Revoke on its notification, which then reads "Revoked".

Two things are never undone. The staff account is always kept. And if the person has since created a newer PIN with a later code, that PIN stays: revoking the older code then only removes the phone the older code set up, if it is still bound.

Expired codes are already dead, so there is nothing to revoke.

**Trade-off:** a leaked code now lets an unknown phone into the hotel as that person. The exposure ends when the code expires, when its owner uses it first, when an admin revokes the code from **Review codes**, or when an admin revokes the phone after seeing the notification. This is accepted because the code is short-lived, works once, and every use on a new phone is reported.

### Flow D: Forgotten or locked PIN

Five wrong PINs lock the account. An admin issues a one-time code, which the staff member enters through **I have a code** to create a new PIN.

A reset code behaves like a pre-approval code in every other way: it works on an unbound phone too, where creating the new PIN binds the phone and notifies the admins.

## Part 2: Supervisor map

The map replaces three screens: Housekeeping crew, Move rooms and Property. **Assumption:** it takes the place of their entries under More.

### Layout

```text
+--------------------------------------+
| Hotel totals          Unassigned · 2 |
| Floor 1 | Floor 2 | Floor 3          |
+--------------------------------------+
|                                      |
|       Architectural floor plan       |
|       (rooms are tappable)           |
|                                      |
+--------------------------------------+
| [ Select ]  [ Assign ]               |
+--------------------------------------+
| Status panel: room or worker         |
+--------------------------------------+
```

- **Floor plan:** each floor uses its actual architectural plan. The map shows one floor at a time, with pan and zoom.
- **Hotel totals:** the current property and crew counts. Progress always states unassigned rooms separately, for example "9 of 18 assigned rooms done · 2 unassigned".
- **Unassigned filter:** highlights rooms with work but no owner.

Lance prepares the plans during hotel onboarding and marks each room as a tappable area. Supervisors can't edit them in the app.

### What each room shows

- **Room number**
- **Status:** occupied or vacant, and dirty, clean or ready. Out-of-order rooms are marked.
- **In cleaning:** an overlay on the room's status, because a room stays dirty until its clean is completed.
- **Assigned worker:** their avatar, or a clear "unassigned" mark if work is waiting.

**Assumption:** status is shown with a code or icon as well as color, so it doesn't depend on color vision.

### Select tool (default)

Tapping a room highlights it and fills the status panel with:

- Room number, type and status
- The clean, its state, and the timer if it is running
- Any open work order
- Existing notes
- Who is assigned, if anyone

Select only shows information. It never changes an assignment.

### Assign tool

1. The supervisor taps **Assign**. A **Find a worker** popup opens with search and each person's current workload.
2. They choose a worker. Assign can't be used without one.
3. The status panel becomes that worker's panel, and their rooms are highlighted on the map.
4. The supervisor taps rooms, moving between floors as needed. Each tap takes effect immediately.
5. They can tap the worker panel to choose someone else, or tap **Select** to finish.

#### What a tap does

| Room tapped | Result |
|---|---|
| Unassigned | Assigned to the selected worker |
| Already assigned to the selected worker | Unassigned |
| Assigned to someone else | Moved to the selected worker |
| Not valid, or over a limit | Nothing changes; "Can't assign" appears |

Each successful change shows a short message with **Undo**, such as "207 moved from Maya to Priya". Undo is unavailable once the work has started.

#### Matching work to the worker

Tapping a room assigns the job that fits the worker's role:

- **Housekeeper:** the room's clean
- **Maintenance:** the room's open work order

#### Worker panel

The panel works like a selected unit in a real-time strategy game: always visible, compact, and updated with every tap.

```text
+--------------------------------------+
| (PP) Priya Patel     Housekeeper     |
|      Cleaning 204 · 12:40            |
| Time       ########--   150/180 min  |
| Rooms      #######---   7/10         |
| Checkouts  ##########   6/6   FULL   |
| Floors     #####-----   1/2          |
| Next: 205  206  207                  |
+--------------------------------------+
```

The numbers above are examples. The panel shows who the person is, what they are doing now, how close they are to each limit, and what is queued.

#### Workload limits

| Limit | Measured as | Applies to |
|---|---|---|
| Time | Planned minutes of unfinished work, against the time left in the shift | Housekeepers and maintenance |
| Rooms | Rooms assigned today | Housekeepers |
| Checkouts | Checkout cleans assigned today | Housekeepers |
| Floors | Different floors assigned today | Housekeepers |

Each hotel sets default limits, which can be overridden for a worker. Exceeding **any one** limit blocks the assignment. Supervisors can't override the block from the map.

The time limit requires work orders to have a planned duration, which the demo doesn't show. This would need to be added.

#### "Can't assign"

A popup at the bottom always gives the reason:

| Cause | Example |
|---|---|
| Over a limit | "Can't assign: Priya is at 6 of 6 checkouts." |
| No matching work | "Can't assign: 101 doesn't need a clean." |
| Work in progress or done | "Can't assign: Maya is already cleaning 104." |
| Room out of order | "Can't assign: 302 is out of order." |
| Worker off shift | "Can't assign: Rosa's shift has ended." |

Validity is checked when the tap is processed, not just when the map was drawn. If a housekeeper has just started the room, the assignment is refused.

## How demo inconsistencies are handled

These are treated as demo mistakes. The proposal follows the evident intent:

| In the demo | Intended behavior |
|---|---|
| "Refresh" is both a clean type and a category | Use Checkout and Stayover as categories; keep Full service and Refresh as clean types |
| Cleaned rooms still appear under Strips | A strip closes no later than its room's clean |
| 20 stayovers with 9 occupied rooms | Only occupied rooms count as stayovers |
| Status and avatar colors change between screens | Each status and each person has one color everywhere |
| "Messages" and "Messaging" | Use one name: Messages |
| Request, work order and task used interchangeably | Use "work order" for maintenance; keep "request" for access approval |
| Banners cover filters and tabs | Banners don't cover controls |

## Out of scope

- Editing floor plans in the app
- Supervisors approving phones or accounts
- Overriding workload limits from the map
- Assigning strips from the map
- How a clean room becomes ready, which the demo doesn't show
