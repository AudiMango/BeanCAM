# BeanCAM architecture

Code-checked October 27, 2026. Paths below are relative to the repository root.
Read [decisions](../PROJECT-CONTEXT.md) and [status](../PROJECT-STATUS.md) first.

## Runtime boundaries

```mermaid
flowchart LR
  Browser[BeanCAM browser UI] -->|HTTP same origin| Web[Next.js Node server]
  Browser --> Nest[Browser nesting worker]
  Web --> CAD[Disposable Open Cascade worker]
  Web --> DB[(Local SQLite files and metadata)]
  Fusion[Fusion desktop add-in] -->|Authenticated polling / claims / results| Web
  Fusion --> CAM[Fusion CAD and CAM APIs]
```

The browser does not call Fusion directly. The add-in initiates outbound HTTP;
the server does not remotely launch Fusion. The web server requires Node's SQLite
and worker-thread support, so it is not an Edge-runtime application. The server's
working directory must be `app/`: CAD worker and local fixture paths depend on it.
Fusion runs on a logged-in desktop with Autodesk's Python/API runtime, independently
of the web app. No external queue broker, cloud storage, Redis, Python web server
or BeanParts runtime is required for the standalone app.

Every API route answers only for this computer's own names/addresses plus
`BEANCAM_ALLOWED_HOSTS` (`lib/host-check.ts`); browser writes also need a matching
Origin (`guard` in `lib/store.ts`). `app/next.config.ts` adds framing, nosniff,
referrer and API no-store headers. These are not login; see the
[API reference](API-AND-DATA.md#access-and-error-behavior).

## Source map

| Area | Source | Responsibility |
|---|---|---|
| Entry/layout | `app/src/app/page.tsx`, `layout.tsx`, `app/next.config.ts` | Mount BeanCAM; dark-default theme initialization (`beancam.theme`) and CSS; security headers |
| Styles | `globals.css`, `beanparts-theme.css`, `themes.css`, `vibe.css`, `profiles.css`, `step-viewer.css`, `toolpath-viewer.css` in `app/src/app/` | Base rules; BEANParts light/dark tokens (`themes.css`) and look (`vibe.css`, loaded last); editor/viewer styles |
| App coordinator | `app/src/components/BeanCAM.tsx` | Selection, stock, setup state, API fetches, polling, screens |
| Shared controls | `Icon.tsx`, `NumberField.tsx`, `ThemeToggle.tsx`, `PartSilhouette.tsx` | Line icons, clearable unit-scaled number input, theme toggle, part outlines |
| Browser services | `lib/api-client.ts`, `lib/units.ts`, `lib/upload-limits.ts`, `lib/new-id.ts` | Plain-language API errors; display units/snap steps; upload limits shared with the server; IDs |
| Arrangement | `ArrangementEditor.tsx`, `LayoutPreview.tsx` | Manual editor/history and static sheet layout |
| Source viewing | `StepViewer.tsx`, `CadScene.tsx`, `lib/cad-thumbnail.ts`, `lib/cad-geometry.ts` | Lazy Three.js viewer and non-WebGL thumbnails |
| Shared 3D setup | `lib/three-stage.ts` | Renderer, lights, Z-up camera, orbit controls, fit/zoom/views, disposal for both viewers |
| CAM viewing/removal | `ToolpathViewer.tsx`, `RemoveDialog.tsx`, `JobProgress.tsx` | 3D posted-NC toolpath viewer with playback, confirmation and job progress (server clock) |
| Profile/settings UI | `ProfileEditor.tsx`, `ToolLibraryPanel.tsx` | Editable profiles and original-library references |
| Geometry/layout | `lib/domain.ts`, `shapes.ts`, `layout.ts`, `nesting.ts`, `plate-orientation.ts` | Projected dimensions, feature-up orientation, validation incl. thickness, spacing, placements, heuristic search |
| Nest worker bridge | `lib/nest-client.ts`, `workers/nesting.ts` | Background browser nesting/cancellation (60-second limit) |
| STEP parsing | `app/scripts/cad-worker.cjs` | `occt-import-js` parsing off server thread |
| Request safety | `lib/host-check.ts`, `lib/request-limit.ts`, `lib/store.ts` `guard` | Host allow-list, size-limited body reads, Origin check |
| Persistence | `lib/store.ts`, `profile-store.ts`, `job-progress.ts`, `setup-parts.ts`, `tool-library.ts` | SQLite, queue index and job summaries, profiles, template/tool-library parsing (cached), progress metadata |
| Machining contracts | `lib/cam-profiles.ts`, `plate-recipe.ts`, `job-artifacts.ts`, `combined-output.ts` | Resolve/freeze recipe, candidates, output validation, stored check results |
| UI preflight | `lib/cam-readiness.ts` | Actionable selection/stock/config checks |
| Toolpath safety check | `lib/gouge-check.ts`, `lib/toolpath-check.ts`, `lib/side-check.ts` | Publish-time and stored per-job gouge check of posted NC against placed meshes; outline fallback |
| Crash recovery / retry | `lib/job-recovery.ts` | Lease-expiry and temporary-failure requeue (3 attempts), attempt log, manual Retry |
| NC reader | `lib/nc-toolpath.ts`, `workers/nc-toolpath.ts`, `lib/toolpath-client.ts` | Posted moves → 3D mm segments with kinds, lines, sections, pauses, time estimates and end points of moves from unknown positions; rejects unsupported modes; runs in a worker |
| Toolpath viewer logic | `lib/toolpath-timeline.ts`, `lib/toolpath-scene.ts`, `lib/placement.ts`, `lib/rapid-rates.ts` | Sheet/program grouping, timeline, Three.js scene, runner-matching placement, rapid-limit setting |
| HTTP handlers | `app/src/app/api/*/route.ts` | [API reference](API-AND-DATA.md) |
| Fusion entry/event loop | `app/fusion/BeanCAM/BeanCAM.py` | Poll, claim, heartbeat, dispatch to Fusion thread, export/report |
| Fusion helpers | `placement.py`, `profiles.py`, `output.py`, `feature_fit.py`, `feature_adapter.py`, `bore_recognition.py`, `pocket_recognition.py`, `combined.py` in add-in folder | Placement, temporary XML patching, grouping, recognition, cutter fit, one-path post |
| Packaging/setup/tests | `setup-runner.cjs`, `package-runner.py`, `run-python.cjs`, `verify-source-checkpoint.py` in `app/scripts/` | Private local credentials; credential-free bundle; Python 3.9+ lookup for runner tests (`PYTHON` overrides); checkpoint hashes |

Component filenames without a directory in this table are in `app/src/components/`;
`lib/` paths are under `app/src/`. Keep these modules as the source of truth; the
large coordinator is currently coupled to standalone endpoints and app chrome.
It is not yet an exported BeanParts component or injected service client.

## Dependencies

Exact direct versions in `app/package.json`; transitive graph in `app/pnpm-lock.yaml`
(install with `pnpm install --frozen-lockfile`; there is no `package-lock.json`):

| Dependency | Version / requirement | Use |
|---|---|---|
| Node.js | `>=24.0.0` | `node:sqlite`, worker threads, server runtime |
| Next.js | 15.5.28 | App Router, Node API routes, build/start |
| React / React DOM | 19.1.0 | UI |
| TypeScript | 5.8.3 | Strict application typecheck |
| `occt-import-js` | 0.0.23 | Local STEP parsing / WASM in worker |
| `three` | 0.186.1 | Source STEP viewer and 3D toolpath viewer |
| `fflate` | 0.8.3 | ZIP tool-library decoding in `lib/tool-library.ts` |
| Python 3.9+ | Local test/packaging interpreter, found by `run-python.cjs` | Pure/SDK-shaped runner checks, viewer placement parity and ZIP tooling |
| Autodesk Fusion | Installed desktop with Design/CAM APIs | Actual CAD, feature checks, toolpaths, post/export |
| Fusion assets | Uploaded template, post and complete tool/material profiles | Required real CAM inputs, not shipped production presets |

`@types/node` 24.10.0, `@types/react` 19.1.2, `@types/react-dom` 19.1.2,
`@types/three` 0.186.0 are development dependencies. There is no pinned/tested
Fusion build requirement recorded; verify installed API compatibility during changes.
Runner code uses the existing `CAM.postProcess` API; preserve tested posting behavior
and validate any Autodesk API migration separately.

## Generation lifecycle

1. Multipart STEP upload checks each file's extension, size and header; a
   reader thread parses meshes (at most two at a time; a reader is reused for up to
   20 files, kept 10 s when idle and discarded after any failure). Good files are inserted
   in one transaction, identical name+bytes duplicates are skipped, and failures are
   reported per file.
2. Browser projects geometry using the two largest model bounding axes. Model
   geometry is mm; units shown in inputs can be inches without changing stored mm.
   Mesh evidence turns partial-depth features upward; no general orientation solver.
3. Browser worker searches configured rotations and sheet placements. Closed
   interior holes remain reserved. Raster/square-buffer clearance is conservative;
   grids coarser than 1 mm (large stock) add 2 mm spacing so automatic layouts pass
   the 1 mm layout check. A part/rotation that found no room on a sheet is not
   searched there again. Create CAM queues a valid hand-edited layout as is,
   re-nests an automatic preview made for other quantities/settings, and stops with
   the setup issues when a hand-edited layout has problems.
4. Generate handler revalidates against server-side parts/assets/profiles. It
   freezes layout, part names/geometry and resolved machining values into a job
   and stores its queue summary. STEP bytes and selected base assets remain
   separate DB records referenced by ID.
5. Runner polls every 5 seconds. Claims are transactional, FIFO among compatible
   jobs. Each claim gets a job token and 60-second lease; heartbeats and progress
   extend it. A runner that claims again before reporting progress gets its job
   back with a new token. Availability reflects a runner seen within 30 seconds,
   not proof its task handler runs.
6. A retained, uniquely registered Fusion custom event enters the main API thread.
   Unstarted dispatches retry and fail clearly after 60 seconds. Cancellation
   releases unstarted BUSY state; executing handlers own cleanup until they unwind.
7. For each occupied sheet, import one component/solid per STEP instance, compose
   reviewed placement with the original import transform, and check exact bounds.
   Create exact stock and validate WCS against lower-left / stock-top.
8. Patch a temporary downloaded XML template with frozen tool/material values.
   Supported BRep features receive explicit selections, depth and cutter-fit checks.
   Through-pocket roughing uses a native sketch profile with explicit inside side.
9. Generate toolpaths and validate operations. Export editable F3D, split NC groups
   and run-order JSON. Backend checks names/sizes, then coverage/order/tool
   evidence/exact file set, then the posted-NC gouge check, before inserting
   artifacts, storing an empty check result and publishing `complete` in one
   transaction.
10. UI downloads published outputs; the 3D toolpath viewer reads posted NC against
    frozen layout geometry and placements. A job whose stored check is not empty
    shows **Do not run** and hides its NC downloads. User edits to profiles later
    do not change old job snapshots.

Fusion Design geometry/placement conversions use cm internally; stored/browser
geometry and tool values use mm. WCS matrix translation behavior required a
separate tested treatment. Do not "simplify" those conversions without the
placement/stock regression tests and actual readback.

## Polling, caches and check results

The browser polls `GET /api/processing` 5 seconds after each poll finishes. The
poll is light: job rows come from the `jobs_queue` index plus a stored summary per
job (`job-summary:<id>`: parts and `retryOf`, created once for older jobs), so the
snapshots, which embed part geometry, are not read. Machine/CAM configuration
(profiles, template sources, tool libraries and numbers, machine settings, rapid
rates, default post) comes only with `?config=1`, which the browser requests at
start, after saving profiles and whenever the poll's `configRevision` changes. Templates and tool libraries are parsed once per server process (keyed by
asset ID and hash).

Posted-NC check results are stored per completed job (`job-checks:<id>`): `[]` at
publication; a job completed before that is checked once, one per poll or when its
preview opens. A check that cannot run is stored as a failed check. The height map
of one sheet is held at a time (≤64 million cells). See the
[API reference](API-AND-DATA.md) for the check's resolution and guarantees.

## Storage and deployment constraints

SQLite stores BLOBs as well as metadata. It uses WAL and a 5-second busy timeout;
connections open/close per request. This is a single-host store, not a distributed
persistence adapter. `CREATE TABLE IF NOT EXISTS` (and one `CREATE INDEX IF NOT
EXISTS`) is initialization, not a versioned migration framework. Profile revision
checks prevent lost profile writes; arrangements/setups are separately saved
snapshots.

Uploads/artifacts are not public-directory files. HTTP download routes read BLOBs.
Only complete jobs expose artifacts. All-or-nothing publication must survive any
future object-storage extraction. Progress rows are deleted when a job completes,
is cancelled or an attempt ends; removing a job deletes its artifacts and its
progress, attempt, summary and check rows.

The current client uses absolute `/api/...`, root `/brand/...` and a worker URL.
CSS has global document selectors; app layout owns `<html>`, theme initialization
and navigation. Framing by another origin is blocked by `next.config.ts`, and a
host that proxies or embeds BeanCAM must be in `BEANCAM_ALLOWED_HOSTS`. An iframe,
nested route, embedded module and remote API deployment are different integration
choices, none already implemented. See the
[integration checklist](BEANPARTS-INTEGRATION.md).

## Attribution and reference code

Earlier AutoCAM-FRC experiments are preserved in `reference-patches/README.md`
with upstream/base commits. They are not required installs. The XML fixture used
by profile tests retains `app/scripts/fixtures/AutoCAM-LICENSE` (MIT). Preserve
license/attribution records when moving code or fixtures into BeanParts; do not
replace them with assumptions about the host repository's license.

## Optional combined post

`app/fusion/BeanCAM/combined.py` plans the single-tool alternative and appends
checked pause hooks to a temporary compatible grblHAL CPS. It groups by existing
stage/tool group boundaries, not individual BRep features. It explicitly uses
G53 machine zero, never the source post's default G28. Original assets are not
modified. `lib/combined-output.ts` validates the manifest/posted policy, called
from `job-artifacts.ts`. `machining.onePathManufacturing` is opt-in, frozen in
new jobs and gated by runner capability `same-tool-pauses-v1`. Cutter-changing
output must remain separate. See the API contract and current status for details.
