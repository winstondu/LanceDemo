# Lance mobile: current behavior

This describes the app as shown in `takehome_demo.mp4` (82.5 seconds, no audio).

The video is a sequence of 15 still, captioned screens. It shows no transitions, gestures, loading states or errors, so anything about what happens between screens comes from the captions or from comparing screens. The green outlines and green labels belong to the video, not the app.

Statements below are visible on screen or in a caption unless marked **Inferred**.

## What it is

Lance is a mobile app for hotel operations staff. It runs on a phone that is registered to one hotel and can be shared by several staff members. It covers three jobs:

- **Housekeepers** see the rooms assigned to them, and start and complete cleans.
- **Supervisors** track the crew's progress and assign rooms.
- **Maintenance work** is tracked as work orders that can be completed.

These jobs meet at the room. Completing a clean changes the room's status, and that change appears on the supervisor's property board. The note field's placeholder, "Shared with the desktop board", shows that a desktop product exists too.

## Core entities

| Entity | What the video shows | Relationships |
|---|---|---|
| **Property** | "Demo Hotel": 20 rooms on 3 floors | Has rooms, staff and registered phones |
| **Device** | Registered once by a hotel admin | Belongs to one property |
| **Admin** | Email and password; used only for phone setup | Registers devices |
| **Staff member** | Name, initials, avatar color, role, a green dot (meaning not explained), 4-digit PIN; shift hours for housekeepers | Belongs to a property; is assigned work |
| **Room** | Number, floor, room type (`KING`, `QNQN`, `SUITE`), status | Has cleans and work orders |
| **Clean** | Clean type, state, priority, planned minutes, cleaner, checkout info, note, photos, activity | Belongs to a room; assigned to one housekeeper or nobody |
| **Work order** | ID, title, description, priority, area, category, assignee, start time, created date, source, state, activity | Refers to an area (here, a guestroom); has an assignee |
| **Strip** | A room card titled "Strip" with a bed icon | Belongs to a room; listed separately from other work |

The staff in the demo are Jordan Blake (supervisor), Maya Chen, Priya Patel and Rosa Alvarez (housekeepers), and Sam Okafor (maintenance).

**Inferred:** a strip is the job of removing used linen from a vacant room. The Strips count of 8 equals the number of rooms that are vacant but not ready (3 `VC` + 5 `VD`), and the four strip cards whose status is visible fit that rule.

## Core primitives

These are the small building blocks that the features reuse.

### Room status

Status combines occupancy with cleanliness. It appears as words on work cards and as a code on boards.

| Code | Meaning | Rooms at the end of the demo |
|---|---|---|
| `OD` | Occupied dirty | 104, 105, 204, 206, 303, 305 |
| `OC` | Occupied clean | 107, 202, 302 |
| `VD` | Vacant dirty | 106, 205, 207, 304, 306 |
| `VC` | Vacant clean | 102, 103, 203 |
| `VR` | Vacant ready | 101, 201, 301 |
| `OOO` | Not spelled out; presumably out of order | None |

The only change demonstrated is `VD` to `VC`, when a clean is completed. What moves a room from `VC` to `VR` is not shown. **Inferred:** probably an inspection or release step.

### Work state

Work state is separate from room status. While room 103 is being cleaned, the clean is "In progress" and the room is still "Vacant dirty".

```text
Clean:       Not started -- Start clean --> In progress -- Complete clean --> Completed
Work order:                                 In progress -- Complete task ---> Completed
                                                       \-- Stop ------------> not shown
```

### Clean type

The types seen are **Full service** and **Refresh**. The filters and crew totals use a second grouping, **Checkout** versus **Refresh**. A Full service clean can count as a Refresh there: Maya has two of each type, but the filter reads "Refresh 4".

### Assignment

Assignment links a room's clean to one housekeeper. An unassigned room appears in the supervisor's Unassigned list. Assigning it puts it on that housekeeper's board. The selection control and button wording ("Assign 1 room", "Who takes them") suggest several rooms can be assigned together, but only one is shown.

### Progress

Progress is shown as "done of assigned", with one bar segment per room.

**Inferred:** any room that is no longer dirty counts as done, whether it is `OC`, `VC` or `VR`. The final board fits this exactly:

| Housekeeper | Rooms before 207 is assigned | Done |
|---|---|---|
| Maya | 101–107 | 4 of 7 |
| Priya | 201–206 | 3 of 6 |
| Rosa | 301–305 | 2 of 5 |
| Hotel | 18 assigned rooms | 9 of 18 |

The hotel total covers assigned rooms only. Rooms 207 and 306 are unassigned, so they are missing from the 18.

### Shared interface patterns

- **Work card:** room number, job title, icon, room status and room type.
- **Work detail:** state pill, room and title, Details/Activity tabs, a table of facts, and one main action at the bottom.
- **Collapsible section:** a title with a count, such as "Assigned to you" or "Done today".
- **Confirmation banner:** a dark banner that says what happened and what it means for the user's list.
- **Bottom sheet:** used to choose a housekeeper.
- **Header:** title, notification bell and, on most main screens, a `+` button.

## Roles and navigation

| | Housekeeper (Maya) | Supervisor (Jordan) |
|---|---|---|
| Bottom tabs | Messages, My work | Messaging, My work, More |
| My work contains | Assigned cleans, Done today | Strips and, **inferred**, assigned work orders |
| Other screens | None shown | Housekeeping crew, Move rooms, Property board |

Housekeeping and Property both appear with the More tab selected. The menu that leads to them is not shown. Sam's maintenance view is never shown.

## Flows

### 1. Set up the phone (0:00)

1. An admin enters an email and password and taps **Set up phone**.
2. The phone is bound to the property. The screen says the password is used once and not stored.
3. Staff use PINs from then on.

### 2. Sign on (0:05)

1. "Who are you?" lists today's team with names and roles.
2. The user selects a name and taps **Continue as Maya**.
3. The user enters a 4-digit PIN on a keypad.
4. The app opens on a role-specific experience. Maya lands on My work.

The demo later returns to the staff list so Jordan can sign on. How Maya signs off is not shown.

### 3. Clean a room (0:14)

1. **My work** lists Maya's four rooms: 103, 104, 105 and 106. It also has filters, a "Search room or issue" field and a Done today section with 3 rooms. The caption says dirty rooms come first; all four shown are dirty.
2. Opening **room 103** shows a Full service clean: Not started, Standard priority, 30 minutes planned, Vacant dirty. The user can add a note or photo.
3. **Start clean** changes the state to In progress and starts a count-up timer. The main button becomes **Complete clean**.
4. **Complete clean** returns Maya to My work. A banner says "103 completed, 3 rooms left on your board."
5. Room 103 moves to Done today, dimmed, with a Completed tag and the status Vacant clean.

### 4. Assign a room (0:37)

1. Jordan signs on and views **Housekeeping**. It shows 0 departures, 20 stayovers, hotel progress of 9 of 18, and each housekeeper's progress, room mix, floor count and shift.
2. The `+` button opens **Move rooms**, which has Assigned (18) and Unassigned (2) tabs. Unassigned rooms are grouped by floor.
3. Jordan selects room 207 and taps **Assign 1 room**.
4. The **Who takes them** sheet lists housekeepers with their current workload. Priya is chosen, and a blue segment on Priya's bar previews the added room.
5. **Assign 1 room to Priya** confirms. A banner says "1 room is with Priya", 207 leaves the list, and Jordan stays on the screen to move more rooms.

**Inferred:** the sheet may recommend people by floor and then workload. Priya, who has the floor 2 rooms, is listed first, followed by Rosa (5 rooms) and Maya (7). One example is not enough to confirm this.

### 5. Complete a work order (1:04)

1. A High priority work order for room 305, "AC not cooling", is already In progress. It includes the guest's complaint and a 7:48 AM start time.
2. The available actions are **Complete task** and **Stop**.
3. Completing it returns the user to My work. A banner says "305 AC not cooling completed. Filed and off your list."

This section is titled Maintenance, but the next screen carries Jordan's initials. **Inferred:** the work order was assigned to Jordan, not to Sam. Creating, assigning and starting a work order are not shown.

### 6. View the whole property (1:15)

The **Property** board shows every room as a colored tile, grouped by floor, with a dirty count per floor. The totals are 20 rooms, 9 occupied, 11 dirty, 3 ready and 0 `OOO`. There is a status legend and an "All tags" filter.

Room 103 now shows `VC`, which connects Maya's completed clean to the supervisor's view. Room 305 is still `OD`: completing its work order did not make the room clean.

## Visible but not demonstrated

- Messaging and notifications
- The `+` button on My work
- **More actions**, the three-dot menus and **Stop**
- The Activity tab
- Adding notes and photos
- Search, filters and tags
- The Assigned tab, which presumably moves rooms between housekeepers
- Working through a strip

## Inconsistencies and rough edges

1. **Overlapping terms.** "Refresh" is both a clean type and a wider category that includes Full service cleans.
2. **Stripping an already clean room.** Room 103 appears under Strips as "Vacant clean" after Maya finished it. Room 102 does too. Strips may not close when a clean is completed.
3. **Stayover count.** The crew screen shows 20 stayovers, but only 9 of the 20 rooms are occupied.
4. **Easy to miss unassigned rooms.** Hotel progress reads 9 of 18, without saying that 2 dirty rooms have no owner.
5. **Unclear `+` button.** It opens room assignment on Housekeeping, has no text label, and also appears on My work with no explanation.
6. **Banners hide controls.** They cover the filters and search on My work, and the tabs on Move rooms.
7. **Status color.** "Vacant dirty" is green on the clean's detail screen but red on the boards.
8. **Avatar colors change.** Maya, Priya and Rosa have different colors on the sign-on and crew screens.
9. **Naming varies.** The same tab is "Messages" for Maya and "Messaging" for Jordan. Maintenance jobs are called request, work order and task.

## Open questions

- What turns a Vacant clean room into Vacant ready, and who does it?
- Can a clean be paused, undone, skipped or refused, for example for Do Not Disturb?
- What does **Stop** do to a work order?
- Does a work order ever affect room status, such as making a room `OOO`?
- How do users sign off, and does a shared phone lock itself?
- What happens after wrong PIN attempts, or when the phone is offline?
- How are rooms first assigned: by floor, by the desktop board, or by hand?
- Where do occupancy and checkout data come from? A property management system is likely, but none is shown.
- How quickly do the "live" screens update? The video claims live data but does not show an update arriving.
