# BeanCAM status

November 13, 2026. Web app 0.2.0-alpha.1, Fusion add-in 0.9.0. The intended
behaviour is in [PROJECT-CONTEXT.md](PROJECT-CONTEXT.md); this page says what has
been checked and how.

## Summary

| Area | State |
|---|---|
| Automated tests (web app and add-in logic) | Pass |
| Whole flow in a browser with a stand-in runner | Completed once |
| Add-in 0.9.0 in real Fusion | **Not run** |
| User-defined materials, cutters by size, "My own method" | Stand-in tests only |
| Older add-in in real Fusion (October 2026) | Verified on a few parts, macOS only |
| Cutting on a machine | **Never verified** |

Treat every program as untested until you have reviewed and simulated it yourself.

## Verified

**Automated tests, November 13, 2026.** Run from `app/`:

- `npm test`: unit tests in `tests/*.test.ts` (layout and nesting, plate
  orientation, recipes and cutter choice, cutter sets and materials
  (`tests/cutter-sets.test.ts`), completion evidence, NC reading, the
  posted-NC safety checks, the screw check, output names, workspace and default
  recipe) plus route tests in `scripts/test-*.cjs` (uploads, queue, runner link,
  recovery and retry, removal, host check, request limits, viewer data). All pass.
- `npm run test:runner`: the add-in's Python tests (placement, stock, profile
  patching, cutter fit, bore and pocket recognition, connection and retry handling,
  one-path post hooks, packaging). All pass. These use stand-ins for the Fusion
  API; they do not run Fusion's CAD/CAM kernel.
- The cutter rules were generalised from fixed 4, 5 and 6 mm sizes to "any ticked
  flat end mills, by size". For a 4/5/6 mm set the tests show the generalised
  rules reproduce the previous behaviour exactly, including for settings saved
  before the change.

**Browser run with a stand-in runner, November 12, 2026.** One run through the
browser completed the whole flow from STEP upload to completed job, with a
synthetic program playing the part of the Fusion add-in. This checks the web app
and the runner protocol, not Fusion output.

**Real Fusion, older add-in, October 25–26, 2026** (macOS, Team 1833's own
template, grblHAL post and 6061 values; jobs generated and the exported F3D reopened
and inspected):

- One plate with bores, through pockets and an outside contour: bores, Adaptive,
  contour, NC and F3D completed.
- Three copies of one part at 0°, 180° and 90°, on one and on two sheets: placement,
  stock, origin and every operation matched.
- A mixed sheet including a part with 14 blind pockets: all 83 operations valid,
  every posted depth within 0.002 mm of the CAD depth.
- Three even outside-contour passes through 0.25 in stock.
- One path manufacturing: the combined program's pauses, `G53` parking and resume
  sequence were read back, and its cutting moves matched the individual files.

This evidence applies to the add-in as it was then. It does not cover any change
made since.

**Used sheets from a photo, December 7, 2026.** Automated tests only
(`tests/used-sheet.test.ts`, `tests/photo-trace.test.ts`), plus browser runs:

- Nesting, the layout check and adding a copy by hand keep parts on a made-up
  L-shaped remnant and clear of its old cutout by the margin plus allowance.
- Measuring was run on computer-drawn photos of a known sheet seen through a
  tilted, rotated camera, with reference corners "clicked" a few pixels off. An
  area drawn on the true corners came back within 1.5 mm, and never mirrored.
  With one small reference and a camera tilted about 9° and 6°, marking two
  square corners brought the sides back within 6 mm of 500 and 380 mm and an
  unmarked corner within 1° of square.
- One browser run used a real photo (bare aluminium on a concrete floor, one
  sticky note as the reference): the reference was marked, a ten-corner area was
  drawn, its two bottom corners were marked square (the corner went from 84.8° to
  90.0°) and parts were nested inside it. Its dimensions were not checked against
  the real sheet.

## Not verified

- **Used sheets have not been run in real Fusion or on a machine, and no drawn
  area has been compared with a ruler measurement of the real sheet.** Accuracy
  depends on how carefully the corners are clicked, on the reference size typed
  in, and on tilt when only one small reference is used. Measure one side of the
  sheet and compare it with the size shown before cutting.
- **Add-in 0.9.0 has not been run in real Fusion from BeanCAM**, on Windows or
  macOS; neither was 0.8.0. That includes everything new in both: counterbores and
  stepped pockets, the helix entry checks and the small-helix fallback,
  single-cutter jobs, the bored-hole list used by the screw check, the 0.5 in
  retracts, and cutter sets.
- **Nothing in the November 13 change has been run in real Fusion or cut.** Outside
  the stand-in tests these are untested:
  - cutter sizes other than 4, 5 and 6 mm, including inch cutters;
  - materials other than the original three, and every wood or composite job;
  - **My own method** workholding (no screw stop, no screw check).
- The wood and composite rules are BeanCAM's own choice (the same as the plastic
  rules). They are not taken from any shop's practice.
- Changes made to the add-in after October 26 and before 0.8.0 (explicit
  inside/outside side selection for contours, retry and connection fixes) were also
  never run in real Fusion.
- **No physical cutting has been verified**, for any version. Feeds, depths, entry
  moves, pauses, parking at machine home and screw workholding are untested on a
  machine. One path manufacturing has not had an air test.
- The posted-NC safety check has been run against synthetic programs and one older
  real program; the screw check only against synthetic ones. Expect possible false
  rejections on real output.
- No verified generation with Fusion on Windows is recorded.
- The recorded Fusion runs used 6061 aluminum; none is recorded for polycarbonate
  or 7075.
- The default "Plate recipe" has only been tested against synthetic templates.
- Viewer time estimates have not been compared with real run times.

## Known limits

- Flat plates only, one solid per STEP file, machined from one side. Islands,
  undercuts, sloped or curved pocket walls, countersinks and features on both sides
  stop for review.
- Bores cover through holes larger than the bore cutter up to 1.875 × its diameter
  (7.5 mm for a 4 mm cutter). No blind bores.
- Flat end mills only: no ball, bull-nose, chamfer or drill tools. At most 6
  cutters per material, one per diameter.
- The work origin is always the lower-left corner of the stock, at the stock top.
- The template's pocket roughing must use a helical ramp.
- Pocket finishing and outside contours always retract to 0.5 in above the stock.
- Cutters 5 mm and larger rough pockets at full depth unless a pocket stepdown is
  set; smaller cutters keep their depth passes. The 5 mm threshold is fixed.
- No tabs and no onion skin, with either workholding choice. With **My own
  method**, nothing BeanCAM does keeps a part in place when it is cut free.
- One path manufacturing needs a compatible grblHAL post, one cutter throughout
  and screw workholding.
- The Team 1833 feeds and speeds preset covers only single-flute 4, 5 and 6 mm
  tools and the three original materials.
- Jobs made with only a Fusion template and no plate recipe are not safety-checked
  (BeanCAM does not know their cutters).
- The viewer shows tool-centre paths. It does not simulate material removal, tool
  holders or collisions. Machine-coordinate moves (`G53`, `G28`) appear as gaps.
- The screw selection and the contour support colours are planning aids, not a
  calculation of holding force.
- Nesting is heuristic and may not find the tightest layout.
- A used sheet's area is drawn by hand with straight lines; curved edges must be
  approximated and BeanCAM does not find the sheet or its cutouts by itself.
  Fusion still gets a plain rectangle, the toolpath viewer draws a plain
  rectangle, and the screw check and support colours ignore old cutouts, so a
  screw beside an old cutout may hold less than shown. Automatic nesting keeps
  about 3 mm more clearance on a used sheet than the layout check requires.
- An interrupted job restarts from the beginning (up to three attempts); there is
  no resume part-way.
- No login. Anyone who can reach the app can use it and, if removal is enabled,
  remove files. The runner key travels over plain HTTP. Use a trusted network.
- One SQLite database on one computer; no built-in backup. Uploaded templates,
  posts and tool libraries cannot be removed through the app.
- No Fusion version is pinned or tested against.
- No licence has been chosen.

## Not built

Accounts, a hosted service and multiple workspaces. The workspace seam exists in
the code, but only the `local` workspace is ever used.

## Next checks

1. Install add-in 0.9.0 in Fusion (Windows and macOS) and generate a plate with
   bores, a blind pocket, a counterbore and an outside contour; reopen the F3D.
2. Generate a polycarbonate job and an aluminum job using 4, 5 and 6 mm cutters and
   compare them with the earlier behaviour.
3. Generate a job with an inch cutter set, one with a wood or composite material,
   and one with **My own method**; check the bore limit, the entry retry and that
   no screw stop appears.
4. Confirm the safety check and the screw check on that real output.
5. Air-cut, then cut, one job on a real machine, including one path manufacturing.
