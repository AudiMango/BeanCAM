# BeanCAM architecture

Checked against the source on November 13, 2026. Paths are relative to the
repository root. The intended behaviour is in the [specification](../PROJECT-CONTEXT.md);
what has been verified is in the [status](../PROJECT-STATUS.md).

## Runtime parts

```mermaid
flowchart LR
  Browser[Browser UI] -->|HTTP, same origin| Web[Next.js Node server]
  Browser --> Nest[Nesting worker in the browser]
  Web --> CAD[STEP reader worker threads]
  Web --> DB[(SQLite database per workspace)]
  Fusion[Fusion add-in] -->|Polls with the runner key| Web
  Fusion --> CAM[Fusion CAD and CAM]
```

- The browser never talks to Fusion. The add-in makes outbound HTTP requests to the
  server; the server never starts or reaches into Fusion.
- The server needs Node's built-in SQLite and worker threads, so it is not an
  Edge-runtime app. Its working directory must be `app/`.
- Fusion runs on a logged-in Windows or macOS desktop using its own Python. It can
  be on a different computer from the server.
- Nothing else is required: no queue broker, cloud storage or second web server.

**Access.** Every route answers only for this computer's own names and addresses
plus `BEANCAM_ALLOWED_HOSTS` (`lib/host-check.ts`). Browser writes also need a
matching Origin (`guard` in `lib/store.ts`). `app/next.config.ts` adds framing,
nosniff, referrer and no-store headers. None of this is a login; see the
[API reference](API-AND-DATA.md#access-and-errors).

**Workspaces.** Every route asks `lib/workspace.ts` which workspace a request
belongs to and opens that workspace's own database (`db(workspace)` in
`lib/store.ts`). A self-hosted install has exactly one workspace, `local`, stored in
`BEANCAM_DATA_DIR` or `app/data`. `requestWorkspace` always returns `local`;
`runnerWorkspace` checks the runner key and returns `local`. Other workspace names
would be stored under `<data>/workspaces/<name>/`, but nothing creates them: this is
the seam for a later hosted version, not a feature.

## Source map

Component files are in `app/src/components/`; `lib/` and `workers/` are under
`app/src/`.

| Area | Source | Responsibility |
|---|---|---|
| Entry and layout | `app/src/app/page.tsx`, `layout.tsx`, `app/next.config.ts` | Mounts the app; dark-default theme (`beancam.theme`); security headers |
| Styles | `globals.css`, `base.css`, `themes.css`, `vibe.css`, `profiles.css`, `step-viewer.css`, `toolpath-viewer.css` in `app/src/app/` | Base rules, light/dark colour tokens, component look, editor and viewer styles |
| App coordinator | `BeanCAM.tsx` | Selection, stock, setups, API calls, polling, all screens |
| Shared controls | `Icon.tsx`, `NumberField.tsx`, `ThemeToggle.tsx`, `PartSilhouette.tsx` | Icons, unit-scaled number input, theme toggle, part outlines |
| Browser services | `lib/api-client.ts`, `units.ts`, `upload-limits.ts`, `new-id.ts` | API errors in plain words; display units; limits shared with the server; IDs |
| Arrangement | `ArrangementEditor.tsx`, `LayoutPreview.tsx`, `lib/minimum-stock.ts` | Manual editor with undo; sheet preview; smallest blank per sheet |
| Source viewing | `StepViewer.tsx`, `CadScene.tsx`, `lib/cad-thumbnail.ts`, `cad-geometry.ts` | 3D STEP viewer and thumbnails |
| Shared 3D setup | `lib/three-stage.ts` | Renderer, lights, Z-up camera, orbit, fit and views for both viewers |
| Job views | `ToolpathViewer.tsx`, `JobProgress.tsx`, `RemoveDialog.tsx`, `ScrewRiskDialog.tsx` | Toolpath viewer, progress, confirmed removal, screw review (Approve / Cancel job) |
| Settings UI | `ProfileEditor.tsx`, `ToolLibraryPanel.tsx` | Material list, tools, per-material cutter ticks and cutting values, recipes; tool-library reference |
| Geometry and layout | `lib/domain.ts`, `shapes.ts`, `layout.ts`, `plate-orientation.ts` | Projected outlines, feature-up orientation, thickness and spacing checks |
| Nesting | `lib/nesting.ts`, `nesting-pass.ts`, `nest-client.ts`, `workers/nesting.ts` | Timed multi-start search in a browser worker, progress and Stop |
| Used sheets | `lib/photo-trace.ts`, `lib/used-sheet.ts`, `components/UsedSheetDialog.tsx`, `public/reference-blocks.html` | Photo → outline in mm (blocks, tilt, colour, tracing, origin); blocked-area map used by nesting and the layout check. `stock.usedSheet` holds the outline |
| STEP reading | `app/scripts/cad-worker.cjs` | `occt-import-js` in a worker thread |
| Request safety | `lib/host-check.ts`, `request-limit.ts`, `store.ts` (`guard`) | Host allow-list, size- and time-limited body reads, Origin check |
| Storage | `lib/workspace.ts`, `store.ts`, `profile-store.ts`, `job-progress.ts`, `setup-parts.ts`, `tool-library.ts` | Workspace → database, queue index and job summaries, profiles, template and tool-library parsing |
| Machining contract | `lib/cam-profiles.ts`, `plate-recipe.ts`, `default-recipe.ts`, `model.ts`, `bean-feeds.ts` | Material list and cutter ticks; cutter roles by size; validate and freeze the recipe, workholding and cutter candidates; default plate recipe; default cutter strategy; the optional Team 1833 preset |
| Preflight | `lib/cam-readiness.ts` | What is still missing before Create CAM |
| Completion evidence | `lib/job-artifacts.ts`, `combined-output.ts` | Checks the add-in's files and run-order evidence before a job completes |
| Posted-NC safety check | `lib/gouge-check.ts`, `toolpath-check.ts`, `side-check.ts` | Rejects NC that cuts into a placed part; stored per job |
| Screw workholding | `lib/screw-check.ts`, `screw-selection.ts`, `screw-workholding.ts` | No-go holes, screw selection per part, the hold and its Approve/Cancel |
| Recovery and retry | `lib/job-recovery.ts` | Requeue on lease expiry or temporary failure (3 attempts), attempt log, Retry |
| NC reader | `lib/nc-toolpath.ts`, `workers/nc-toolpath.ts`, `toolpath-client.ts` | Posted moves → 3D segments with kinds, lines, sections, pauses and times |
| Viewer logic | `lib/toolpath-timeline.ts`, `toolpath-scene.ts`, `contour-support.ts`, `placement.ts`, `rapid-rates.ts` | Timeline and screw stop, Three.js scene, screw overlay, contour support colours, placement matching the add-in |
| Download names | `lib/output-names.ts` | Job-named NC downloads |
| HTTP handlers | `app/src/app/api/*/route.ts` | See the [API reference](API-AND-DATA.md) |
| Add-in entry | `app/fusion/BeanCAM/BeanCAM.py` | Poll, claim, heartbeat, run on Fusion's main thread, export, report |
| Add-in helpers | `placement.py`, `profiles.py`, `output.py`, `feature_fit.py`, `feature_adapter.py`, `plate_geometry.py`, `bore_recognition.py`, `pocket_recognition.py`, `combined.py` | Placement, template patching, output grouping, cutter fit, geometry recognition, one-path post |
| Setup and packaging | `setup-runner.cjs`, `package-runner.py`, `run-python.cjs` in `app/scripts/` | Runner key; add-in ZIP; finds Python 3.9+ |
| Tests | `app/tests/*.test.ts`, `app/scripts/test-*.cjs`, `app/scripts/test-*.py` | See [Operations](OPERATIONS.md#tests) |

## Dependencies

Exact versions are in `app/package.json` and `app/pnpm-lock.yaml` (install with
`pnpm install --frozen-lockfile`; there is no `package-lock.json`).

| Dependency | Version | Use |
|---|---|---|
| Node.js | 24 or newer | `node:sqlite`, worker threads, server |
| Next.js | 15.5.28 | App Router, API routes, build |
| React / React DOM | 19.1.0 | Interface |
| TypeScript | 5.8.3 | Strict typecheck |
| `occt-import-js` | 0.0.23 | STEP reading (WASM) |
| `three` | 0.186.1 | Both 3D viewers |
| `fflate` | 0.8.3 | Reading zipped tool libraries |
| `tsx`, `prettier` | 4.20.6, 3.6.2 | Development: test runner, formatting |
| Python 3.9+ | Development only | Add-in tests and packaging |
| Autodesk Fusion | Not pinned | CAD, toolpaths, posting, F3D export |

No Fusion version is pinned or tested against. The add-in uses `CAM.postProcess`.
The user's template, post and tool library are required inputs and are not shipped.

## How a job flows

1. **Upload.** Each STEP file's extension, size and header are checked; a reader
   thread parses meshes (at most two at a time; a reader is reused for up to 20
   files, kept 10 s when idle and discarded after any failure). Good files are
   stored in one transaction, identical name-and-bytes duplicates are skipped, and
   failures are reported per file.
2. **Projection.** The browser projects each part onto its two largest bounding
   axes and turns partial-depth features upward from mesh evidence. Geometry is
   stored in mm whatever unit is displayed.
3. **Nesting.** A browser worker runs a timed multi-start search (`nest` in
   `lib/nesting.ts`). It ends after 8 s, 32 starts or 10 starts without improvement,
   whichever comes first; the client ends it at 60 s regardless. It first places
   every copy, then minimizes sheets, then blank area. In the arrangement editor
   it continues from the current layout when that layout is valid.
   A quick right-angle layout arrives first; later starts try the finer rotations,
   narrower strips and reinsertion, and a final pass moves parts toward the origin
   to remove raster padding. Every improvement is a complete layout sent to the
   page ("N layouts tried"). **Stop arranging** keeps the best one so far. Enclosed
   holes stay reserved. Spacing is the larger of the configured spacing and what
   the outside cutter needs (`effectiveGap` in `lib/shapes.ts`).
4. **Generate.** The server revalidates the setup against its own parts, assets and
   profiles, resolves the recipe for the material, cutter strategy and workholding
   (see [Cutter choice](#cutter-choice)), and freezes
   layout, part names, geometry and machining values into a job snapshot. STEP
   bytes and the template and post stay separate records referenced by ID.
5. **Claim.** The add-in polls every 5 s. Claims are transactional and first-in,
   first-out among jobs the runner's capabilities allow (new plate-recipe jobs
   need `cutter-sets-v1`; an add-in without it makes the page show "Fusion add-in
   needs update"). Each claim gets a token
   and a 60 s lease that heartbeats and progress renew. A runner that claims again
   before reporting progress gets its job back with a new token.
6. **Fusion.** For each occupied sheet the add-in imports each STEP file once,
   places every copy, checks bounds, creates the exact stock and reads back the
   work origin. It patches a temporary copy of the template with the frozen tool
   and cutting values, recognizes bores, pockets and contours on the solid, checks
   each candidate cutter, generates toolpaths and exports the F3D, the NC files
   and the run-order JSON. Details are in the [add-in guide](../app/fusion/README.md).
7. **Complete.** The server checks, in order: file names and sizes; the run-order
   evidence (`lib/job-artifacts.ts`); the posted-NC safety check; then computes the
   screw check. One transaction stores the files, marks the job complete, stores an
   empty safety result and the screw result. A failed check rejects the result and the job fails;
   the screw check never fails a job.
8. **Review.** The page lists downloads and opens the toolpath viewer. A job with a
   non-empty safety result shows **Do not run**; a job held by the screw check
   shows **Review screws**. In both cases its NC files are neither listed nor
   downloadable. Later profile edits never change old job snapshots.

Fusion's design geometry is in cm; stored and browser geometry and tool values are
in mm. Do not change those conversions without the placement and stock tests and a
real readback.

## Cutter choice

Nothing in the server names a cutter size or a material. `resolveProfile`
(`lib/cam-profiles.ts`) works from three inputs:

- **The material** from the profiles' material list (`materialOf`), with its type:
  metal, plastic or wood. A configuration saved without a list has the three
  defaults.
- **The ticked cutters** for that material (`enabledCutters`), largest first: at
  most 6, one per diameter. A profile saved before ticks existed counts as ticked
  only for 4, 5 and 6 mm tools, or 4 and 5 mm for polycarbonate (`cutterEnabled`).
- **The cutter strategy.**

`stageCutters` (`lib/plate-recipe.ts`) turns these into each stage's ordered
candidates:

| | Bores | Pockets | Outside contours |
|---|---|---|---|
| Metal, largest that fits | Smallest | All, largest first | All but the smallest (all, if only one) |
| Plastic or wood, largest that fits | All | All | All |
| Smallest cutter only | Smallest | Smallest | Smallest |

For plastic and wood the job is frozen as `singleTool:"single-cutter-v1"`: the
add-in uses one candidate for the whole job and restarts with the next smaller one
if a feature rejects it. A larger candidate is dropped before freezing when its
values are incomplete; the smallest must be complete. The snapshot also gets
`boreMaxDiameter` (1.875 × the smallest ticked cutter; a single-cutter job also
carries `boreRange` so each attempt uses 1.875 × its own cutter) and
`entryFallback:"quarter-helix-v1"`. The frozen fields are listed in the
[API reference](API-AND-DATA.md#setup-and-snapshot); how the add-in applies them
is in the [add-in guide](../app/fusion/README.md#what-the-runner-does).

The wood rules are BeanCAM's own choice (the plastic rules), not a shop's practice.

## Completion evidence

For plate-recipe jobs `validateArtifacts` (`lib/job-artifacts.ts`) accepts a result
only when, for every occupied sheet:

- exactly the expected files are present (F3D, run order, one NC per stage and
  tool, and the one-path file when requested);
- every planned operation is covered once, stages are in order, each NC file's
  tool matches the job, and the screw-installation stop follows the last bore file
  (a job with `workholding:"none"` must have no stop and no `screwHoles`, and may
  have no bore file);
- every recognized feature carries evidence: identity, cutting depth and tool; for
  bores, the opening; for pockets and contours, each candidate cutter's test in
  preference order (clearing offset, flute length, helical entry area), so that no
  fitting preferred cutter was skipped and the chosen cutter passed;
- an offset or entry Fusion could not compute is recorded as a rejection, never as
  a pass;
- a small-helix fallback appears only after every normal cutter failed, uses the
  operation's smallest cutter with a helix a quarter of its diameter, and has its
  own evidence;
- counterbores carry Fusion's own toolpath result;
- a single-cutter job uses one of its frozen candidates on every sheet, and every
  bored hole is larger than that cutter.

Jobs frozen with the older `4mm-quarter-helix-v1` and `polycarbonate-5-or-4-v1`
values are still checked by their original rules (4 mm with a 1 mm helix; one 4 or
5 mm tool in polycarbonate).

Jobs made from a Fusion template without a plate recipe only need one F3D and one
NC per sheet.

## Screw workholding

`lib/screw-check.ts` reads `screwHoles` from each sheet's run order and the NC
that runs after the screw stop. A screw head is modelled as a cylinder (diameter,
height and extra clearance from Settings). A hole is **no-go** when any later move,
rapids included, brings the cutter into that cylinder, and always when it is
counterbored. If a program cannot be read, no hole on that sheet counts as safe.

`lib/screw-selection.ts` then selects screws per part: at least two separate
positions, clear holes first, spread so that no area or arm of the part is left far
from a screw. The spacing target depends on part width, thickness and the
material's type: metals are treated as stiffer and allow wider spacing than
plastics, wood and composites. It is a planning rule, not a strength calculation.

A part needs a decision when it has fewer than two usable positions, a selected
no-go hole, an unmeasurable hole, or an area without enough support. Then the job
is held (`lib/screw-workholding.ts`): NC downloads answer 409 until
`approve-screws` (with `acknowledged: true`) or `cancel-screws`, which marks the job
cancelled and keeps its record. Jobs whose run order has no hole list are
"unchecked" and are not held.

A job made with **My own method** (`workholding:"none"`) skips all of this: no
screw stop, no screw check, no hold. The poll reports its screws as `not-needed`.

## Polling and stored results

The browser polls `GET /api/processing` 5 s after each poll finishes. The poll
reads job rows from the `jobs_queue` index plus a stored summary per job, so the
large snapshots are not read. Configuration (profiles, template operations, tool
libraries, machine settings, rapid rates, screw settings) is sent only with
`?config=1`, which the browser requests at start, after saving, and whenever the
poll's `configRevision` changes. Templates and tool libraries are parsed once per
server process.

Safety results are stored per completed job (`job-checks:<id>`) and screw results
as `job-screws:<id>`. A job completed before safety results were stored is checked
once, one per poll or when its viewer opens.

## Storage

SQLite holds files (as BLOBs) and metadata in one database per workspace, in WAL
mode with a 5 s busy timeout; a connection is opened per request. Tables are created
with `CREATE TABLE IF NOT EXISTS`; there is no migration framework. Profile saves
use a revision check so two windows cannot overwrite each other.

Uploads and outputs are never served as static files; download routes read the
BLOBs, and only complete jobs expose outputs. Removing a job deletes its outputs
and its progress, attempt, summary, safety and screw rows.

## One path manufacturing

`app/fusion/BeanCAM/combined.py` plans the single-cutter combined program and adds
pause hooks to a temporary copy of a compatible grblHAL post. It groups by stage,
not by feature, and uses `G53` machine zero, never the post's `G28`. The stored
post is not modified. `lib/combined-output.ts` checks the resulting manifest and
program. The option is frozen into new jobs, requires runner capability
`same-tool-pauses-v1`, and is refused unless the job uses one cutter throughout
and holds parts with screws.

## Attribution

Earlier experiments were based on [AutoCAM-FRC](https://github.com/AutoCAM-FRC).
The template fixture used by the profile tests comes from it and keeps
`app/scripts/fixtures/AutoCAM-LICENSE` (MIT). Keep that file with the fixture.
