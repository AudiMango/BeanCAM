> ARCHIVED RECORD: superseded October 25, 2026. Read the current root README
> and PROJECT-STATUS.md before acting. Older statements below may be incorrect today.

# BeanCAM project context

October 25 user decision: keep CAM path preview 2D only. The existing top-down
NC viewer is the accepted scope; no 3D CAM preview or simulation expansion is
requested. Source STEP viewing remains available in 3D.

October 25 removal update: user approved removal by everyone on the local test app
as an exception to the future admin-only policy. Remove opens a modal requiring
an unchecked confirmation checkbox before final permanent removal. Generations
remove their NC/F3D/other outputs together; saved setup removal preserves files.
STEP removal blocks saved-setup and queued/running generation dependencies.
Completed jobs retain frozen geometry. No automatic cleanup. Local access is
explicitly enabled server-side with BEANCAM_LOCAL_DELETE=true; otherwise the
removal endpoint requires BEANCAM_ADMIN_KEY. Shared-host admin integration remains
future work. Existing user files were not deleted during verification.

October 25 approved CAM preview v1: static top-down posted-NC paths over the
frozen generation's stock/part geometry, one NC file at a time, optional rapid/
travel moves, zoom/pan and fit. Available on completed jobs. Playback, stock
removal and collision simulation are outside this v1. No router connection.

October 25 cutter-strategy decision: new BEAN plate jobs default to a 4 mm cutter
throughout. Create CAM exposes 'Minimize tool changes (4 mm)' and 'Use maximum
cutter diameter'. Maximum retains aluminum Bore=4 mm / other features=6 mm then
5 mm by fit; polycarbonate stays 4 mm. Selected strategy is retained in saved
setups/reusable machine settings and frozen per generation. Old job snapshots
remain unchanged. Missing material cutting profiles still block generation.

Latest live checkpoint, October 25: see PROJECT-STATUS.md for successful Part 48
CAM generation and remaining verification. User confirmed Part 48 is a 6.35 mm
plate with through lightening/circular cutouts, clearance holes and outside profile.
Pocket finishing is disabled for the initial test. STEP also contains an underside
conical hole transition; it is classified with the through Bore, without adding
a countersink machining operation. First real job completed with split NC,
run-order instructions and editable F3D; reopening/simulation/cutting are pending.
The first completed NC was subsequently found to clear external stock during
Adaptive; valid toolpath status was insufficient validation. Corrected through
pockets to explicit Always Inside sketch selection. Use the newer 'Part 48 -
INSIDE pocket correction' outputs; earlier pocket files remain preserved but are
incorrect. NC cutting extents of the correction were checked against the local
part/pocket area. Full simulation remains pending.

Confirmed with the user on October 23, 2026. This document records product intent;
it does not assert that these features are implemented or validated.

## Purpose and boundaries

October 25 Bore policy clarification: Bore depth defaults to through the plate
unless the user explicitly specifies otherwise. A shorter cylindrical CAD face
does not itself request a blind depth. Set top/bottom heights explicitly to the
reviewed stock top/bottom; preserve plate/stock alignment and cutter reach checks.
No automatic extra breakthrough distance is specified. An explicit blind-depth
editing interface remains unimplemented.

BeanCAM is a focused tool for BEAN users to generate CAM for the team's CNC router
from STEP files of flat 2D plates. It is not a recreation of the full AutoCAM
manufacturing platform. BEANParts owns part and manufacturing tracking.

Exclude tubes, general 3D machining, BOMs, purchasing, inventory, manufacturing
completion tracking, and direct router control. Pockets and counterbores in flat
plates are included; the plate-only scope does not mean through-cuts only.

## Development and rollout sequence

UI reference: [BEANPARTS-UI-REFERENCE.md](BEANPARTS-UI-REFERENCE.md) documents the
running BeanParts interface and its proposed adaptation to BeanCAM. Light mode is
a required BeanCAM appearance. The writeup is design guidance for later work,
not evidence that a redesign has been implemented.

BeanCAM remains a separate app and repository (https://github.com/AudiMango/BeanCAM).
Follow the BEANParts code organization, technology choices, local startup approach,
and visual style accepted by Casey and the team. Keep the development app independent for now; future integration is described below.
Both apps are tested locally; local testing does not imply permanent local hosting.
Inspect the actual BEANParts source before choosing implementation details.

Develop the system and test the complete workflow locally first, including the web
application, persistence, and Fusion runner. Local development and testing must not
depend on access to the team's production hosting, shared login, or cloud storage.
Preserve uploaded files and saved outputs across local application restarts.

Present the locally tested system for team review. Only if the team approves will
work begin on migration to the BEAN Tools hosting method and shared login. That
migration is a later phase, not a prerequisite for local development. Keep storage,
authentication, and deployment configuration replaceable to support that transition;
their exact local implementations remain to be selected.

## Future BEANParts integration (updated project decision)

Develop BeanCAM independently now, but design for eventual integration directly into
BEANParts as a dedicated module. The integrated module should share authentication,
part records, stock/inventory information, and manufacturing-job history. Keep the
CAM/Fusion processing engine a separate backend service behind an API; BEANParts
must not need to run Fusion itself. BEANParts remains the owner of tracking data.
Do not modify BEANParts during current independent development. Exact API handoff,
record mapping and writeback contracts still need design and verification.

## Agreed user workflow (latest)

1. Select existing parts or upload STEP files and enter quantities.
2. Enter stock size.
3. Click Create CAM. Nesting, rotation search, operation/tool-dependent clearance
   checks and submission to Fusion should then happen automatically.
4. View progress and download editable .f3d and router-specific .nc files.

Machine/tool/template/post configuration is reusable setup, not a required manual
step for every job. Manual arrangement review/editing remains optional. Nest actual
projected geometry, allowing rotation to reduce used stock area rather than packing
only rectangles. Optimization is heuristic; do not claim a guaranteed optimum.
Keep STEP uploads usable independently while future BEANParts selection is designed.

Supported machining scope includes through-cuts, holes, pockets, and counterbores.
The Fusion archive must preserve the reviewed arrangement, stock, setups, and
editable machining operations so the team can modify the result in Fusion later.

## Fusion and processing architecture

The user prefers Fusion because it is the team's current CAM workflow and provides
editable archives alongside NC output. Keep Fusion as the CAM engine.

Planned architecture:

- Web application: upload, configuration, arrangement editing, review, saved files,
  generation status, and downloads.
- Backend: coordinate processing requests and persist setups and files.
- Fusion add-in runner: run inside Fusion on an available team computer, import
  geometry, apply arrangement/setup, generate toolpaths using approved tooling and
  templates, and export .f3d plus .nc using the team's post processor.
- The processing computer need not be dedicated or located in the shop. Fusion
  and the runner must be running to process requests; requests wait when offline.
- Preparation nesting currently runs in a browser worker using a reusable TypeScript engine; the backend revalidates before freezing a generation. Fusion applies the exact stored placements.

Processing queues/status are necessary technical coordination, not a manufacturing
tracking product. Do not add unrelated workflow management around them.

## Editing and retention decisions

- Editing is open to all authorized BEAN users, including arrangements, stock,
  machining settings, and presets. Do not invent admin-only editing restrictions.
- Uploaded STEP files and generated .f3d/.nc files are permanent unless an admin
  deletes them. No automatic expiry or cleanup of saved user files.
- Only admins may delete stored files.
- Persist the configuration needed to reopen saved setups. A saved generation
  library is in scope; part/manufacturing lifecycle tracking remains in BEANParts.

## Configuration to support, values to decide later

The app must make relevant rules editable rather than hardcoding team policy:

- Permitted rotations, part spacing, edge margins, and sheet handling.
- Tabs and workholding clearances.
- Work origin, tools, feeds/speeds, cutting depths, and machining settings.
- Router, post processor, and CAM template/preset configuration.

Specific defaults and detailed machining rules remain undecided. Implementing an
editable configuration system does not establish that arbitrary values are valid.
The exact router/controller, post processor, tool library, templates, and supported
geometry behavior still need confirmation and representative machining validation.

## Hosting target and reference projects

Future target, conditional on team approval after local testing:
https://github.com/team1833/tools (private; accessible through the user's
signed-in Chrome session during the architecture review).

Repository configuration inspected on October 23, 2026:

- Separate application folders, including beansim, scouting, and shared-login.
- Shared Azure PostgreSQL database and common Tools login/permissions.
- Bicep-managed Ubuntu VM scale set, default one instance, with Azure load balancer.
- Separate application services via Docker Compose, behind Caddy path routing.
- Intended portal: tools.team1833.org.

This describes repository configuration, not verified live Azure deployment state.
After team approval, BeanCAM should integrate with the shared hosting/login rather
than create another independent production account system. Permanent files require durable storage that survives
application/container replacement; the storage implementation is still undecided.

AutoCAM references:

- Announcement: https://www.chiefdelphi.com/t/presenting-autocam-an-automated-caming-platform/522488
- Web application: https://github.com/AutoCAM-FRC/Website
  (the former AutoCAM repository URL redirects here).
- Fusion runner: https://github.com/AutoCAM-FRC/Runner

AutoCAM's plate nesting and Fusion CAM pipeline are useful implementation references.
Its multi-team accounts, broader resource management, tube pipeline, and manufacturing
tracking do not define BeanCAM's scope. Existing Website/Runner code in this workspace
is a starting point, not evidence that all BeanCAM requirements are implemented.

The inspected BEANParts upload was version 0.13.1-alpha.1: Next.js/React/TypeScript,
local SQLite persistence, Onshape/Drive integration, and local/LAN access. BeanCAM
does not require a BEANParts rewrite or integration for its initial STEP-upload flow.

## Implementation status

The user selected 1833-26-4005B, 4003, and 4001 as representative test parts and
authorized using the currently running local BEANParts app to obtain them. The
local checkout is /Users/adityameduri/Downloads/BEANParts-main (port 3001).
Its saved library contains 1833-26-P-4005B and 1833-26-P-4001; 4003 was not found
in the loaded part records during inspection. STEP retrieval for these selected
parts is still pending; do not substitute 4005 for 4005B. Keep real CAD files local
and out of Git. Reading/exporting test parts does not authorize changes to BEANParts.

This conversation established scope and architecture direction. It did not authorize
deployment, select final machining defaults, or verify generated CNC output. Inspect
current code and local instructions before implementation; preserve existing work.

## Current local development checkpoint

User authorized implementation, with light mode and a functional prototype using
the real application structure. Separate app lives in app/ with BEANParts-style
Next.js/React/TypeScript and SQLite. Uploaded test files 4001, 4004-R1, and 4005
were obtained locally and copied into ignored app/data/test-parts/. These replace
the initial requested test set for initial implementation; 4005 is not 4005B.
Real STEP worker parsing and browser imports passed for all three; TypeScript
check passed. Arrangement and saved setup API are implemented; browser save/reopen
verification remains pending after local server stopped. Attempting restart via
exec returned listen EPERM on 127.0.0.1:3002. Fusion connection and actual CAM
exports remain unimplemented. See app/README.md for exact limits.

## Continued development checkpoint — October 23, 2026

Connected the preparation UI to persistent generation APIs: template/post upload
and selection, saved machining configuration, queue submission, live runner status,
job failures/cancellation and artifact downloads. Fixed job INSERT column count.
Browser and server now share layout geometry, packing and validation functions.
Added isolated route-handler tests covering persistence and queue failure paths;
these pass, as do TypeScript and Python syntax checks.

Fusion runner now builds an exact stock solid and checks actual stock/WCS against
the reviewed lower-left/top coordinates. Fixed operation error checking against
the installed Fusion API. This remains unexecuted in Fusion; template feature
coverage, real NC and editable archive round-trip are not yet validated. Matching
local credentials were generated in ignored files with setup:runner. No add-in
installation or team deployment was performed. See app/fusion/README.md.

Live app restart still returns listen EPERM on 127.0.0.1:3002 in this environment.
API tests run real handlers directly without a listening port. Earlier implementation
checkpoint statements above are historical; this checkpoint records newer work.

A clean Next.js production build also passes after rebuilding stale .next output.

## Arrangement and automatic workflow checkpoint — October 23, 2026

The default UI now follows parts/quantities → stock dimensions → Create CAM.
Create CAM nests the real projected shapes in a background worker and automatically
submits a validated frozen layout when template/post configuration is available.
Missing configuration leads to reusable Machine settings; it never fabricates CAM.
Manual review is optional, with dragging, snapping, rotated bounds, sheet tabs and
assignment, adding sheets, unplacing copies, keyboard nudging, undo/redo, and
shape/clearance highlights. X/Y uses a lower-left origin matching the runner.

Nesting tests permitted rotations to compact the occupied area, using conservative
raster silhouettes, configurable cutter/operation spacing, and additional sheets.
It is heuristic and bounded, not optimal packing. Enclosed cutouts are reserved.
The grid starts at 1 mm and coarsens for large sheets. Tool/operation metadata is
entered once in Machine settings and must match the CAM template; automatic
extraction of cutter/lead geometry from Fusion templates remains unimplemented.

Independent operation remains mandatory for now. No BEANParts code was changed.
Future module integration is an architectural target, not a current dependency.

TypeScript, production build, shape/history and API tests pass, including retained
machine settings and angled job snapshots. All three real parts pass nesting with
three copies each. Runner placement math passes 42 axis/rotation combinations.
Browser interactions remain unverified: this session still cannot open port 3002,
and the attempted isolated headless browser could not launch. Real Fusion CAM,
postprocessing and archive reopening remain unverified.

## UI direction and implementation checkpoint

The user requested BEANPARTS-UI-REFERENCE.md as the styling source, with Create CAM
and Saved Files as the two main horizontal tabs. Creation now places a compact
selectable STEP/quantity table beside stock inputs on desktop, stacking on mobile.
Saved Files contains searchable setups, source STEP downloads and generation
status/downloads. Machine settings is a separate header control. The app remains
light mode and independent of BEANParts. Browser visual checks require restarting
the running production process after building these changes.

## STEP viewer checkpoint

Reused BEANParts CadScene renderer and camera controls for a lazy-loaded 3D dialog
in BeanCAM. Click an input thumbnail/name or saved source filename to open it.
Supports orbit, pan, zoom, Fit, top/isometric, projection switching, expanded view
and original STEP download. Uses existing parsed meshes. Exact edge/face measurement
is unavailable because BeanCAM does not yet retain the topology data it requires.
Viewer styling is adapted to light mode. Live WebGL interaction still needs testing.

## Appearance and integration clarification

Standalone BeanCAM defaults to light mode, with a persistent light/dark switch.
Dark mode uses the actual BEANParts dark palette. Theme is exposed through the
root data-theme attribute; the reusable toggle accepts a controlled host theme
and change callback for eventual BEANParts integration. No BEANParts changes or
live shared authentication/data integration are implemented by this UI work.

Future hierarchy remains Bean Tools → BEANParts → BeanCAM module. Existing BOM
STEP files should be usable for CAM; generated NC records must eventually link
all contained parts and quantities through a many-to-many mapping. Fusion stays
a separate processing service. Local uploads and independent testing remain usable.

## Repeated STEP preview fix

Fixed cached CadScene initialization while its native dialog was still hidden:
zero canvas width could create invalid camera values. The scene now mounts after
showModal, skips zero-size fitting/rendering, and fits on the first visible resize.
Production build passes. Regression tests exercise real Three.js geometry/cameras
with a stub GPU for all three local STEP meshes, twice each, through hidden mount,
open, resize and cleanup. Live browser/WebGL confirmation remains pending.
Run `node scripts/test-viewer.cjs` from app/ with local test meshes loaded.

## Live browser and thumbnail checks

Live browser checks exercised all three STEP preview dialogs, top view, projection
switching and Fit; 4005 rendering was visually confirmed. No console errors were
reported during those checks. Shape nesting, undo/redo, save/search/reopen and dark
mode persistence across reload passed. A separate Browser test — plate layout setup
was saved using two 4004-R1 copies and 5.588 mm stock; existing setups were preserved.

Added automatically visible static isometric mesh thumbnails using BEANParts'
projection/shading implementation, with no per-row WebGL contexts. All three test
meshes produce finite SVGs; build passes. Running production process still serves
the earlier UI until restarted, so new thumbnail browser confirmation is pending.

## Create CAM readiness and preparation

Create CAM now checks selection, thickness compatibility, stock margins, material,
external cutter diameters, template and post before nesting. Shows actionable
readiness messages and a button to use the selected parts' common thickness.
Stock can display/input mm or inches, retaining internal mm on unit switches.
Prepare layout only validates/nests without submitting any Fusion job, enabling
independent testing before Fusion is ready. A submitted job's real processing
status and downloads stay visible on Create CAM. Backend generation validation
continues to enforce layout/configuration. Browser checks of these new controls
require restarting the production app.

## Supplied tool library and focus materials

Imported the exact 6,624-byte local copy of BEANLibrary04-20-26 (1).tools (matching
uploaded filename/size), preserving its original archive in the ignored SQLite
assets store. There are 13 cutters; focus on TTB single-flute 4, 5 and 6 mm tools.
User specified priority materials: polycarbonate, 6061 and 7075. The library has
named 6061 presets for all three focus cutters, named Polycarbonate only for 4 mm,
and no named 7075 preset. Generic defaults are not substituted for missing presets.

User confirmed tool numbers are flexible. BeanCAM assignments are 4 mm → T1,
5 mm → T2, 6 mm → T3, editable/persistent separately from original T7/T9/T10.
Machine settings displays exact preset data in mm/mm-per-minute, lets users select
material/cutter references and apply diameter to nesting clearance. Original files
are unchanged. The Fusion template still supplies actual CAM tools/feeds; automatic
assignment of these imported presets and numbering into Fusion operations remains
unimplemented and must be verified during Fusion testing. Do not claim that changing
reference values already changes posted NC. Duplicate active focus numbers fail.

Imported preset values are source data, not machining recommendations or validated
team defaults. Missing material presets remain unresolved. Library importer and
numbering persistence tests pass; no physical machining test has been performed.

## Visible layout preview

Create CAM now includes an always-visible Layout preview panel. Preview layout
nests the selected actual shapes without submitting a Fusion job or requiring a
template/post, and displays stock, margins, lower-left origin, sheet tabs and copy
positions/rotations. Users can select copies for details and open the existing
arrangement editor. Matching stock/thickness validation still applies. This is a
nesting preview, not CAM/toolpath simulation. Browser confirmation requires restart.

## Part silhouettes in layout previews

Removed per-part bounding rectangles from the arrangement editor. Both layout
views now outline the actual painted silhouette (including visible through holes)
and highlight the shape itself on selection. Fixed opposing projected top/bottom
triangle winding that could cancel the SVG fill and leave only bounding rectangles.
The only rectangles retained represent the stock sheet and its edge margin.

## App-owned tools, materials and operation templates

User authorized editable tool profiles, per-tool material profiles and operation
templates in BeanCAM, following the Valor/AutoCAM approach. Settings now provides
three editors with SQLite persistence/revision conflicts, library-to-profile copy,
manual flat end mills, geometry/number edits, material feeds/speeds/depths/coolant,
and source-operation selection/order/tool assignment/numeric overrides. Base Fusion
templates remain required for geometry selection and unexposed workholding rules.
No new machining defaults have been approved.

Copied the existing real 4/5/6 mm tools into saved app profiles as T1/T2/T3 using the
browser; their explicit 6061 presets and 4 mm Polycarbonate preset were retained.
Missing material presets (including 7075) remain unset. Save/reload and editor tabs
were checked in the browser without creating a real CAM job; no console errors
were observed. No base template or operation template has been selected for use.

Generation resolves profiles by stock material and freezes the values in the job.
Runner capability negotiation prevents old add-ins silently ignoring app settings.
The updated runner embeds the selected tools/cutting values into a temporary base
XML template before import. Pure API/XML regression tests and production build
pass. Real Fusion execution, posted numbers and archive reopening remain untested.
The updated app is running on 127.0.0.1:3003 for browser checking; the older external
3002 process could not be stopped by this environment. No BEANParts changes.

## Agreed plate operations and workholding — October 24, 2026

User confirmed Fusion Bore for bore features, 2D Adaptive Clearing for pockets,
and 2D Contour for pocket wall finishing and internal/outside contours. No 2D Pocket.
Adaptive leaves radial stock for the separate finishing pass. The allowance and
finishing cutting values remain undecided and must stay unset. The diameter cutoff
separating large circular pockets from bores is undecided; do not invent one.

6061/7075: 4 mm for bores; prefer 6 mm for other features, falling back only to 5 mm
when 6 mm does not fit. Flag features neither cutter can machine. Polycarbonate
uses only 4 mm throughout. Tool numbers remain editable (currently T1/T2/T3).

Toe clamps secure the sheet; wood screws through part holes secure parts to the
wasteboard. No extra clamp allowance, tabs or onion skin. Run all bore files,
stop at that file boundary to install screws, then run adaptive roughing, pocket
finishing, internal contours and outside contours last. Export numbered NC files
per stage/tool/sheet, one editable F3D per sheet, and run-order instructions.
Separate files provide the screw stop; no M0 in a combined NC file is required.

Implemented a saved BEAN plate recipe draft, material-driven tool candidates,
role/strategy mapping, unset radial allowance and separate per-material finishing
profiles. Server freezes stage order/workholding/output rules. Updated runner code
posts mapped operations by stage/tool and emits run instructions. Server validates
complete archives/NC groups/operation coverage and screw-stop placement atomically.
Older queued jobs retain their original output contract. New split-output jobs
require an updated runner capability.

Remaining limit: Fusion feature-fit recognition for automatic 6→5 selection is not
connected. The pure selector is tested with known feature limits; aluminum recipes
with both candidates are blocked in readiness and generation instead of guessing.
No successful real Fusion generation, split posting or geometry coverage is claimed.
Production build and API/recipe/XML/output/placement tests pass. User wants updates
on port 3002; do not use another port as the normal updated application.

## Feature adapter and Windows connection preparation — October 24, 2026

User asked to add the remaining items, then reported a Windows computer with
Fusion installed ready to test connectivity. Preserve the active implementation
work and use that Windows machine as the runner, with the Mac still hosting the
standalone web app on port 3002. Mac en0 address observed: 10.50.200.47. It is a
current LAN address, not a permanent hosting address. Existing server listens on
127.0.0.1; user must restart with --hostname 0.0.0.0 --port 3002 for Windows access.

The feature adapter is now implemented, superseding the earlier blanket aluminum
generation block. It reads supported resolved planar CAD faces/closed loops from
the template, tests transient B-rep offsets (internal opening/external closing),
and creates per-feature operations with the preferred fitting 6/5 mm cutter.
Polycarbonate has only 4 mm candidates. It includes radial stock, depth/flute reach,
and explicit review failures for unsupported/nonplanar/open/ambiguous geometry.
No new feeds/speeds, roughing allowance or finishing values were invented.

New jobs require feature-fit-v1. Per-sheet version-2 manifests record parent stage
coverage, individual features, selected tools, fit comparisons and empty selections.
Server validates preferred-tool evidence plus all split-output requirements.
Analytic geometry, SDK-shaped adapter flow, API/manifest and syntax checks pass.
The real Fusion CAD kernel, geometry coverage, generated toolpaths, post processing
and editable archive remain unexecuted; mocks are not live Fusion verification.

Prepared a credential-free Windows runner ZIP with all Python modules, manifest,
configuration example, local HTML configuration helper and setup guide. User copies
their private config directly to Windows and imports its key locally in the helper;
do not print keys or include real config.json in packages. Connection-only mode
sends authenticated heartbeats, never claims jobs, and displays connected/test-only
in BeanCAM. Both client polling and server no-claim behavior are tested separately.
No actual Windows/Fusion connection has yet been confirmed.

## Visible Fusion queue and included parts — October 24, 2026

User confirmed automatic start when the Fusion runner becomes available and asked
for visible queued jobs plus part titles/part numbers and quantities per setup.
Saved Files now includes a dedicated active queue with submission time, position,
part/quantity lists and cancellation, plus separate generation history. Create CAM
links to pending jobs and displays active-generation contents. Runner label shows
Offline/Ready/Busy. Existing polling/automatic claims remain in use, with a stable
submission-order tie break. Compatible jobs can pass incompatible waiting jobs.

Saved setups display/search part names and quantities; new saves freeze names and
older saves fall back to the source library. Job lists expose only compact frozen
part summaries, not full mesh snapshots. API tests cover offline multi-job
persistence, ordered pickup, quantities and frozen names. Full test suite and
production build pass. The current 3002 process could not be restarted: stopping
it returned operation not permitted. Changes require a local app restart; live
UI confirmation and real Fusion processing remain unverified for this update.

## Separate queue and completed tabs — October 24, 2026

User requested separate navigation for Queue and Completed setups. Queue now shows
only waiting/running generations, and Completed setups only successful generations
with their downloads. Both retain included part names/numbers and quantities.
Saved Files retains saved drafts, original STEP files and failed/cancelled history.
Search applies within each view; queue status filters are limited to active jobs.
This supersedes the preceding queue-in-Saved-Files layout. The existing local
process still requires a restart to serve the updated build.

## Compact creation copy and error banners — October 24, 2026

User requested removal of the stock-panel nesting explanation, effective spacing/
Fusion-offline line, and deselection-retention explanation. Removed these lines.
The selected-copy count remains in the parts table footer.

Create CAM now uses dismissible bottom-right banners for validation issues and
action errors, including thickness mismatch and STEP import failures. Validation
updates with current inputs; dismissing it does not bypass validation. Create CAM
and Preview layout can be clicked to surface blocking errors. The former inline
readiness panel and page-bottom warning strip are removed. Success/progress
messages use the same notification area. Settings retain their spacing value.

User also requested removing the Create CAM subtitle ("Choose your parts. Set your
stock. We’ll handle the arrangement.") and the Queue explanation about automatic
submission order/offline retention. Removed both; automatic processing is unchanged.

Removed the requested workholding explanation paragraph from CAM profiles. The
underlying toe-clamp/screw workholding rules and generated run instructions remain.

## Default grblHAL post — October 24, 2026

User selected grblHAL as the main/default post and authorized importing its CPS.
Imported the unchanged grblHAL.cps from Dietz0r/grblHAL_Fusion360_Post_Processor,
linked by the grblHAL project's PostProcessors README. Source Git blob SHA:
c6436421044548bc81a21df239325e8625bc3d0e; 58,714 bytes; SHA-256:
c700427e96144bee9bf088313403a8dad09aa1ef4a214f59f6c1ae3e90a44971.
Local original is app/data/posts/grblHAL.cps. Its permanent SQLite asset ID is
e1e3e307-b4d9-4188-852a-4b0a3301d49a. The import utility submits the file through
the asset-upload handler, deduplicates identical bytes, stores default-post, and
updates only the existing machine post selection. Job snapshots are unchanged.

The app selects this default on initial load even before a CAM base template is
configured. The selector remains editable; no base template was invented.
Upstream labels this community post experimental. Source properties are unchanged;
real Fusion postprocessing and router verification remain pending.

## Windows Fusion connection confirmed — October 24, 2026

User reports the Windows Fusion connection is complete and verified. Treat runner
connectivity as user-confirmed. Actual CAM generation, feature coverage, posted NC
and editable F3D validation remain pending. Next prerequisite is a Fusion-exported
base template containing Bore, 2D Adaptive Clearing and 2D Contour; the existing
reference plate template uses Drill and 2D Pocket and does not match the agreed
recipe. The user has been asked to supply a suitable exported template.

User subsequently confirmed template upload. Local assets inspected: uploaded
V1perations.f3dhsm-template contains Bore1 (bore), 2D Adaptive Roughing1
(adaptive2d), and 2D Contour2/2D Contour3 (contour2d). Machine settings select
the uploaded template and grblHAL post, but no app operation profile is selected.
The saved BEAN plate recipe still has an empty base and all source mappings -1;
radialStock is now 0.1 mm in saved user settings. Material finishing profiles are
absent. Contour roles/geometry coverage and profile mapping must be checked before
claiming the agreed five-stage recipe is configured or validated.

User clarified uploaded template roles: 2D Contour2 is pocket wall finishing;
2D Contour3 is the outside contour. Bore1 and 2D Adaptive Roughing1 retain their
matching bore/pocket-roughing roles. No dedicated internal-cutout contour source
has been identified; do not treat the outside contour as covering internal cutouts
without verifying its geometry selections. This clarification records intended
roles, not completed profile mapping or successful Fusion generation.

Latest user clarification: internal cutouts use Adaptive Clearing only, without a
separate internal contour or finishing pass. This supersedes the earlier five-stage
recipe's dedicated internal-contours stage. Pocket wall finishing remains 2D
Contour2; outside profiles remain 2D Contour3 and run last. Implementation/profile
migration to distinguish adaptive-only internal cutouts from finished pockets is
still pending; do not apply pocket radial stock allowance to through-cutout walls
without addressing the absence of a finishing pass.

## First Windows generation diagnostics — October 24, 2026

On the user's request to test a part, local SQLite showed fresh processing-mode
heartbeats from bean-fusion-windows, and three recent real failed attempts on one
4004-R1 placement. Failure is before toolpaths: actual WCS Z 3.175 cm versus stock
top 0.5588 cm. No completed output was observed. Runner now explicitly reapplies
SolidStock and stockSolids on the created setup (Autodesk's SetViseOrigin sample
notes inherited setup stock defaults), then processes events before readback.
The strict origin check remains. Placement/connection checks and package syntax
checks pass; this proposed fix still requires Windows installation and a real retry.
Updated the existing Windows runner Library ZIP; private config remains excluded.
No additional live generation was submitted by this inspection.

Latest Windows retry also failed the WCS check with stock thickness 3.175 mm
and actual WCS translation Z=3.175. This identifies a units mismatch in our
validator on the tested Fusion build: CAM WCS translation is reported in mm,
whereas Design stock BRep bounds are cm. The prior stock-reapplication change did
not resolve it. Corrected the WCS expectation to mm, retaining cm bounds checks;
added finite/shape/rotation checks and explicit expected/actual diagnostics.
New test-fusion-stock.py covers the Windows trace, multiple thicknesses and rejects
wrong XYZ origins, 10x scale, rotations and malformed/nonfinite matrices. Stock and
placement checks pass; updated ZIP still needs installing and a live retry.

Latest two real Windows jobs (19:35:29Z and 19:36:07Z) passed the initial WCS
check and reached toolpath generation; failed with Missing or invalid generated
toolpaths. Stock thicknesses were 3.175 and 6.35 mm. The initial origin blocker
is therefore passed on these runs, but no successful generation/post is confirmed.
Uploaded XML inspection shows empty CadCurveChain structures for Adaptive pockets
and both Contour selections. Current runner reports only a generic operation
failure; actual Fusion operation diagnostics are needed to confirm exact causes.
Automatic geometry assignment remains a concrete gap for this template; importing
it alone does not establish feature selection for new STEP parts.

User reports Bore says no machinable faces/misaligned axes/bad tool orientation,
and part is visually too low in generated stock. Found runner replaced imported
occurrence.transform2 with the sheet transform, losing native-to-STEP-world mapping.
Updated it to compose layout * imported transform. It now reads actual precise
BRep bounds before moving (compares STEP world coordinates to browser geometry)
and after moving (compares XYZ, extents and thickness to reviewed placement), stopping
before CAM with expected/actual cm diagnostics on mismatch. No bounding-only
registration or arbitrary Z shift is applied. Test suite covers 42 axis/layout
combinations and 126 imported rotation/translation compositions plus low-part
rejection. Stock and connection tests also pass. Updated runner ZIP version 3 in
Library retains credentials exclusion. Real Windows placement and Bore retry remain
pending; empty template selections are still a separate unresolved issue.

## Current handoff and source sync — October 24, 2026

Latest inspected Windows retry passed the new origin and part-bounds checks and
failed during toolpath generation. User reported no machinable Bore faces. Automatic
CAD geometry selection is incomplete: empty template chains do not select new parts.
No complete real generation, posted NC or reopened editable F3D is verified.

Windows test machine is no longer available. User is moving Fusion to a separate
Mac on the same LAN; replacement-Mac installation/connectivity is not yet verified.
Start it in connection-only mode and inspect queued jobs before enabling processing.
Use PROJECT-STATUS.md for the concise current checkpoint; older historical sections
above can describe superseded implementation limits and operation policies.

User requested status and all current code synced to AudiMango/BeanCAM. Original
Mac sources are now available. App npm tests, seven Python runner checks and a
production build pass. Full standalone app sources and docs are prepared for one
source commit; upstream Website/Runner local edits are preserved as reference
patches with base commit IDs. Private configuration, environment files, SQLite,
user CAD and generated output remain local. No runtime restart or deployment.

## LAN layout preview fix — October 24, 2026

Live browser on http://10.0.0.168:3002 showed Preview layout failing with
crypto.randomUUID is not a function. Insecure LAN HTTP does not expose that API.
Added shared newId using native randomUUID when available, otherwise cryptographic
getRandomValues with UUID v4 bits. Nesting worker, arrangement copies and profile
editors use it. Added a nesting regression without randomUUID; full npm tests and
production build pass. React review confirmed direct imports and no hook changes.
Attempt to stop port-3002 server PID 90293 returned operation not permitted, so the
running app still requires a manual restart before live-browser verification.

## Bore recognition first stage and corrected cutout policy — October 24, 2026

User confirmed through-pockets and internal cutouts ALSO get Adaptive Clearing
followed by a finishing Contour. This supersedes the earlier adaptive-only cutout
rule. User approved 7.5 mm inclusive as the Bore upper cutoff, using the 4 mm tool.
Larger circular openings require Adaptive plus finishing; too-small holes review.

Replacement Mac has now connected and processed jobs. Latest inspected job at
22:12:24Z failed at toolpath generation with the same missing geometry issue.
User confirmed LAN layout preview worked after the UUID fix; generation reached
the runner successfully. No full end-to-end CAM output is verified.

Added bore_recognition.py as the first automatic CAD selection stage. It recognizes
complete Z-aligned cylindrical through holes from placed BRep bodies, excludes
external bosses and partial cylindrical corners, combines split cylindrical faces,
selects holes above 4 and up to 7.5 mm, and defers larger openings to future pocket
selection. Small/blind/stepped bores fail with review diagnostics in this initial
scope. It checks actual 4 mm tool diameter and flute reach, assigns explicit face
geometry and disables same-diameter expansion. No Manufacturing Extension is used.
Applied after template operations are imported, with a single Bore source per
sheet restriction. Added operation names/errors to failed-toolpath diagnostics.
SDK-shaped recognition tests and connection checks pass. Real Mac Fusion selection
API behavior and generated Bore paths still need a retry; pockets/contours still
need their own automatic geometry selection and remain full-generation blockers.

## Optional pocket finishing — October 24, 2026

User corrected the earlier adaptive-only rule: pockets, through-pockets and internal
cutouts get Adaptive plus finishing Contour. User approved an inclusive 7.5 mm Bore
cutoff for the 4 mm cutter. The newest Bore recognition implementation exists in
the development Mac/runner package; this repository checkpoint does not add it.

Added a per-BEAN-operation-template "Finishing pass for pockets" checkbox, enabled
by default for existing templates. Turning it off omits pocket-finishing and the
legacy internal-contour finishing stage from new resolved jobs, sets Adaptive
radial stock to leave to zero, and no longer requires separate finishing values
or a roughing allowance. Saved source mappings, allowance and finishing profiles
remain available for re-enabling. Outside contour is unaffected. The choice is
validated, persisted and frozen with the resolved operation list in each new job.
Tests cover on/off/default behavior, persistence, unmapped disabled stages, missing
finishing profiles, zero-stock overrides, clearance and artifact coverage.

This change was prepared against GitHub in a cloud workspace because the original
Mac environment is unavailable. Applying it to port 3002 and live Fusion testing
remain pending. Automatic pocket/cutout geometry recognition remains unfinished.


## Pocket recognition and local test host — October 24, 2026

User approved pocket/cutout recognition and may move test hosting to the current
computer. Work began in a cloud workspace; user then reconnected the original Mac.
Finishing toggle changes from GitHub were brought into the Mac checkout while
preserving the LAN UUID fix, latest Bore code, private config and saved data.

New BEAN profile snapshots freeze geometrySelection=plate-brep-v1 and a 7.5 mm
Bore cutoff. Runner 0.4 recognizes simple closed blind floors and through-cutout
bottom loops, excludes Bore-size circles, checks straight walls reaching stock
top, deduplicates per part instance and uses exact planar regions for cutter fit.
It applies the same boundary to Adaptive and optional wall finishing, explicitly
sets stock-top-relative CAD depth and checks selection readback. Open, stepped,
island-bearing, sloped, tapered or curved-floor geometry needs review in this
initial scope. Bore still initially supports simple through holes only.

New recipes use Bore, pocket roughing, optional pocket finishing and outside
contour. The legacy internal-contour enum remains for old queued jobs, but its
separate stage is omitted from new BEAN jobs to avoid duplicate cutout finishing.
With finishing disabled, new jobs omit finishing and use zero radial stock. Axial
stock is zero for these floor-depth-aware pocket operations. No cutting presets
or finishing feed values were invented. Old snapshots remain unchanged.

New capability plate-recognition-v1 prevents older runners claiming recognition
jobs. Added analytical/SDK-shaped tests for pocket kinds, circle cutoff, split
arcs, repeated instances, unsupported geometry, explicit depth/side, matching
finish boundaries, 6/5 candidates and polycarbonate-only 4 mm. Npm and Python
checks pass on the Mac. Real Fusion kernel/toolpath/post/archive verification is
still pending. Outside source selection remains unresolved in the uploaded
template, so complete automatic CAM is not yet verified.

Added start:lan and test:runner scripts. Fresh isolated-host startup and HTTP/API
smoke tests passed in the cloud workspace. The original Mac remains the data host;
no saved parts, presets or jobs were migrated. Its saved BEAN recipe is still
unmapped and not selected, and finishing settings remain unset; configure it
before a recognition test. Template-only submissions keep their legacy behavior.

Mac production build and real HTTP checks passed for /, /api/workspace and
/api/processing. Started the updated app on 0.0.0.0:3002; current LAN IP is
10.0.0.185 (supersedes the earlier 10.0.0.168). Original saved jobs and recipe
remain present. The updated runner package's helper uses this current LAN URL.

## Hosting and SSH clarification — latest user update

The user confirms BeanCAM is running on the Mac desktop. This computer has SSH
access, allowing runner files to be updated through the terminal. Use that access
for runner maintenance rather than assuming updates require manual ZIP transfer.
Preserve the runner's private config and the desktop's saved application data.
Verify the SSH destination, installed add-in path and current desktop app URL
before making a remote update. The previously recorded 10.0.0.185 address is
historical until checked against the desktop. This update records the user's
reported setup; no SSH connection, file transfer or Fusion restart was performed.


## Desktop Fusion checkpoint — October 25, 2026

Current status is recorded at the top of PROJECT-STATUS.md. Desktop host is
10.0.0.222:3002; active add-in is Documents/BeanCAM-Windows/BeanCAM. SSH updates
are performed by the user in Terminal because direct SSH in this assistant
session is blocked. Preserve the desktop database, private config and startup
manifest. The local runner URL is 127.0.0.1:3002 on that desktop.

Latest actual retry passed import, placed-bound checks and stock/WCS checks,
then raised repeated blind/stepped-bore review diagnostics for 5.004 mm holes.
The PointContainment enum issue is therefore passed on this run. The diagnostic
does not establish that the holes are truly blind: inspect actual cylinder Z
extents, part/stock thickness and topology. Do not remove the check or invent
machining depth. Complete toolpaths/posts/F3D remain unverified. Progress bars,
more detailed reporting, task document cleanup and dedicated credential-redacted
runner logging are implemented locally; desktop UI deployment remains unconfirmed.
