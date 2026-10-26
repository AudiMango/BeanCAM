> ARCHIVED RECORD: superseded October 25, 2026. Read the current root README
> and PROJECT-STATUS.md before acting. Older statements below may be incorrect today.

# BeanCAM project status

## App review — October 25, 2026

User accepted the 2D-only CAM viewer as the final preview scope. Removed stale
development/testing notices and redundant instructions; corrected settings copy
that incorrectly implied 6/5 mm was still the default. Kept actionable validation,
removal confirmation and the short material-removal limitation.

Fixed expired running jobs remaining active until a runner reconnects: processing
status now expires leases independently. Fixed partial STEP batches by parsing
before one atomic insertion, with empty/wrong-extension rejection. Saved setups
reject blank names and missing source references. Removal updates local state
before refresh and reports successful removal separately from refresh failure.
Source-only removal lookup no longer loads stored file BLOBs. Unsupported NC
macros/subprograms/additional axes/unreadable instructions now stop 2D preview.
Search shows explicit empty results for STEP and failed/cancelled jobs.

Verification: full app tests, nine runner checks, TypeScript, local and desktop
production builds pass. Separate real-STEP upload regression passes using temp
storage: failed mixed batches leave no files and retry succeeds. Existing Part 48
NC parses with the stricter checks. Live browser verified Part 48 selection/nesting,
unit and cutter-strategy switching, save/search/reopen, settings sections, both
themes, source STEP Top/Fit, 2D file switching/travel/zoom/fit and confirmation
cancel/reset/removal. A fresh real Fusion job (4b9c88c7-505c-43b6-8b7b-a3a2a8f1de34)
completed with 4 mm T2, F3D, three NC files and run-order JSON. All five downloads
were nonempty and all three NC files parsed and previewed. Removed only this
review's temporary setup/generation/outputs through the checkbox UI afterward.
Original three STEP files and six completed generations remain. HTTP page,
workspace and processing endpoints return 200. Native F3D reopen and physical
machining were not verified by this app review. Desktop server restarted/disowned;
local deletion flag persisted. No Fusion source or private configuration changed.

Run the optional real-CAD upload regression from app/ with
`node scripts/test-upload.cjs`; it requires the ignored local 4001 STEP fixture.

October 25 removal update: user approved removal by everyone on the local test app
as an exception to the future admin-only policy. Remove opens a modal requiring
an unchecked confirmation checkbox before final permanent removal. Generations
remove their NC/F3D/other outputs together; saved setup removal preserves files.
STEP removal blocks saved-setup and queued/running generation dependencies.
Completed jobs retain frozen geometry. No automatic cleanup. Local access is
explicitly enabled server-side with BEANCAM_LOCAL_DELETE=true; otherwise the
removal endpoint requires BEANCAM_ADMIN_KEY. Shared-host admin integration remains
future work. Existing user files were not deleted during verification.
Updated October 25, 2026, using the latest user-provided desktop Fusion traceback and recorded local checks.

## Current outcome — October 25, 2026

CAM preview v1 implemented and deployed on desktop port 3002. Completed jobs and
the current completed-generation card offer Preview CAM. The lazy-loaded native
dialog draws posted NC tool-centre paths over frozen snapshot part silhouettes
and stock, selects one NC file/sheet at a time, toggles rapid/above-stock travel,
supports +/- zoom, drag pan, Fit (parts/cutting) and Fit sheet. No playback,
stock removal, collision verification or machine-control capability is claimed.

Read-only /api/preview returns only completed jobs' frozen layout plus NC file
metadata. NC comes from the existing artifact download route; old completed jobs
work without regeneration. Parser normalizes inch/mm, absolute/incremental
coordinates, linear and CW/CCW arcs (IJK/R, full circles, absolute/incremental
centers, XY/XZ/YZ planes projected top-down). Machine/home moves are hidden with
a notice. Unsupported offsets, compensation, cycles/commands stop preview with
an explicit error. No file is executed. Limits bound parser output/arc segments.

All application tests and local/desktop production builds pass. New parser/API
tests cover unit/modal/arc regressions, home/machine filtering and completed-only
access. Real Part 48 posted files parse (Bore 16,238 segments, 4 mm pockets
262,318, outside 2,032). Live browser visually verified all three against frozen
geometry, rapid toggle, zoom, drag pan, both fit modes and close/reopen. App
restarted and disowned from SSH shell after it stopped between turns; currently
responds HTTP 200. Saved job files/config and Fusion add-in are unchanged by v1.

20:04 UTC cutter strategies deployed and tested on desktop: Create CAM now has
'Minimize tool changes (4 mm)' (default) and 'Use maximum cutter diameter'.
Default freezes only 4 mm candidates for every BEAN operation. Maximum uses
the existing 4 mm Bore / 6-to-5 mm aluminum non-bore rules; PC stays 4 mm.
Strategy affects nesting clearances, is validated, stored with stock in saved
setups/reusable settings and frozen in new profiles. Existing jobs unchanged.

Typecheck, all application tests and local/desktop production builds passed.
Live browser verified default, maximum and switching back. Submitted Part 48
via Create CAM: job 5f15994e-76bc-4ba6-a1f4-186b1e671f9e completed, all operations
with the existing 4 mm tool T2. Five outputs: F3D, Bore T2, pocket roughing T2,
outside contour T2, run-order JSON. All nine pockets and outside processed.
Browser confirms Complete and the new selector beside stock inputs. F3D reopen
and full machining simulation remain unverified.

19:50 UTC pocket containment correction supersedes the 19:38 completion claim:
user's NC preview exposed outside-stock clearing in the previous Adaptive files.
Those earlier files are incorrect for the requested internal-pocket workflow,
despite valid Fusion toolpath status. They remain preserved but must not be used.
Cause: explicit edge chains did not explicitly choose the inside machining side;
Fusion treated closed through-pockets as bosses and cleared around them.

Through Adaptive now projects the exact BRep edges into a hidden native sketch,
requires one closed profile, selects OnlyOutsideLoops with AlwaysInsideSideType,
disables useStockContours and verifies inside selection on readback. Uses the
Autodesk through-pocket API pattern without requiring its recognition extension.
Through pocket finishing chains (when enabled later) are reversed for internal
side; finishing remains off and that path has not been live verified.

Desktop job 3c06fcb9-33c7-486e-8b54-386c0515ae21, named
'Part 48 - INSIDE pocket correction', completed with six saved outputs. Modal NC
cutting-point audit (feed/arc endpoints at Z<0, excluding machine-coordinate/home
moves) shows T4 pocket XY=85.220..101.409 / 56.451..72.581 mm; T3 pockets combined
XY=13.340..110.485 / 13.326..86.741 mm. Earlier files spanned approx -1..611 mm.
T3 is now 667,757 bytes; T4 is 25,317 bytes. New pocket file IDs:
T3 6f6a5f07-426a-4aa3-8232-9a97e4be1c24;
T4 3f04408e-8572-460a-bed0-3ed2233f62b2.
All nine runner checks pass with explicit inside/stock-control assertions.
Native F3D reopening, full simulation and physical cutting remain unverified.

19:38 UTC first complete Part 48 desktop generation: job 810e3239-edbc-4926-9d15-
e2574d55f072 is complete. Recognized nine through pockets/cutouts and one outside
loop; Bore assignment and all generated toolpaths passed Fusion validation.
Persisted six nonempty outputs: editable sheet-1.f3d (1,201,239 bytes), Bore T2,
pocket roughing T3 (eight features, 5 mm), pocket roughing T4 (one feature, 6 mm),
outside contour T4 and run-order JSON. Manifest places screw installation after
Bore and outside contour last. All NC groups reach Z=-6.35 mm. Pocket finishing
is disabled. F3D reopening, simulation and physical machining remain unverified.

Fixes exercised in this run:
- Rejected face was an underside Cone at Z=0..3.068 mm connected to a small
  vertical through throat. Recognize that bounded Bore transition and exclude its
  opening from pocket candidates; retain rejection of unsupported cones/tapers.
  Only straight through Bore is machined; no countersink/conical operation added.
- Nine lightening/circular through cutouts recognized using exact bottom loops.
- Automatic outside selection uses each plate's single bottom outer loop with
  full-height wall checks and explicit full-stock depth.
- Closed chains explicitly set isOpen=false. Fresh CAM selection readback may
  prefix occurrence paths with CAM Component/Unsaved; compare same body/edge IDs
  and instance-path suffix, rejecting missing/extra/different-instance edges.
- Native opposite-sign offset failure no longer prevents testing the desired
  sign. If no valid offset establishes fit, retain explicit geometry review.
- Use BeanCAM_ operation names with child separators normalized to underscores,
  and avoid redundant name assignment. Earlier operation.name setter triggered
  a native modal CAM error; the new names/import path completed in Fusion.

All nine runner checks pass, including cone/through-throat classification,
blind-throat rejection, CAM proxy identity, outside recognition and signed-offset
regressions. Updated modules are in both desktop source and installed add-in;
private configuration, manifest and permanent saved files preserved.

19:23 UTC repeated-job stall diagnosed and cleared: remote macOS `sample` showed
Fusion's main thread inside TextCmdAutoSaveShowCrashRecoveryDialog /
NotifyAutoSaveFilesCmd / QDialog::exec, blocking custom-event delivery. This was
a real modal recovery dialog, not evidence of an event-registration or empty-
workspace defect. Blank-workspace/autoTerminate experiments were removed after
an idle-gap test disproved them. Stopped Fusion, moved the account CrashRecovery
directory (one old Untitled backup and index) to the recoverable desktop folder
~/Documents/BeanCAM-Recovery-Backup/20261025-152143, recreated an empty recovery
folder and reopened Fusion. No saved CAD, app database, uploads or outputs deleted.

Verified job 159358a4 submitted after startup idle, then job 7f520e5b submitted
after first-job cleanup and another idle gap, both enter the handler and reach
geometry recognition in the same Fusion process without restarts. Both stop at
the known unsupported-geometry review. All nine runner tests pass. Through Bore,
no-finishing recipe and automatic selection flags remain configured. Full CAM
generation remains unverified. Recovery backup is retained; future force-kills
can recreate recovery prompts, so prefer normal quit when possible and diagnose
main-thread modal waits before repeated restarts.

19:15 UTC initial no-finishing configuration/test: user authorized disabling pocket
finishing. Saved/selected bean-plate-initial-test (profiles revision 3), mapped
Bore=0, Adaptive=1, optional pocket finishing=2, outside contour=3. Kept all tools
and values; moved complete imported tools ahead of incomplete draft so diameter
lookup uses actual library tools. Current numbering remains imported 4 mm T2,
5 mm T3, 6 mm T4. Existing 6061 cutting profiles used; no finishing values invented.
Snapshots omit pocket finishing and use zero roughing radial stock.

Found desktop cam-profiles.ts was older and omitted geometrySelection/boreMaxDiameter.
Installed current module, built successfully, restarted app on port 3002. Retried
Part 48 as job 99bc392b with Fusion started after queuing. Handler/import/WCS passed;
automatic pocket recognition now executes but rejects nonplanar/nonvertical wall
geometry with 'Only planar faces and vertical cylindrical walls are supported;
review chamfers, tapers or curved floors'. This is the latest live blocker. No
successful complete CAM output. Need inspect affected faces/geometry before
extending recognition. No further user-supplied cutting data needed for this 6061
test with finishing disabled. App data/config/installed manifest preserved.

19:08 UTC desktop job 0a56aea9 (Part 48.step, 6061, 6.35 mm) entered the new
uniquely registered event handler. Import, placement, stock/WCS and through-Bore
assignment passed; toolpaths generated and validation rejected Adaptive Roughing1,
Contour2 and Contour3 (2) for missing valid toolpaths/geometry selection. Bore was
not among invalid operations. No NC/F3D generated successfully.
Live settings have machining.profile='' and profiles.templates=[] (revision 2),
so this job used the template-only path, bypassing automatic pocket/outside
selection. Imported tool/material profiles exist; one extra draft 4 mm tool has
incomplete geometry and is first in tools. Mapping/selecting a BEAN recipe requires
using the complete library tools, and configuring finishing values or explicitly
disabling finishing. Do not invent missing cutting values. Earlier stale saved
recipe notes no longer describe current desktop profiles.

The installed runner now retains/verifies event registration with a unique ID,
retries unstarted dispatches and fails clearly after 60 seconds. All nine runner
checks pass, including retries/timeout and stale-event handling. Actual latest
handler entry confirms dispatch for this run; intermittent startup behavior still
needs observation.

Latest follow-up: user clarified Bore is through by default unless explicitly
specified. Recognizer now uses full stock depth for shorter cylinder segments,
checks body/stock alignment, and explicitly sets Bore top/bottom heights. All nine
runner checks pass. Installed bore module via SCP and restarted Fusion; live
toolpaths remain unverified because task events are intermittently not entering
the handler. A claimed job's old Importing geometry stage was misleading.
Changed claim stage to Waiting for Fusion task handler; runner also reports that
stage before dispatch. Real import stages are reported from the executing handler.
Typecheck, API tests and nine runner checks pass; desktop app build passed.

18:58 UTC live follow-up: fixed a cancelled/unstarted task retaining BUSY forever
while heartbeat still showed online. Lease-loss now releases unstarted tasks;
executing handlers retain ownership until cleanup. Retain the CustomEvent object
and tag events with job IDs to ignore stale callbacks. Fusion returned False from
fireCustomEvent but still delivered the event: do not interpret False as a failed
dispatch. An initial patch did so and failed job 97cae493; corrected and redeployed
BeanCAM.py via SCP, then restarted Fusion. All nine runner checks pass, including
cancel/stale-event regressions. Private config and manifest were preserved.

Retried that same saved setup through the generation API as job f109701e.
It was claimed and executed, so queue pickup is restored. It failed Bore review
at 18:58:14 UTC: two 5.105 mm cylinders span Z=3.068..6.350 mm while both bodies
and stock span 0..6.350 mm. This is a shorter cylinder, not stock/body thickness
mismatch. Topology below Z=3.068 remains to inspect; do not assume blind versus
stepped. Full CAM is still unverified. This supersedes the generic 5.004 mm
diagnostic below for this particular new setup.

Latest real desktop Fusion retry passed STEP import, placement and stock/WCS checks
and reached Bore recognition. It failed with repeated **Blind or stepped bore
5.004 mm needs depth/access review** messages. This supersedes the earlier
PointContainment enum error: that correction is now exercised successfully in
Fusion. It does not prove toolpath generation has started on this retry.

The recognizer currently requires cylindrical through-hole faces to span from
Z=0 to stock thickness. The reported condition is a review diagnostic, not proof
that the actual CAD holes are blind. Inspect each affected face's placed Z bounds,
the part thickness and stock thickness, and actual hole topology before changing
recognition or machining depth. Do not bypass the check or assume stock and part
thickness match. No full successful CAM generation, NC post or editable F3D
round-trip has been verified.

## Current test host and connection

- BeanCAM runs on the Mac desktop at http://10.0.0.222:3002.
- SSH target: adityameduri@10.0.0.222. The user runs terminal commands from the laptop;
  direct SSH from this assistant session is blocked.
- Desktop app checkout: /Users/adityameduri/Documents/ChatGPT/BeanCAM/app.
- Fusion's active add-in: /Users/adityameduri/Documents/BeanCAM-Windows/BeanCAM.
- Runner uses the desktop's local server, http://127.0.0.1:3002. An obsolete
  10.0.0.168 address and mismatched key were corrected using the working app config.
- Fusion startup flag was restored after an earlier manifest copy disabled it.
  Future source updates must preserve config.json and the installed manifest.
- User verified updated BeanCAM.py logging markers in the installed copy. The
  newest traceback confirms the newer handler is executing generation.

## Recent changes and verification

- LAN HTTP UUID fallback was applied to the desktop's arrangement editor and
  nesting code. Desktop build passed after patch backups were moved outside app/,
  where TypeScript would otherwise compile their incomplete source trees.
- Queue cards now have bottom progress bars in the development source, with
  sheet/part/stage details, elapsed runtime, stale-heartbeat feedback and real
  Fusion completed-operation counts during toolpath generation. Other phases
  use indeterminate activity; queued bars stay empty. Desktop UI deployment is
  not confirmed by the latest user report.
- Dedicated BeanCAM-runner.log beside the installed add-in records claim, event
  handoff, task entry, stage acknowledgements and errors with credential redaction.
- Successful and failed task documents now close automatically in the source;
  manually opened documents remain untouched. keepFailedDocuments=true retains
  failed task documents for debugging. Latest installed handler includes cleanup;
  live tab-close behavior has not been separately confirmed.
- Application tests, all nine Python runner checks and production build passed
  for the progress update. Additional logging/redaction and enum regression
  checks passed locally. These checks do not establish real machining success.
- Actual template, grblHAL post and team tool-library assets were prepared for
  desktop import. Desktop import/profile mapping completion remains unverified.

## Immediate next steps

Desktop restart completed October 25 at 18:54 UTC: user explicitly authorized
discarding unsaved Fusion documents and future close/reopen without save prompts.
Force-closed the old Fusion process and relaunched the installed application via
SSH. New process 29620 started; installed runner logged startup/polling at
18:54:06 UTC. Processing API confirms online=true and connectionOnly=false.
Diagnostic patch is loaded after restart; no retry job has yet been submitted.

SSH follow-up October 25: password-authenticated SSH now works. Installed the
diagnostic bore_recognition.py into the active desktop add-in using SCP; SHA256
matches local source. Original source backed up beside it. Config/manifest hashes
are unchanged. No queued/running jobs were present. Normal AppleScript Quit
returned User canceled (-128); Fusion remains running, and remote System Events
inspection was denied (-1743). Restart and a diagnostic retry remain pending.
Do not force-close unsaved Fusion documents.

Local diagnostic patch prepared October 25: Bore depth-review errors now include
body index, XY center, cylinder/body Z bounds, body thickness, stock thickness,
face IDs and whether the cylinder spans the body bounds. The recognition gate
and machining depth are unchanged. Regression fixtures distinguish stock/body
thickness mismatch from a shorter cylindrical face; all nine runner checks pass.
Desktop installation and actual geometry diagnosis remain pending: SSH reached
10.0.0.222 but BatchMode authentication was rejected in this session. Copy only
bore_recognition.py into the installed add-in, preserving config and manifest,
then restart the add-in and collect the next runner error/log.

1. Diagnose the 5.004 mm face Z extents and actual part/stock thickness. Determine
   whether these are through holes, blind holes or stepped holes before extending
   the initial through-bore recognizer.
2. Confirm desktop operation-profile mapping and selection, with approved
   cutting values. Pocket finishing can be disabled for an initial test; otherwise
   its separate material settings must be configured.
3. Confirm progress-card deployment and collect the dedicated runner log on retry.
4. Implement automatic outside-contour selection, which remains unresolved for
   the uploaded empty-selection source template.
5. Verify a complete real job, split NC outputs, screw-installation run order and
   reopened editable F3D. No physical machining validation is claimed.

Earlier sections below are historical checkpoints; the current outcome above
supersedes their deployment addresses, installation pending notes and prior blockers.

## Implemented locally
- BeanParts-style light/dark appearance, row hover, static isometric part thumbnails and interactive STEP viewing.
- STEP upload and quantities, stock inputs, actual-silhouette layout previews, rotation-aware heuristic nesting and manual arrangement editing.
- Persistent source files, saved setups, separate Queue and Completed setups views, included part names/numbers and quantities, automatic pickup when a compatible Fusion runner is available.
- Editable tool profiles, tool/material cutting profiles and operation templates. Missing cutting settings remain unset.
- Imported team tool library; editable numbering currently 4 mm = T1, 5 mm = T2, 6 mm = T3.
- grblHAL CPS imported and selected as the default post. Actual posted output remains unverified.
- Fusion runner with authentication, connection-only mode, progress reporting, frozen placements, stock checks, profile patching, split-output code and feature-fit code. Feature-fit adapter code exists, but automatic selection of new-part CAD geometry is incomplete.

## Agreed machining behavior
- Bores: Fusion Bore, 4 mm.
- Pockets: 2D Adaptive Clearing with radial stock, followed by 2D Contour wall finishing.
- Internal through-cutouts and through-pockets: Adaptive Clearing followed by a finishing Contour. This supersedes the earlier adaptive-only rule.
- Outside profiles: 2D Contour, last.
- 6061/7075 non-bore features: prefer 6 mm, then 5 mm if 6 mm will not fit. Polycarbonate: only 4 mm throughout.
- Toe clamps hold stock; wood screws through machined holes secure parts to the wasteboard. No extra clamp allowance, tabs or onion skin.
- Intended output: numbered NC files split by operation/tool/sheet, a screw-installation stop after all bore files, one editable F3D per sheet and run-order instructions.

## Uploaded Fusion template
V1perations.f3dhsm-template contains:
1. Bore1 — Bore.
2. 2D Adaptive Roughing1 — pocket roughing / adaptive clearing.
3. 2D Contour2 — pocket wall finishing (user-confirmed).
4. 2D Contour3 — outside contour (user-confirmed).

Last inspected machine settings selected this base template and grblHAL, but no app operation profile. The saved draft recipe had no base/source mapping and still contained the superseded internal-contour stage. Its radial allowance was 0.1 mm; separate material finishing values were absent. Recheck current settings on the original Mac before editing.

## Historical live test findings and fixes
- Initial Windows jobs failed the stock/WCS readback.
- Runner now reapplies the exact solid stock on the created setup.
- On the tested Windows Fusion build, CAM WCS matrix translations matched millimeters, while Design BRep bounds used centimeters. The validator was updated accordingly; wrong-origin/rotation/nonfinite-value checks remain.
- Runner previously replaced the STEP occurrence transform. It now composes the layout transform with the imported transform and validates precise CAD bounds before and after placement.
- Latest inspected failed run, October 24 at 19:56:25 UTC, passed the updated origin and placement checks and failed during toolpath generation.
- User reported Bore: no machinable faces found / misaligned axes / bad tool orientation. User had also reported a low part position before the latest placement fix; visual confirmation after that fix is still needed.
- Uploaded Adaptive and Contour XML contains empty chain selections. Importing the template does not automatically assign geometry to new STEP parts. This is a remaining implementation gap, not something the template alone resolves.
- Last inspected queue had two waiting jobs and a stale Windows runner heartbeat. This is historical state; recheck before starting a replacement runner.

## Next implementation and verification
1. Map and select the saved BEAN operation profile: Bore, Adaptive, pocket finishing and outside contour. Configure finishing values, or disable the optional finishing pass for an initial test.
2. Implement automatic outside-boundary selection. Pockets and through-cutouts now have an initial recognizer; unsupported open/stepped/island-bearing or curved geometry requires review.
3. Update runner 0.4 on the Fusion computer through the available SSH connection, preserve its private configuration, and review queued jobs before processing. Verify the Mac desktop's current app URL first; http://10.0.0.185:3002 is the previously observed address, not a newly verified desktop address.
4. Run a real part and inspect Bore recognition, pocket/cutout boundaries, exact depths, 6-to-5 cutter choice and optional finishing. The approved Bore cutoff is 7.5 mm inclusive with the 4 mm cutter.
5. Verify separate NC files, screw-installation instructions and reopened editable F3D. No complete live CAM or physical machining validation has occurred.

## Validation evidence
Earlier application API/layout/profile/recipe tests and production builds passed at their recorded checkpoints. Latest runner checks passed placement math for 42 axis/layout combinations, 126 imported transform compositions, stock/WCS unit regressions, and connection-only behavior. These are automated checks, not proof of successful live machining.

## Architecture and retention
Develop BeanCAM independently now. Future hierarchy: Bean Tools → BeanParts → BeanCAM module, with shared authentication, part/stock records and manufacturing history. Fusion remains a separate backend service. No BeanParts code was modified for this standalone work. Uploaded CAD and generated artifacts are permanent unless an admin deletes them.

## Source synchronization checkpoint
Repository: https://github.com/AudiMango/BeanCAM (private).

This checkpoint accompanies the full standalone app source snapshot from the original Mac: app sources and lockfile, Fusion add-in and installer/configuration helpers, automated checks, project context and UI reference. Reference-checkout modifications are preserved as patches with their upstream commit IDs.

App tests, seven Python runner checks and the production build passed on October 24. No additional real Fusion job was submitted during source synchronization.

Private config.json, environment credentials, SQLite databases, user STEP files, generated NC/F3D, package output, dependencies and build directories are excluded. The existing local files and queue are preserved. No application restart or deployment is part of this source synchronization.

The runner package supports macOS as well as Windows. Review waiting jobs before restarting a processing runner.

## Latest implementation checkpoint
The replacement Mac has since connected and run jobs; latest inspected generation reached toolpaths and failed with missing selections. LAN layout preview now works after the UUID fix.

First-stage Bore recognition is now implemented for complete vertical cylindrical through-holes above 4 mm through 7.5 mm inclusive. It validates the 4 mm tool/reach, excludes bosses/partial cylinders, supports split cylindrical faces and assigns explicit faces to the imported Bore operation. Smaller/blind/stepped bores require review in this initial implementation. SDK-shaped recognition tests pass; real Fusion recognition/toolpath verification is pending. Pockets and contours still need automatic selection, so a full generation can still fail after this update. The runner now reports the names and errors of failing operations.



## Current pocket-recognition checkpoint
Closed blind pockets and through-cutouts now have automatic BRep selection in new BEAN operation-profile jobs. Matching roughing and optional finishing use exact boundaries, CAD depth and the configured 6/5 or polycarbonate 4 mm candidates. Circular openings through 7.5 mm remain with Bore. New recipes use four stages, retaining legacy stage support for old snapshots. Runner 0.4 advertises plate-recognition-v1; old runners cannot claim these jobs.

Open/stepped/island-bearing pockets and unsupported sloped/curved geometry explicitly need review. Bore recognition currently supports simple through holes. Automatic outside selection and native Fusion verification remain pending; no complete CAM output is claimed. The saved local BEAN recipe still needs base/source mapping and selection, with finishing values unset.

The finishing-pass checkbox has now been applied to the original Mac checkout. Tests cover persistence, old-job immutability and zero radial stock when finishing is disabled. All application and nine Python runner checks pass. A fresh isolated-host HTTP smoke test passed in the cloud workspace. The Mac build/start checkpoint follows in the conversation; no user data has been migrated.

For a fresh local host: install Node.js 24+, then run npm install, npm run setup:runner, npm run build and npm run start:lan from app/. Reconfigure a remote Fusion runner to point at that host and review queued jobs before enabling processing.

The original Mac has now built and started the updated application. HTTP checks passed for the page, workspace and processing APIs; saved data remains present. Current LAN test address: http://10.0.0.185:3002 (replaces the earlier address). Native Fusion verification remains pending.

Removal deployment verification (October 25): desktop build passed and server
restarted with local deletion enabled (also persisted in ignored .env.local).
Live browser confirmed output file list, unchecked/disabled final button,
checked/enabled button and Cancel. No existing records were removed. A missing-ID
request confirmed the local access path reaches lookup (404) without an admin key.
All application tests, TypeScript and final local/desktop production builds passed.
Deletion tests use a separate temporary database and cover permission, confirmation,
active jobs, source dependencies, atomic artifact removal and preserved originals.
