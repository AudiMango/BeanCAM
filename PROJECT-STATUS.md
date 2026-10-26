# BeanCAM status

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
editor, crash resume or automatic retry of failed jobs.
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
