> ARCHIVED RECORD: superseded October 25, 2026. Read the current root README
> and PROJECT-STATUS.md before acting. Older statements below may be incorrect today.

# BeanCAM

Latest recognition checkpoint: BEAN operation profiles now freeze automatic closed
pocket/through-cutout selection, a 7.5 mm Bore cutoff and optional wall finishing.
Blind floors use their actual CAD depth; through-cutouts use the stock depth.
Open, stepped, island-bearing, sloped and curved-floor pockets require review in
this first version. Native Fusion selection/toolpath validation is still pending.
Outside profiles still require a resolved source selection. Template-only jobs
retain their previous workflow; use a mapped BEAN operation profile for recognition.

For LAN testing on another host, use Node.js 24+, `npm install`, `npm run build`,
then `npm run start:lan` from app/. Run `npm run setup:runner` for a fresh matching
local credential pair. Keep the server terminal open. Existing saved data is in
the original host's ignored data/ directory and is not transferred by Git.

Current checkpoint: [../PROJECT-STATUS.md](../PROJECT-STATUS.md). Windows Fusion
connectivity and toolpath-generation attempts have been tested; successful CAM
output is still blocked by incomplete automatic geometry selection. Testing is
moving to a separate Mac. The latest agreed internal-cutout policy is Adaptive
Clearing only; migration of the older internal-contour recipe below is pending.

Separate Next.js 15 / React 19 / TypeScript app using the BEANParts approach. Light mode, SQLite persistence, loopback-only local development. Requires Node.js 24+.

## Run

```sh
npm install
npm run dev
```

Open http://127.0.0.1:3002. Production: `npm start` (runs `prepare:local` then starts Next). Type checking: `npm run typecheck`.

## Implemented

- Real STEP parsing using an isolated Open Cascade worker with timeout and geometry limits.
- STEP bytes and triangle meshes stored in SQLite under ignored data/.
- Real projected geometry previews and measured dimensions in millimeters.
- Parts and quantities → stock size → Create CAM, automatically nesting and queuing Fusion generation.
- Shape nesting with permitted rotation search, extra sheets, cutter/operation-dependent clearance, and thickness checks.
- Optional arrangement editor: dragging, coordinate inputs, rotation, sheet assignment, unplaced copies, snapping, keyboard nudging, and undo/redo.
- Reusable machine settings and persistent empty-sheet counts.
- API for permanent saved setup snapshots and reopening them.

The first geometry orientation uses the two largest model-space bounding-box axes. Arbitrarily oriented plates need explicit orientation support before CAM. Nesting uses conservative raster silhouettes of the projected STEP triangles; concave parts can interlock. Enclosed holes are reserved so parts cannot nest inside cutouts. The grid is at least 1 mm and automatically coarsens for large sheets. Clearance uses a square conservative buffer; placement search is bounded and heuristic, not a guarantee of optimal packing. Example stock and spacing are illustrative inputs, not validated machining presets.

## Generation workflow

Machining accepts versioned uploads of CAM templates and post processors. Saved
setups retain their selected asset IDs. Review submits a frozen setup to the local
SQLite queue; the UI polls runner availability, progress, failures and downloads.
Jobs can wait while Fusion is offline. Each claim has a token and expiring lease.
Cancellation and expired claims reject later completion. Required per-sheet F3D
and NC artifacts publish together in a database transaction.

Run `npm run setup:runner` to create matching local credentials, then follow
[fusion/README.md](fusion/README.md) to add the add-in to Fusion. No automatic
installation or machining preset selection occurs.

## Verification and remaining work

`npm run typecheck` and a clean production build pass. `npm test` exercises the real route handlers against an
isolated temporary SQLite database: shape layout validation, reusable machine defaults, angled placements, saved setup round-trip,
configuration uploads, submission, runner authentication, exclusive claims,
heartbeats, artifact requirements/downloads, cancellation and lease expiry. Test
files are explicit API fixtures, not simulated machining results in the user app.

All three real STEP files were imported in the earlier browser session. Browser
save/reopen and the newly connected generation UI still need a live browser check;
this execution environment rejects listening on 127.0.0.1:3002 with EPERM.

Fusion runner code covers import, placement, exact solid stock, WCS read-back
checks, template toolpaths and export. Live Windows attempts reached toolpath
generation but failed with unresolved geometry selections. Real
CAM generation, feature coverage and reopening editable F3D archives remain
unverified. A tested template and post are required; defaults are not approved.
See fusion/README.md for specific remaining runner limits.

## Arrangement verification

`npm test` includes concave interlocking, automatic rotation to fit, tool/operation
clearance, enclosed-cutout exclusion, mixed-shape layouts with 45° rotations,
multiple sheets, and history behavior. `python3 scripts/test-fusion-placement.py`
checks 42 source-axis/rotation combinations against the runner's actual pure
placement math. These do not substitute for an executed Fusion test.

For local test CAD already loaded in data/, `node scripts/test-real-layout.cjs`
verifies three copies of each part without writing to the application database.
4001, 4004-R1 and 4005 all pass on separate stock thicknesses.

The optional editor now uses lower-left X/Y coordinates matching the runner.
Normal Create CAM automatically replaces the arrangement; to submit a manually
reviewed layout unchanged, use Generate using this reviewed layout in Results.
Tools/clearance inputs must match the chosen Fusion template; extracting cutter
and lead settings automatically from the template is not implemented. Machine
settings are configured once and can be saved for reuse on app restart.

BEANParts integration remains future work. BeanCAM runs independently with no
BEANParts service, login, database or stock connection required for local testing.

Real team CAD and databases remain ignored and must never be committed. Test
inputs: 4001, 4004-R1 and 4005 (not 4005B). Website/Runner are reference checkouts.

## Editable CAM profiles

Settings → CAM profiles has Tools, Material profiles, and Operation templates.
Copy the imported 4/5/6 mm flat end mills into app-owned profiles or add a mill.
Edit geometry, numbering, and separate Polycarbonate/6061/7075 cutting profiles.
Explicitly named imported presets are copied; missing materials/values stay unset.
Saving an incomplete draft is allowed; generation requires complete values.
Profiles persist in SQLite with revision checks to prevent overwriting another
window's edits. Original library assets are unchanged.

Upload a base Fusion template, then add an operation template. Choose source
milling operations, assign tools, reorder/remove/duplicate operations, and override
available radial/axial stock allowances and maximum stepdown/stepover. Choose the
saved template under Machine settings → Use operation template, then save reusable
machine settings. The stock material chooses each assigned tool's material profile.
Geometry selection, tabs, workholding, heights and other untouched rules still
come from the base Fusion operation. They are not currently web-editable.

Each generation freezes resolved tools, material values, operation order and
overrides. Subsequent profile edits do not change queued jobs. Cutter diameter and
explicit radial allowance feed conservative layout spacing; configure extra outside
lead reach to match the base template. All assigned tools reserve outside clearance
conservatively, including internal milling operations.

The updated runner patches a temporary XML template using explicit mm/rpm/mm/min
expressions and embedded tools before applying it. It does not require profiles in
Fusion's local tool library. Only runners advertising `cam-profiles-v1` claim these
jobs. Existing template-only jobs continue working. Current app overrides target
flat end mills and contour2d/bore/adaptive2d source strategies; drills,
arbitrary cutter types and holder editing are not included. This wiring has pure
XML/API tests but still requires a real Fusion toolpath/post/archive test.

`npm test` includes isolated profile persistence, conflict, validation, immutable
snapshot and runner capability tests. `python3 scripts/test-fusion-profiles.py`
checks actual base-template XML conversion. The reference test fixture is from
AutoCAM-FRC/Runner; its MIT license is retained in scripts/fixtures/AutoCAM-LICENSE.

## BEAN plate recipe and split outputs

Settings → CAM profiles → Operation templates includes a saved BEAN plate recipe
draft. Run `node scripts/seed-plate-recipe.cjs` once on an existing local database
to add it without replacing tools or templates. Map stages to suitable source
operations from an uploaded Fusion template: Bore → Adaptive roughing → Contour
pocket-wall finishing → internal Contour → outside Contour. 2D Pocket is rejected
at generation. Roughing radial stock remains unset until configured. Wall finishing
has separate cutting fields under each tool/material profile.

Aluminum uses 4 mm for bores and ordered 6/5 mm candidates elsewhere. Polycarbonate
uses only 4 mm. Feature-aware automatic 6→5 selection now runs in the Fusion geometry adapter
using planar B-rep offsets. It splits supported CAD features by cutter rather than
using bounding boxes or failed toolpaths. Unsupported geometry is flagged; the
actual Fusion CAD kernel and posted results still need live validation. No bore/pocket
diameter threshold has been assumed.

Toe clamps hold stock with no extra clamp allowance. Wood screws through part holes
hold parts to the wasteboard; tabs are disabled for the recipe. The updated runner
posts separate stage/tool groups, even with an unchanged cutter. Names look like
`sheet-1-01-bores-t1.nc`. The last bore group marks the stop for installing screws.
Each sheet also has an editable F3D and `sheet-1-run-order.json`. No combined-file
M0 is inserted. Source geometry selection and other unexposed rules need review.

Backend validates manifests, stage order, tool numbers, operation coverage, screw
stop and exact artifact set atomically. New profile jobs require both
`operation-tool-output-v1` and `cam-profiles-v1`; older snapshots keep the earlier
output contract. The runner uses the existing CAM.postProcess interface per group,
which Autodesk now marks retired; posting compatibility needs the Fusion test.
API fixtures are not real NC. `npm test` includes recipe/split-artifact checks;
`python3 scripts/test-fusion-output.py` tests grouping and pure tool-choice logic.

## Visible Fusion queue and setup contents

Saved Files shows queued/running jobs in submission order, including queue position,
submission time, part titles/part numbers from STEP filenames, and quantities.
Create CAM links to the queue while work is pending. Runner status is Offline,
Ready, or Busy; compatible runners continue polling and claim jobs automatically.
Completed/failed/cancelled generations stay in history. No manual queue start is
required. Queue positions describe submission order; incompatible jobs may wait
while a compatible job is claimed.

Saved setups also list included parts and quantities, searchable by setup name or
part filename. New saves retain part names in the setup snapshot; older setups
resolve names from existing source records. Generation contents come from frozen
job snapshots and do not change with later source edits.

Navigation update: Queue and Completed setups are separate main tabs. Queue lists
waiting/running jobs; Completed setups lists successful outputs. Saved Files keeps
saved drafts, source STEP files, and failed/cancelled history. Each view supports
search by setup or included part name.

## Default router post

The local workspace uses `grblHAL.cps` as the default for new generations.
`node scripts/import-local-post.cjs data/posts/grblHAL.cps` imports the original
post into permanent assets and selects it without changing existing jobs or other
machine settings. The post selector remains editable. Source: the Dietz0r
grblHAL Fusion post linked from https://github.com/grblHAL/PostProcessors .
The upstream post is experimental; real Fusion/router output remains unverified.

### CAM path preview (v1)

In **Completed setups**, click **Preview CAM** on a completed generation. Select
one NC file, toggle rapid/travel moves, drag to pan and use +/- to zoom. **Fit**
shows the part and cutting paths; **Fit sheet** shows the complete stock sheet.
Blue paths are cutting moves, gold paths are travel, and green is the frozen part
layout. The preview reads the saved posted NC, so older completed jobs also work.

This is a static top-down tool-centre preview, not stock-removal or collision
simulation. Machine-coordinate/home moves are omitted with a notice. Unsupported
NC commands stop the preview rather than silently drawing a partial result.

Local removal: the user approved removal by all local test-app users. Start the
server with `BEANCAM_LOCAL_DELETE=true` to enable this exception. Remove opens a
modal and requires a checkbox and a second explicit button. Removing a generation
permanently removes all its output files together; removing a saved setup preserves
STEP and generated files. Source STEP removal is blocked while saved setups or
active generations use it. Cancel a queued/running generation before removal.
Without the local flag, `/api/remove` fails closed unless a matching
`x-beancam-admin-key` / server `BEANCAM_ADMIN_KEY` is supplied. This is not shared
BEAN Tools authentication. Never reuse the Fusion runner key for removal access.
