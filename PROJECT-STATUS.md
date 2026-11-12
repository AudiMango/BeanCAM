# BeanCAM status

November 12, 2026. Web app 0.2.0-alpha.1, Fusion add-in 0.8.0. The intended
behaviour is in [PROJECT-CONTEXT.md](PROJECT-CONTEXT.md); this page says what has
been checked and how.

## Summary

| Area | State |
|---|---|
| Automated tests (web app and add-in logic) | Pass |
| Whole flow in a browser with a stand-in runner | Completed once |
| Add-in 0.8.0 in real Fusion | **Not run** |
| Older add-in in real Fusion (October 2026) | Verified on a few parts, macOS only |
| Cutting on a machine | **Never verified** |

Treat every program as untested until you have reviewed and simulated it yourself.

## Verified

**Automated tests, November 12, 2026.** Run from `app/`:

- `npm test`: unit tests in `tests/*.test.ts` (layout and nesting, plate
  orientation, recipes and cutter choice, completion evidence, NC reading, the
  posted-NC safety checks, the screw check, output names, workspace and default
  recipe) plus route tests in `scripts/test-*.cjs` (uploads, queue, runner link,
  recovery and retry, removal, host check, request limits, viewer data). All pass.
- `npm run test:runner`: the add-in's Python tests (placement, stock, profile
  patching, cutter fit, bore and pocket recognition, connection and retry handling,
  one-path post hooks, packaging). All pass. These use stand-ins for the Fusion
  API; they do not run Fusion's CAD/CAM kernel.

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

## Not verified

- **Add-in 0.8.0 has not been run in real Fusion from BeanCAM**, on Windows or
  macOS. That includes everything new in it: counterbores and stepped pockets, the
  helix entry checks and the 4 mm small-helix fallback, single-cutter polycarbonate,
  the bored-hole list used by the screw check, and the 0.5 in retracts.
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
- Bores cover through holes larger than the cutter up to 7.5 mm. No blind bores.
- Plate recipes use 4, 5 and 6 mm flat end mills only. Materials are polycarbonate,
  6061 and 7075.
- One path manufacturing needs a compatible grblHAL post.
- Jobs made with only a Fusion template and no plate recipe are not safety-checked
  (BeanCAM does not know their cutters).
- The viewer shows tool-centre paths. It does not simulate material removal, tool
  holders or collisions. Machine-coordinate moves (`G53`, `G28`) appear as gaps.
- The screw selection and the contour support colours are planning aids, not a
  calculation of holding force.
- Nesting is heuristic and may not find the tightest layout.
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

1. Install add-in 0.8.0 in Fusion (Windows and macOS) and generate a plate with
   bores, a blind pocket, a counterbore and an outside contour; reopen the F3D.
2. Generate a polycarbonate job and an aluminum job using all three cutters.
3. Confirm the safety check and the screw check on that real output.
4. Air-cut, then cut, one job on a real machine, including one path manufacturing.
