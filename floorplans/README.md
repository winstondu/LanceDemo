# Floor plans

Owner: the seed workstream. One SVG per floor is the source of truth for geometry. The import
script turns the SVGs into `apps/api/src/seed/generated/floorplans.json` (shape:
`FloorPlanImportSchema` in `@lance/shared`), which the seed loads into `floors`, `floor_plans` and
`plan_spaces`. Rules: [docs/CONTRACT.md](../docs/CONTRACT.md) §9 and TECH_PLAN.md "Floor plans".

```text
floorplans/
  demo-hotel/floor-1.svg … floor-5.svg   Demo Hotel: 58 rooms (8, 14, 14, 14, 8)
  harbor-inn/floor-1.svg                 Harbor Inn: 6 rooms on one floor
  manifest.json      which file is which floor, and the room numbers each must contain
  import.ts          SVG → generated/floorplans.json (the import script)
  lib/svg-import.ts  the import rules, pure (also runs in the API tests)
  lib/build.ts       manifest + files → one import result
  draw.ts            draws the mock hotels' SVGs (a convenience, see below)
  preview.ts         renders the imported floors the way the phone shows them
```

## Commands (from the repo root)

| Command | Does |
|---|---|
| `npx tsx floorplans/import.ts` | Import every SVG in the manifest and write the generated file |
| `npx tsx floorplans/import.ts --check` | Exit 1 if the generated file is not what the SVGs produce |
| `npx tsx floorplans/preview.ts <dir> [width]` | PNG of each floor at phone width (default 390 px), coloured and labelled like the map, and a warning for any room whose marks do not fit inside its shape |
| `npx tsx floorplans/draw.ts` | Redraw the mock hotels' SVGs from the layout in the script |

After changing a plan: `import.ts`, look at `preview.ts`, then run `npm test -w @lance/api -- test/seed`.
The seed only reads the generated file, so a reset (`POST /api/demo/reset`) is needed to see a new plan.

## What a source SVG must contain

Plan coordinates are the SVG's user units, origin top left, y down. The mock hotels use 10 units
per metre.

| Element | Rule |
|---|---|
| `<svg viewBox="0 0 W H" data-floor="2" data-name="Floor 2">` | The plan's size. The viewBox starts at 0 0. |
| `id="outline"` | One closed shape: the building's footprint on this floor. |
| `id="room-<number>"` | One closed, straight-sided shape per guest room: `<polygon>`, `<rect>`, or a `<path>` that uses only M, L, H, V and Z. Angled and irregular rooms are fine; curves are not. |
| `data-kind="…" data-label="…"` | Other spaces: `corridor`, `stairs`, `elevator`, `lobby`, `service`, `office`, `other`. Drawn, never selectable. A tap in one never snaps to a room. |
| `data-label-x`, `data-label-y` | Optional, on any space: where the room number and status go. It must lie inside the shape. Without it the import picks an interior point. |
| `<g id="decor">` | Drawing detail that is never tapped. The class names the kind: `outline`, `wall`, `door`, `window`, `fixture`, `stairs`. `stroke-width` is kept. `<text class="label">` is a caption. Curves are allowed here. |
| `<g id="annotations">`, `<style>`, `<title>` | Ignored. The mock plans keep human-readable room numbers there. |

The map sizes a room's number from the space on both sides of its label point, so put the label
in the widest part of an irregular room. `preview.ts` shows the result.

## What the import refuses

All problems of all files are listed at once and nothing is written.

- no outline; a viewBox that does not start at 0 0; no floor number
- a room in the manifest that is not drawn (missing), or a drawn room that is not in the manifest
- the same room drawn twice (duplicate id), on one floor or on two
- a room that is not closed (`<polyline>`, `<line>`, a path that neither ends in Z nor returns to
  its start), has a curve or rounded corners, has several outlines, has no area, or crosses itself
- a shape with a corner or the middle of a wall outside the building outline (0.5 units of slack)
- a label point outside its room
- a `transform` on a shape or on a group around it (flatten transforms in the drawing tool first)

Spaces that overlap (share floor area, not just a wall) are reported as warnings and stored in
the output's `warnings`. The mock hotels have none.

## The mock hotels

Demo Hotel is an L-shaped building, 40 m by 31 m: a long arm running east and a short arm running
south, each with a 2 m corridor down the middle and rooms 7 m deep on both sides. Lifts, two
stairs and the service rooms are in the same place on every floor.

| Floor | What is there |
|---|---|
| 1 | Lobby with an angled corner entrance, offices, luggage room, breakfast room, laundry; guest wing with 101–108 (106 is the suite with two angled corners) |
| 2 | 14 rooms: standard rooms on both arms, suites at the east end (206), the south end (210) and wrapped round the outer corner (214) |
| 3 | The same outline with a different mix: a two-bay family suite (308) and the south end split into two studios (309, 310) |
| 4 | Wide accessible kings by the lifts (401, 402), three connecting pairs (403/404, 408/409, 411/412), the east end split into two rooms with a notch (405, 406) |
| 5 | Set back 2.5 m behind a roof terrace: eight large suites, two of them penthouses that wrap round the end of the corridor (503, 506) |

Harbor Inn is one floor: six rooms along a gallery, with a lobby whose entrance is in an angled corner.

A real hotel's plan is traced in a drawing tool over the architect's drawing: name each room
shape `room-<number>`, add the outline, list the files in `manifest.json`, and run the import.
