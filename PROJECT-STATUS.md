# BeanCAM status

Updated October 27, 2026. This current checkpoint supersedes older host/status
claims below; dated sections retain their original verification scope.

## Follow-up decisions and upload speed — October 27, 2026

- Next.js 15.5.26 → 15.5.28 (latest 15.x patch; lockfile changes only the Next
  packages). `pnpm audit --prod` still lists PostCSS advisories through Next's own
  pinned PostCSS 8.4.31; they need attacker-controlled CSS or source maps at build
  time, and BeanCAM only builds its own CSS.
- STEP uploads: readers are reused (up to two at a time, 20 files each, 10 s idle,
  discarded after any failure). Starting a reader per file made each file wait
  ~1.8 s for the previous one to shut down; four files went from 5–9 s to 0.2–0.6 s.
  Memory stays flat over 20 large files.
- Owner decisions: no login (kept); clamp clearance is not needed. Bores need holes
  larger than 4 mm: the runner already stops a job with "Hole … is too small for the
  4 mm Bore cutter" for holes of 4 mm or less.

Verified: typecheck, `npm test`, `npm run test:runner`, production build, frozen
installs with pnpm 10 and 11, and browser checks on the upgraded build (bug
replays, new behaviour and the end-to-end lifecycle; no console errors).

## Full review fixes — October 27, 2026

Full review of the server, web UI, Fusion runner, CAM maths, security, docs and
tests; every finding was reproduced or traced before fixing. Fixes only (feature
freeze). The safety check described here replaces the 0.5 mm description in the
gouge check section below.

- Safety check: rapid moves are checked like cuts; a move from an unknown
  position (after G53/G28) is checked where it ends; G43 lines with axis words
  move. The height map is conservative (0.25 mm cells holding an upper bound of
  the part surface near each cell), so thin walls and webs are never missed:
  material about 0.5 mm or more inside the tool radius is always reported (wall
  gouges from 0.28 mm were caught in tests) and less than 0.1 mm never is.
  Sheets over about 2 × 2 m use 0.5 mm cells (always reported from about
  0.9 mm). Tools too small to check count as unchecked. Every CAM-profile job is
  checked at completion, including older snapshots.
- Completed jobs: results are stored per job (older jobs are checked once, one
  per poll). A job whose NC fails today's check shows **Do not run**, hides its
  NC files and refuses NC downloads; the toolpath viewer still shows the problem.
- Queue polling: the 5 s poll no longer reads job snapshots (index plus a
  per-job summary) or re-sends CAM configuration (only when it changes). 100
  large jobs went from 4–5 s per poll to about 15 ms, which also stops runner
  timeouts and failed jobs on long histories.
- Runner API: a lost claim response no longer costs an attempt (the same runner
  gets the same job again); only busy or locked database errors return 503;
  `complete` checks names and sizes before the slow check and caps the body.
- Security: BeanCAM answers only to this computer's names and addresses plus
  `BEANCAM_ALLOWED_HOSTS` (DNS rebinding); frame, sniffing and cache headers;
  uploaded templates must contain operations and posts must be Fusion posts;
  at most two STEP files are parsed at once.
- Create CAM: a hand-edited layout is queued as is; an automatic preview made
  for other settings is re-nested; a quantity change keeps the other parts'
  placements (undoable). STEP uploads report each file (added, skipped or the
  reason it failed).
- With an operation template selected (BEAN recipe or app template), stock must
  be within 0.01 mm of the part thickness (Fusion's recognition tolerance); other
  jobs keep 0.15 mm. The message gives mm and in.
- Nesting on large sheets leaves 2 mm extra so automatic layouts always pass the
  layout check; 300 copies at 15° steps arrange in about 15 s instead of 70 s.
- Web UI: Remove buttons show only when removal is enabled; plain connection
  messages that clear once the server answers; Save settings also saves unsaved
  CAM profile edits; job times use the server clock; tool sizes stay in mm and
  profile feeds in mm/min; contrast, focus and phone-width fixes in both themes.
- Runner 0.5.0: restarting the add-in while a claimed job waits no longer blocks
  the queue; a failed progress update no longer aborts a job; reports always use
  the handler's own job; one-line errors; dropped connections count as
  temporary; the log names the add-in version. Setup and packaging scripts
  fixed; `npm run test:runner` finds Python on Windows.
- Repo and docs: `.gitattributes` (LF), stronger `.gitignore`,
  `VERSION-CHECKPOINT.md` names the verified commit, an upgrade checklist in
  `docs/OPERATIONS.md`, and updated API and architecture docs.

Verified: typecheck, `npm test`, `npm run test:runner`, production build,
browser replays of every fixed bug on blank, seeded and pre-upgrade databases,
screenshots of every screen in dark, light and phone widths (no console errors),
and a real-plate NC benchmark (check about 1 s, no false positive). The runner
changes still need a native Fusion run.

Owner decisions (unchanged): no login on the LAN; runner key over plain HTTP;
small blind holes are bored through by design (the safety check now rejects
that job after a full run); template-only jobs have no gouge check or cutter
clearance; 60 s runner lease; job history is never pruned; a stalled runner
still shows "Fusion ready"; 100 MiB per output file; no below-stock depth limit
or clamp clearance; failed and cancelled jobs appear only under Saved; Next.js
patch upgrade.

## BEANParts look — October 27, 2026

BeanCAM now matches the current BEANParts UI (0.32): dark by default with a
light mode toggle, BEANParts colour tokens for both themes (`themes.css`),
Segoe UI/Inter type, a coral accent line, icon tabs, icon buttons for theme and
Settings, and BEANParts-style panels, buttons, inputs, tables and badges
(`vibe.css`). Old hard-coded dark overrides were removed. Verified with
screenshots of every screen in dark, light and at 390 px phone width.

## Full sweep fixes — October 27, 2026

Code review of the server, web UI and Fusion runner, plus a browser walk-through
of a blank install. Fixes only (feature freeze):

- Safety: the completion-time gouge check now blocks NC files it cannot fully
  check (unreadable lines, over the segment budget, or cutting moves with an
  unknown tool diameter) instead of passing them as clean.
- Create CAM keeps a valid manual arrangement instead of re-nesting over it;
  stock edits are no longer arrangement undo steps; number fields can be cleared.
- Uploaded Fusion templates and posts are selected automatically; identical
  STEP re-uploads are skipped; empty setups cannot be saved; clearer upload and
  status messages; failures show one plain line (no tracebacks).
- Lengths follow the chosen units everywhere (parts, stock, layout, settings,
  tool profiles); tool sizes stay in mm.
- Runner: a blocked Fusion no longer burns every queued job's attempts; long
  `complete` uploads get a 600 s timeout and are never re-queued on timeout;
  concise error text; database-locked responses are retried; recipe sketches use
  the job document; BOM-tolerant config; per-run stop event.
- Server: progress renews the lease; complete re-checks token/status; nesting no
  longer opens extra sheets on large stock; queue polling no longer parses full
  job snapshots; stale progress/attempt rows are removed.
- Removed dead code (STEP measuring path, unused viewer state, orphaned CSS).
- Upload size limits are enforced while the request is read: STEP files over
  20 MB are refused (the browser skips them before sending and uploads the rest),
  100 MB per upload request, 5 MB for other browser JSON requests.
- Fresh installs start in round inches: 24 × 24 × 0.25 in stock, 5/16 in part
  spacing, 1/2 in edge margin, 1/16 in snap. Saved machine settings still win.

Verified: typecheck, `npm test`, `npm run test:runner`, production build, and a
browser replay of every reported bug on a blank install (18/18 pass, no console
errors). Runner changes still need a native Fusion run.

## UI simplification and feature freeze — October 27, 2026

No new features (recorded in `PROJECT-CONTEXT.md`, with the beginner-first UX rule
for rookie and junior FRC members). This pass only removed clutter:

- Toolpath preview: name-only header; Fit / Sheet / Top / 3D; one Play button with
  time and speed; one readout line (stage, tool, feed) with NC line and XYZ under
  **Details**; sidebar keeps the safety alert, estimated time, operations and the
  Rapid moves / Parts toggles. Programs and stock warnings appear only when relevant.
- Create CAM: removed the queue summary, test-parts button, geometry column, the
  duplicate stock and processing summaries; profile-only options show only when
  they apply; the arrangement action lives inside **Adjust arrangement**.
- Queue / Completed / Saved: no duplicate headings, status filter or format
  column; job cards show the stage only when it adds information; queued jobs
  show their queue position instead of an empty progress bar; previous attempts
  show only after an automatic retry.
- Settings: no duplicate setup name / material; **Save settings**; inch values
  shown to 4 decimals. STEP viewer: "N mm thick", no details disclosure.
- Info toasts close after 5 s; phone layout fits 390 px with a 2 × 2 nav.

Verified with typecheck, `npm test`, `npm run test:runner`, production build and
desktop / phone / dark screenshots of every screen (no console errors). The red
toolpath alert seen in those screenshots comes from the synthetic seed data.

## Toolpath gouge check and retries — October 27, 2026

**Gouge check:** completion is now rejected when any posted NC cuts into a part,
for every stage: a cutting move whose flat-end-mill footprint (radius minus 0.5 mm)
contains part material above the tool tip, on a 0.5 mm height map of the placed
source meshes. Catches wrong-side contours, pockets cleared outside their opening,
cuts below CAD floors and wall gouges deeper than about 0.5 mm. The toolpath viewer
shows the same results for older jobs. Sheets whose source mesh was removed fall
back to the outline-only outside check. Tests cover all four rotations, blind
pockets, through cutouts and 4 mm bores in 5.004/4.04 mm holes; not yet run
against real Fusion output on the desktop, so watch for false rejections.

**Crash recovery and retry:** an expired runner lease now requeues the job (restart
from the beginning) up to 3 attempts with an attempt log, instead of failing. The
runner flags temporary failures (network, server 5xx, add-in stopped, Fusion busy)
as retryable; geometry/validation/Fusion API failures still fail at once. Failed
and cancelled jobs have a Retry button that queues a linked copy and keeps the
failed attempt. Server changes work with older runners; the retry flag needs the
updated add-in. Sixteen JS and eleven Python test scripts, TypeScript and build pass.

## Outside contour side fix — October 26, 2026 (needs native verification)

Root cause of outside contours sometimes cutting inside the part: the runner
selected the outer loop as a raw edge chain and left the side to the chain
direction (template compensation is `left`), which depends on stored STEP edge
directions and reverses for feature-up flipped plates. The October 25 Part 48
one-path sample (`sheet-1-one-path-t2.nc`) is affected: do not run it.

Changes (cloud workspace; Python/SDK-shaped and JS tests pass, build passes):
outside contours and through-cutout finishing now use native-sketch selections
with explicit `AlwaysOutsideSideType` / `AlwaysInsideSideType`, outer-loop type
and readback. Completion is rejected when a posted outside contour puts the tool
centre over a part (`lib/side-check.ts`); the toolpath viewer shows
"Do not run this output" for older affected jobs.

Not yet done: reload the updated add-in in Fusion and generate a part that
previously failed, plus a feature-up flipped part, confirming the outside side and
the server check natively. `AlwaysOutsideSideType` is assumed from the existing
`AlwaysInsideSideType` usage. This changes checkpoint-listed files, so
`verify-source-checkpoint.py` now reports mismatches against the 19:35 checkpoint
until a new verified checkpoint is recorded.

## Source checkpoint — October 26, 2026, 19:35 EDT

Checkpoint `beancam-2026-10-26-1935-edt-fusion-verified` packages the current
feature-up orientation and native-verified unique-STEP runner changes, their
regressions and this verification record. See VERSION-CHECKPOINT.md and run
`python3 app/scripts/verify-source-checkpoint.py` to compare another workspace.
TypeScript, all thirteen JavaScript scripts and all ten runner scripts passed
again before publishing this checkpoint. Saved machining settings/assets and
local outputs remain outside Git; source matching does not prove live loading.

## Mixed unique STEP and blind-pocket test — October 26, 2026

**Passed in local Fusion without further application/runner changes.** Imported the
user-supplied `1833-26-P-4000 - 1833-26-P-4006(R).step` through the normal workspace
upload endpoint (new part ID `c6da3026-4cd9-4059-a53b-12ab8292d7c7`). Its detected
size is 120.5603 × 67.4908 × 6.35 mm; feature-side evidence faces its pockets up.
Part 4004 is 5.588 mm thick, so the mixed test used the matching 6.35 mm Part 4005
instead. No thickness validation was bypassed and no source CAD was modified.

Job `961a26bc-b135-46fa-a483-9ad421a00f21`, **Mixed unique STEP - 4006 pockets +
4005 x2 each - 2026-10-26**, completed on 610 × 610 × 6.35 mm 6061 stock with
saved profile revision 11, 4 mm throughout, one-path off. Part 4005 copies:
(20,20)/0°, (220,20)/180°; supplied Part 4006 copies: (20,330)/0°, (200,330)/90°.
Temporary in-memory diagnostics counted exactly two native STEP imports and two
addExistingComponent reuses; all four imported/placed bounds passed. The two part
IDs have distinct components; each pair shares its own component, with distinct
reviewed occurrence transforms.

Reopened the exported F3D in Fusion and inspected native CAD and every operation:

- Each supplied Part 4006 copy has **14 simple blind pockets**, each 5.334 mm
  deep from the stock top, leaving its CAD floor at 1.016 mm above the bottom;
  **one internal through cutout**, **10 selected through bores**, and one outside
  contour. Each received 15 Adaptive operations and one outside-contour operation.
- Each Part 4005 copy has 24 through Adaptive regions, 19 selected Bore faces,
  and one outside contour. The corrected feature-up orientation is present in
  the new frozen snapshot; this does not establish general countersink support.
- Total: 58 Bore face selections, 78 Adaptive operations and four outside
  contours (83 operations). Every operation has a valid toolpath, no error,
  and remained editable after archive reopening (names changed and restored).
  Native selections/bounds map each operation to its intended copy. No skipped
  features. All **83 posted operation minimum Z values** match their frozen
  CAD depth within 0.002 mm: blind pockets -5.334 mm; through features -6.35 mm.
- Generated three stage NC files, editable F3D and schema-2 run-order JSON.
  Reopened mixed F3D remains open in Fusion for review. Permanent artifacts
  remain in SQLite; downloaded outputs, request, native import/bounds evidence,
  F3D coverage/diameters readback and NC-depth audit are retained under
  `app/data/verification-mixed-pockets-2026-10-26/`.

Temporary in-memory wrappers were removed after the test. Runner source SHA-256
is still `253ff0bf9f275b138e5fd811b9dba0632daf6126add5b85673c1d26b3642d064`;
no implementation change was necessary. Original parts, saved setups, assets,
jobs, artifacts and machining settings were compared against the online SQLite
backup (`before.sqlite` in that local evidence folder) and remain unchanged;
only the supplied source, test job, its outputs and normal runtime progress were
added. No unsaved documents were closed. No CNC operation or speedup measurement.
This expands native coverage to this supplied simple blind-pocket part and this
mixed sheet; it does not establish all geometry/material/platform combinations.

## Unique STEP import native verification — October 26, 2026

**Passed after fixing a native repeated-instance placement defect.** This section
supersedes older statements that exported F3D reopening is entirely unverified;
coverage here is limited to the specified Part 4004 tests.

- Fusion on this laptop loads
  `/Users/adityameduri/Documents/ChatGPT/BeanCAM/app/fusion/BeanCAM/BeanCAM.py`,
  confirmed in Scripts and Add-ins and the live Python module. It does not load
  the separate desktop's `BeanCAM-Windows` path. Stop/run toggles alone did not
  replace the in-memory source in this session. Reloaded the idle module through
  a temporary script in Fusion's native `Python.RunScript` console command,
  unregistering its event and joining its polling thread first. Fusion and all
  manually opened documents stayed open; private config and manifest unchanged.
- Started the existing production build with Node 24.22.1 on
  `http://127.0.0.1:3002`; homepage/workspace/processing respond, completed output
  cards appear, and Fusion reports ready. No startup scripts/settings changed.
- The original implementation failed on copy 2: its imported bounds matched the
  already placed first copy. Reproduced after explicitly reloading current source
  (job `b3bc14ae-6d0e-42fb-94cc-79afa14388cc`; initial attempt
  `7e42876f-4bd0-4c67-8e2b-4e89a0c82065` is also retained). Fusion direct-design
  movement of a sole occurrence can alter shared component geometry. The sheet
  loop now creates every occurrence before moving any of them; native STEP
  transform caching and the one-import-per-part-per-sheet contract remain intact.
- Successful job `8799bd14-a633-44e6-b9f1-ca3fd1fa5dc1`, named
  **Unique STEP native verification - 4004 x3 - 0 180 90 - 2026-10-26**:
  supported `1833-26-P-4004-R1.step`, 610 × 610 × 5.588 mm stock, 6061 aluminum,
  saved profile revision 11, 4 mm throughout, one-path mode off. Placements in mm:
  (30,30)/0°, (30,200)/180°, (400,30)/90°.
- Successful job `2d703715-2769-4f81-b9b0-6937484fa9f8`, named
  **Unique STEP native verification - 4004 x3 on 2 sheets - 2026-10-26**,
  repeats that layout on two sheets. Temporary native diagnostics counted exactly
  **2 STEP imports and 4 addExistingComponent reuses**, one import/two reuses on
  each sheet, with separate components across sheet documents. All six imported
  and placed BRep bounds passed the existing tolerance. Six distinct occurrence
  transforms retain the reviewed positions/rotations and stock-top WCS.
- Each sheet generated 36 through bores (12 selections per copy), three Adaptive
  operations for the larger circular through features (one per copy), and three
  outside contours (one per copy). Seven valid/error-free operations per sheet;
  no skipped features. Reopened first test's sheet 1 and final test's sheet 2 F3D
  inside Fusion. Readback confirms three occurrences sharing one component within
  each archive, correct bounds/transforms, individual contour occurrence selections,
  and 12 Bore face selections on each copy. All seven operation names were edited
  and restored to verify editability in the reopened test documents. Pocket NC
  section extents occupy the corresponding three separate part locations.
- Single-sheet test produced five artifacts; two-sheet test produced ten:
  three stage NC files, editable F3D and run-order JSON per sheet. Browser Completed
  setups lists both successful jobs and all downloads. Exports and inspection
  reports are retained locally under
  `app/data/verification-unique-step-2026-10-26/`; permanent originals also remain
  in the database. Test F3D documents remain open for user inspection.
- Removed temporary runner diagnostics and explicitly loaded the clean fixed
  source in Fusion (SHA-256
  `253ff0bf9f275b138e5fd811b9dba0632daf6126add5b85673c1d26b3642d064`).
  All ten runner test scripts pass. Added a regression executing the actual sheet
  import/placement loops against the sole-instance geometry-bake failure mode;
  verified that it fails against the original ordering and passes with the fix.
- SQLite online backup and private-file backup retained at
  `/tmp/beancam-unique-step-verification/` (temporary backup location). Compared
  original database rows: all 3 source parts, 4 saved setups, 5 assets, 40 jobs and
  93 artifacts remain unchanged; new tests add four jobs and 15 artifacts. Saved
  machining/profile settings, `.env.local`, config and manifest were preserved.

Limits: tested one supported part ID, three rotations, one/two sheets, current
macOS Fusion and the saved 6061/4 mm recipe. This does not establish all parts,
materials, cutters, Windows behavior, unsupported geometry or physical cutting.
No comparable pre-optimization timing baseline was measured; no speedup claim.
No CNC operation, cutting-setting change or unrelated feature change was made.

## Current checkpoint

- Local laptop app URL: http://127.0.0.1:3002. Fusion runner configuration uses
  that URL and runner ID `bean-fusion-laptop`, with processing enabled.
- Native Fusion generation has succeeded on this laptop, including stage NC,
  editable F3D, run-order JSON and optional single-tool combined NC. Recent
  completed jobs use profile revision 11. This does not prove physical cutting
  or coverage of every CAD feature.
- The feature-up orientation fix is implemented, fully checked and built, but
  runtime restart/browser reload and a new native Fusion generation remain
  pending. No listener on port 3002 was observed at this status check. Latest
  completed Part 4005 jobs still contain the old axes [1,2,0], sign +1; they do
  not demonstrate the corrected orientation and must be regenerated after update.
- All thirteen JavaScript check scripts, TypeScript and production build passed
  for the orientation fix. No Fusion runner source change was needed.
- This laptop folder has no Git metadata. Local changes and DB configuration
  are not evidence of a Git commit/push or deployment to the separate desktop.

## Saved machining configuration — profile revision 11

| 6061 tool | RPM | Cutting feed | Ramp feed | Stepover |
| --- | ---: | ---: | ---: | ---: |
| 4 mm / T1 | 20,000 | 540 mm/min | 300 mm/min | 1.25 mm / 31.25% |
| 5 mm / T2 | 24,000 | 1,000 mm/min | 1,000 mm/min | 1.75 mm / 35% |
| 6 mm / T3 | 17,000 | 1,200 mm/min | 1,200 mm/min | 2.10 mm / 35% |

The user reports the 5/6 mm feed speeds have been checked. No physical cutting
validation was performed by this session. The 4 mm profile was not changed by
the later 35%/equal-feed instructions.

- 6061 Adaptive pocket maximum stepdown: **0.127 in / 3.2258 mm** across cutter
  candidates, through the material-specific pocket override. This overrides the
  underlying per-tool depth fields (4 mm: 0.6 mm; 5/6 mm: 3 mm).
- Pocket ramp angle stays **2 degrees**. Pocket finishing is disabled; resolved
  roughing radial/axial stock is zero. Adaptive remains the pocket strategy.
- Outside contours retain **2.117 mm (~0.08333 in)** maximum stepdown, even
  depths and short 2 degree ramps: three depth levels through 1/4 in stock.
- Polycarbonate remains 4 mm only, with **0.30 in / 7.62 mm** pocket maximum
  stepdown. Its 14,000 RPM, 1,900 cutting/1,270 ramp mm/min and 1.2 mm stepover
  are unchanged by the aluminum instructions.
- 7075 5/6 mm profiles have the requested **35% stepovers only**. RPM, cutting,
  ramp/plunge and depth fields remain unset drafts. No 7075 4 mm Bore/material
  profile exists. 7075 generation is not ready; no 6061 presets were copied over.
- Maximum-diameter aluminum strategy prefers 6 mm, then 5 mm by geometry fit;
  Bore stays 4 mm. Minimize-tool-changes uses 4 mm throughout.

## Recent measured outputs and next work

Part 4005 outside-contour estimated time fell from **22:42** at 0.6 mm stepdown
to **14:10** at 0.08 in, then **4:55** after three equal depths and short ramps.
The native three-pass verification is recorded below.

For the inspected 4 mm 6061 Adaptive output, 24 pockets/cutouts initially took an
estimated **3:46:48**, with about 109 m of feed travel. Raising pocket stepdown
from 0.08 to 0.127 in produced two main depths (-3.2258/-6.35 mm) and an estimated
**2:00:47** in completed job `30cda037-0155-4789-8149-1fc14f6c3754`.
These timing/geometry results predate the orientation fix and must not be used
as proof that partial-depth features were correctly covered.

Adaptive review found full retracts, lowest stay-down level, 0.1 in ramp
clearance, 0.5 in retract height, 1.5 in total clearance, and no-engagement feed
equal to cutting feed. No optimization of those linking/height settings was
authorized or applied. Next: start the built app, refresh/re-nest, validate
feature-up geometry and native coverage, then continue reviewing Adaptive
linking/ramping if desired. Countersinks, stepped/island pockets and other
unsupported geometry must still require review, not be silently skipped.

## Feature-up orientation fix built — October 26, 2026

Geometry now chooses the plate side from outward-facing interior floors/sloped
surfaces, instead of bounding-box handedness alone. Flipping swaps in-plane axes
with the normal so parts remain right-handed. Mesh evidence directs placement;
it does not approve counterbore/countersink machining. Features on both sides
block Create CAM and server generation for review. Symmetric through-only plates
retain their previous orientation. Stored Part 4005 has recessed-feature evidence
on negative STEP X and now resolves axes [2,1,0], sign -1; Parts 4001/4004 retain
their original axes. Existing job snapshots/NC remain unchanged.

Typecheck, all thirteen JS check scripts and production build passed, including
36 feature-side/axis fixtures and 180 rotations without mirroring. Python runner
source was unchanged. No new native Fusion generation was run for this fix.
Restart of the existing loopback server (PID 33618 at verification) was blocked
by the session's process permissions (`kill: operation not permitted`). The built
fix needs a user restart of the local server before it is live; then reload the
browser and regenerate the layout/job. Saved CAD, profiles and output files were
preserved. Physical machining remains unverified.

## Laptop three-pass contour settings — October 26, 2026

Local recipe revision 6 uses retained template asset
`BEAN-three-pass-contours.f3dhsm-template` with outside maximum stepdown
2.117 mm, even depths and localized 2 degree ramps. Original template preserved;
pocket/Bore profiles unchanged. The separate ramp-per-revolution limit is 100 mm
to avoid artificially shallow ramps; actual depth levels remain bounded by the
2.117 mm multiple-depth setting. Native Fusion job
`1e0a96f9-ac41-47b8-941c-ab2505001e60` completed Part 4005 on 6.35 mm 6061 stock:
three full outside laps at Z -2.117/-4.233/-6.35 mm plus short ramp segments,
three stage NC files, F3D and run-order JSON. Posted outside length is about
2466 mm and estimated time 4:55 (previous 0.08 in contour output: 14:10).
Physical machining is not verified. This is laptop DB/template configuration;
Git source defaults and other hosts are not updated. Other browser sessions
must reload saved profiles and select the matching new base template and BEAN
recipe before generating; existing jobs keep their frozen settings.

Updated October 26, 2026. Real Part 48 Fusion generation now completes Bore,
internal Adaptive, outside contour, NC and F3D export. The prior Bore-depth and
external-stock-clearing blockers are resolved for this tested part. Same-tool
combined output is also verified through native posting; physical machine testing
and reopening exported F3D remain pending.

## Desktop deployment verified — October 26, 2026

The desktop at http://10.0.0.222:3002 was updated to GitHub revision
`dafe691ccc3c82e1c40fb06060d7a8b18051b945` (3D viewer and UI text cleanup).
All 132 tracked source files matched that revision locally; deployed archive
readback reported no mismatches. The runtime startup manifest was intentionally
preserved instead of replaced by the repository default.

Local and desktop runs of all twelve JavaScript checks, TypeScript and production
builds passed. Desktop homepage and processing API returned successfully; Fusion
reported online. Browser verification opened the retained Part 48 one-path output,
loaded paths, operation groups, both pause markers and readout, and confirmed
playback advances and pauses. This older test program estimated 1:04:04; the
separate approximately 22-minute sample below is a different output.

Source was backed up before deployment. Saved CAD, jobs, artifacts, profiles,
private environment/configuration and the installed Fusion add-in were preserved.
No jobs were queued/running at the start; no new Fusion generation or physical
machine test was performed for this web update.

GitHub subsequently advanced to `7344388869bce6d8f880d267256dc9d417be8cba`,
including the viewer-framing update below. That newer source has not been
deployed or verified on the desktop in this checkpoint; do not confuse current
GitHub main with the deployed `dafe691` revision.

## User-reported generation status — October 26, 2026

The user reports that BeanCAM now generates CAM consistently through the desktop
Fusion runner. A supplied completed-job output, `sheet-1-one-path-t2.nc` (T2,
4 mm, three groups: bores → pocket roughing → outside contours with two M0
pauses), reads correctly in the new 3D toolpath viewer. This report does not by
itself verify F3D reopening, physical machining, or geometry beyond tested parts.

## Toolpath viewer framing — October 26, 2026

The viewer now opens framed on the machined area (placed parts and cutting moves;
rapid retracts excluded), not the full sheet. **Sheet** frames the whole stock,
**Fit** returns to the parts, and scroll zoom moves toward the cursor (also in the
STEP viewer). Checked headlessly on a 48 × 24 in sheet with the Part 48 sample.

## UI text cleanup — October 26, 2026

Applied the user's rule across the whole UI: removed slogans, eyebrow and numbered
captions, page subtitles, explanatory paragraphs, disclaimers, duplicate team
branding, the context row and on-screen mouse/keyboard hints. Option and shortcut
explanations moved to tooltips; keyboard instructions remain for screen readers.
Success messages are shortened. Errors, validation banners, statuses, data and
remove-confirmation consequences are kept. See PROJECT-CONTEXT.md for the rule.

## 3D toolpath viewer — October 26, 2026

Replaces the 2D NC preview (user decision; see PROJECT-CONTEXT.md). Completed
jobs open **View toolpaths**: stock, frozen part placements, NC tool-centre paths
coloured by stage, playback with pause stops, line stepping, click-to-jump, a
G-code/tool/feed/XYZ readout and an estimated run time. Rapid limits default to
200 ipm X/Y and 100 ipm Z (Machine settings → Toolpath viewer timing). G53/G28
moves are gaps. Built in a cloud workspace and checked with automated tests plus
a headless-browser run (light/dark, phone width) on the supplied
`sheet-1-one-path-t2.nc` (34,194 segments, 4 sections, 2 pauses, about 22 min
estimated, no console errors). Desktop loading and playback are now checked as recorded above; comparison against
the router's actual run time remains pending. Not a collision or material-removal simulation.

## Optional one-path manufacturing — October 25, 2026

Implemented and deployed checkbox, default off, only eligible for complete single-
cutter BEAN profiles. Flag persists in saved machining/setup JSON and freezes new
output.combined='same-tool-pauses-v1'; older jobs unchanged. Mixed-tool jobs remain
split and cannot enable the mode. Runner capability prevents old runners claiming
these jobs. Individual files remain; same-tool file is an alternative, not an extra
program to run after them. Native post helper wraps a temporary compatible grblHAL
post; original stored CPS stays unchanged. Backend validates manifest/file/tool/
pause/home/restart policy before publishing all artifacts atomically.

Real desktop Fusion test 2e014449-3fe7-46c5-8c76-3692b2565d7e, "Part 48 - optional
one path pause test", completed with six outputs. Combined file
sheet-1-one-path-t2.nc has two M0s, one initial T2/M6 declaration, no G28 and no
in-program tool change. Readback verified G53 Z0 before post-Bore G53 X0 Y0;
ordinary pocket-to-outside pause retracts Z without XY park. Both resumes restore
G90/G21/G17/G94/G54, retract Z again, return pre-pause XY, S20000 M3 and G4 P2,
then separate raised XY positioning before descending for the next group.
All 115,801 cutting XY segments exactly match the three individual NC files.
No physical router movement/cutting was performed; machine-home/clearance and
sender pause/resume behavior still require an air test on the actual machine.

Typecheck, eleven JS check scripts, ten Python runner check scripts, local/desktop
builds and live option/combined-preview checks passed. Tests cover default off,
single-tool gate, old-runner refusal, artifact policy and modal-aware post hooks.
Installed BeanCAM.py/combined.py updated; installed private config and manifest
preserved; Fusion restarted under the user's existing authorization. Standalone
UI default remains off; the new check job explicitly opted in.

Material selection UI update, October 25: Create CAM and Machine settings use
native dropdowns for Polycarbonate / 6061 aluminum / 7075 aluminum. Legacy saved
material strings remain visible as a disabled existing option until a supported
material is chosen; existing stored files/jobs are not migrated or renamed.
Selection uses the same stock/material profile resolution as before.

## Material-specific pocket depth — October 25, 2026

Active profile revision 6 adds pocket operation materialStepdowns.polycarbonate=7.62
mm (0.30 in), retaining common/aluminum maximumStepdown=2.032 mm (0.08 in).
Schema validation, persistence and resolution support positive material-specific
pocket values; material-specific depths resolve into existing frozen runner
overrides. New UI fields use selected length units. Bore/outside and old jobs
are unchanged; zero stock/no finishing are retained. Existing PC feed remains
1900 mm/min; current 6061 feed remains 540 mm/min. These feeds were not changed
by the polycarbonate-depth request.

Full app tests, typecheck, local/desktop builds passed. Tests cover PC override,
aluminum fallback, invalid materials/depths, zero stock and frozen prior jobs.
Live profile POST/GET and resolution confirm PC=7.62 and 6061=2.032 mm. Live UI
shows PC=0.30 in. No new polycarbonate Fusion generation or physical machining
was run for this setting-only change. Runner code/config remain unchanged.

## Pocket depth and inch-default update — October 25, 2026

Active desktop profile revision 5: pocket-only maximumStepdown=2.032 mm (0.08 in),
540 mm/min cutting feed for the current 4 mm / 6061 profile, zero radial/axial
stock, pocket finishing disabled. Stepover/optimal load remains 1.25 mm unchanged.
Bore and outside-contour shared stepdown values remain unchanged. Existing jobs
keep frozen settings. Inch default and browser unit preference deployed for stock
and CAM-profile length inputs; these inputs convert to stored mm. Feed labels
remain mm/min; other metric reference/clearance/layout displays remain explicit.

Historical check job f5cea0f4-d121-4dad-af1d-f23069ed728d, named
"Part 48 - 0.08in pocket stepdown", completed. Pocket NC main levels are -2.032,
-4.064, -6.096 and -6.35 mm, with F540 cutting/F300 ramp. Extra moves about 0.203 mm
above the main levels remain for separate native-operation review; no claim that
every horizontal move is a full roughing pass. Typecheck, full app tests and
local/desktop builds pass. New regression checks pocket-only override, Adaptive,
zero stock and frozen older resolution. Live settings display 0.08 in correctly.

Consolidated October 25, 2026. This supersedes the
[archived chronological checkpoints](docs/archive/PROJECT-STATUS-through-2026-10-25.md).
Live-host facts below were checked during the October 25 app review; recheck
process IDs, addresses and settings before maintenance.

## Working and verified

- Independent Next.js/React/TypeScript app; SQLite persists original STEP,
  parsed meshes, setups, machine assets, frozen jobs and output files.
- STEP upload, real silhouette nesting, optional arrangement editor, mm/inch
  inputs, 4 mm default / maximum-diameter selection, reusable profiles/settings.
- Separate Create CAM, Queue, Completed setups, Saved Files and Settings screens;
  source 3D viewing, light/dark appearance and search.
- Fusion authenticated queue pickup, progress, cancellation/lease loss handling,
  exact placement/stock/WCS validation, supported BRep recognition, toolpaths,
  split posted files, run instructions and F3D export.
- Completed-job 3D toolpath viewer: stock/parts/paths, playback, pause stops, readout, time estimate.
- Checkbox-confirmed removal; active/dependent source protection. Only local-test
  deletion is enabled for all users; no shared login/admin roles yet.

## Verification evidence

Current desktop web verification covers twelve JavaScript scripts, TypeScript and
local/desktop builds. Ten Python runner checks passed at the preceding runner
checkpoint; the installed runner was unchanged by this web deployment. See
[verification commands](docs/OPERATIONS.md#verification).
Live browser checks covered nesting, units/cutters/materials, saving/searching,
settings, both themes, source viewing, 2D NC preview (since replaced by the 3D
toolpath viewer, checked headlessly) and confirmed removal.

Historical references: `5f15994e-76bc-4ba6-a1f4-186b1e671f9e` (4 mm default),
`3c06fcb9-33c7-486e-8b54-386c0515ae21` (inside-pocket correction), plus the
stepdown and one-path tests above. These identify evidence at test time, not
current database inventory. Users can remove generations. Earlier incorrect
external-clearing outputs are not approved merely because their job says complete.

## Limits and remaining work

Native exported F3D reopening/editability and physical machining remain unverified.
Success on Part 48 does not establish every pocket/counterbore, material, template,
platform or multi-part sheet. No stock-removal/collision simulation in the web app.

Recognition rejects unsupported open/stepped/island-bearing/sloped/curved pocket
geometry. A supported underside conical hole transition on Part 48 is associated
with its through Bore; this is not general countersink machining support.
Arbitrarily oriented plates and assemblies are outside the current runner scope.
Counterbores remain in intended scope, but general stepped-pocket machining is
not established by the through-feature Part 48 test. No explicit blind-Bore web
editor. Crash recovery restarts a job from the beginning; there is no mid-job resume.
No BeanParts integration, external part/revision IDs, shared login, host-role
checks, writeback, production storage adapter or production hosting deployment.

## Current test host

- App: http://10.0.0.222:3002 on the Mac desktop; Fusion runs on that desktop.
- SSH account/host: `adityameduri@10.0.0.222`; obtain credentials privately.
- App checkout: `/Users/adityameduri/Documents/ChatGPT/BeanCAM/app`.
- Installed add-in: `/Users/adityameduri/Documents/BeanCAM-Windows/BeanCAM`.
- Runner server URL on desktop: `http://127.0.0.1:3002`.
- Server was started/disowned from SSH after the review; page/workspace/processing
  returned HTTP 200. Local deletion flag persisted in ignored `.env.local`.

Do not replace data, `.env.local`, installed `config.json` or manifest during
source updates. Earlier notes saying SSH was blocked or pointing at 10.0.0.168 /
.185 or Windows as the active runner are superseded. Follow the
[operations guide](docs/OPERATIONS.md), not archived commands.

## Git and integration handoff

Private source repository: AudiMango/BeanCAM, branch main. This workspace has no
Git metadata; publication uses the connected GitHub API, existing branch history
and an expected-head check. Source, tests and handoff docs are published together.
Credentials, databases, CAD, generated outputs, dependency/build directories and
local reference checkouts remain excluded. Git does not back up the running
application's saved parts, imported machine assets or approved profile values.
New hosts must separately import/configure approved templates, post and tools.

Start at root README, then architecture, API/data, integration handoff, history and
operations. Archived blockers and addresses are historical. Integration belongs
to the separately assigned agent; shared login, production hosting, host-ID
mapping, writeback and durable storage migration remain unimplemented.
