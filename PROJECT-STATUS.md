# BeanCAM project status
Updated October 24, 2026. Source and automated checks were inspected on the original development Mac for this checkpoint.

## Current outcome
Standalone preparation and queue UI are implemented locally. Windows-to-Mac Fusion connectivity was verified, and live jobs reached toolpath generation. No successful complete CAM generation, NC postprocessing, or editable F3D round-trip has been verified.

Testing has moved from the Windows machine to a separate Mac with Fusion. The replacement Mac has connected and accepted jobs. The original Mac hosts BeanCAM on port 3002.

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

## Live test findings and fixes
- Initial Windows jobs failed the stock/WCS readback.
- Runner now reapplies the exact solid stock on the created setup.
- On the tested Windows Fusion build, CAM WCS matrix translations matched millimeters, while Design BRep bounds used centimeters. The validator was updated accordingly; wrong-origin/rotation/nonfinite-value checks remain.
- Runner previously replaced the STEP occurrence transform. It now composes the layout transform with the imported transform and validates precise CAD bounds before and after placement.
- Latest inspected failed run, October 24 at 19:56:25 UTC, passed the updated origin and placement checks and failed during toolpath generation.
- User reported Bore: no machinable faces found / misaligned axes / bad tool orientation. User had also reported a low part position before the latest placement fix; visual confirmation after that fix is still needed.
- Uploaded Adaptive and Contour XML contains empty chain selections. Importing the template does not automatically assign geometry to new STEP parts. This is a remaining implementation gap, not something the template alone resolves.
- Last inspected queue had two waiting jobs and a stale Windows runner heartbeat. This is historical state; recheck before starting a replacement runner.

## Next implementation and verification
1. Install the runner on the replacement Mac in connection-only mode, confirm access to the host, and review waiting jobs before enabling processing.
2. Implement automatic CAD selection: cylindrical hole walls for Bore, pocket floors/boundaries for roughing and wall finishing, internal through-cutouts for adaptive-only clearing, and outside boundaries for the final contour.
3. Apply the confirmed inclusive 7.5 mm Bore cutoff with the 4 mm cutter. Larger openings use Adaptive plus finishing; too-small holes require review.
4. Migrate the app recipe so internal cutouts and through-pockets get Adaptive plus a finishing Contour, as clarified by the user.
5. Finish base/source mapping and separate finishing profiles. Preserve existing user cutting settings.
6. Run one real part end to end, inspect actual geometry coverage, Z placement and tool axes, confirm 6-to-5 fitting behavior, inspect split NC and reopen editable F3D. No physical machining validation has occurred.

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
