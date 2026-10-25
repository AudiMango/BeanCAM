# BeanCAM project status
Updated October 25, 2026, using the latest user-provided desktop Fusion traceback and recorded local checks.

## Current outcome — October 25, 2026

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
