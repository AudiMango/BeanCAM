# Development history and lessons

Curated from the project record through October 25, 2026. This explains decisions
and failure modes; [status](../PROJECT-STATUS.md) determines today's outcome.
The full chronological notes are in [archive/](archive/README.md).

## 1. Focused standalone app and eventual host ownership

The project began with AutoCAM Website/Runner references, then narrowed to a
BeanParts-style standalone plate application. The maintained implementation is
`app/`, not those reference checkouts. It adopted Next.js/React/TypeScript, local
SQLite, a compact light/dark interface, real STEP input and Fusion as CAM engine.
BeanParts remained the owner of inventory/BOM/manufacturing tracking. Eventual
integration was agreed as Bean Tools → BeanParts → BeanCAM, with Fusion separate.

Initial test CAD changed from the originally requested set to locally obtained
4001, 4004-R1 and 4005. 4005 is not 4005B; do not confuse the filenames. Team CAD
and database files were kept ignored. Historical missing 4003/4005B retrieval is
not a current integration dependency.

## 2. Real layout and reusable profiles

The workflow evolved from manual arrangement review toward select quantities,
stock and Create CAM. Actual projected triangle silhouettes replaced rectangular
packing. The browser worker permits rotation and multi-sheet search; server
validation rechecks the frozen layout. Manual editing remains optional.
Closed cutouts are reserved, and spacing incorporates cutter/allowance/lead/web.
Nesting is bounded and conservative, not optimal or toolpath simulation.

Reusable template/post uploads, imported tool libraries and editable app-owned
profiles were added. Only explicitly named material presets are imported;
missing cutting values stay unset. Profile revisions protect edits and resolved
machining values are frozen per job. Source library assets are not edited.

LAN HTTP exposed missing `crypto.randomUUID`. A shared `newId` fallback using
`getRandomValues` fixed nesting/editor/profile creation on an insecure local origin.
A cached 3D viewer could initialize at zero width inside a hidden dialog; delayed
mount/fit and finite-camera guards fixed repeated opens. Preserve those regressions.

## 3. Windows placement/WCS diagnosis, then Mac desktop

Early Windows runner jobs failed placement/stock/WCS checks. The implementation
was comparing Design geometry units with CAM WCS translation behavior incorrectly.
A separate tested WCS treatment was retained. The runner also replaced the imported
STEP transform, losing native-to-world placement. It now composes the reviewed
layout transform with the original occurrence transform and validates precise
bounds before and after movement. No arbitrary Z correction is applied.

Testing later moved to the Mac desktop at 10.0.0.222, hosting both app and Fusion.
Earlier .168/.185 addresses and Windows-runner notes are historical. SSH initially
failed, then password-authenticated SSH became available. Credentials belong in
private configuration; none are part of this handoff. Installed manifest/config
must survive source updates, especially the desktop's run-on-startup setting.

## 4. Empty template selections and actual geometry recognition

Reaching native toolpath generation did not mean the model was selected. Imported
Adaptive/Contour operations had empty chain selections. Template-only generation
could bypass the new recognizer if no mapped app profile was selected. A mapped
BEAN recipe with matching source operations was required; copying a template alone
was insufficient. Automatic BRep selection was implemented for Bore, supported
closed pockets/through-cutouts and outside contours.

Part 48 was the principal live example: a 6.35 mm plate, internal lightening and
circular through cutouts, clearance holes and outside contour. Reported clearance
size was about .196 in, but actual STEP diagnostics showed ~5.004 / 5.105 mm
cylindrical faces. Do not replace measured geometry with the conversational size.
Some hole cylinders ended above the plate bottom because of an underside conical
transition. The user clarified Bore should default through unless specified.
Bore now uses explicit stock-top/bottom heights while retaining alignment/reach
checks. It does not add a countersink operation or infer general blind machining.

The recipe maps Bore → Adaptive → optional pocket Contour → outside Contour.
Earlier separate internal-contour logic was retained only for old snapshots.
Pockets/internal cutouts were clarified to support finishing, then the finishing
pass was disabled for the initial Part 48 test because separate finishing settings
were not ready. Disabled finishing leaves zero roughing radial stock.

## 5. Online runner was not an executing Fusion handler

A started/cancelled job could leave the add-in BUSY while heartbeats still said
online. Lease-loss handling now clears unstarted work; executing handlers own
CURRENT until cleanup. Retained unique custom events, job IDs and stale-event
checks prevent old callbacks from acting on newer work. `fireCustomEvent` returned
False during a run that still delivered an event: False alone is not a failure.
Unstarted dispatch retries and times out after 60 seconds.

Status formerly said "Importing geometry" at claim time. It now says "Waiting for
Fusion task handler" until real handler stages execute. Connectivity does not
prove handler entry. Dedicated redacted logs record both. Runner documents close
automatically; `keepFailedDocuments` enables debugging retention. The user allowed
force-restarting Fusion without saving, but that permission was specific to this
test desktop. See the operations warning before applying it to other machines.

## 6. A successful job still cleared the wrong stock

The first complete Part 48 NC was inspected in gSender. Its pocket Adaptive paths
cleared external stock rather than the internal openings. **Valid toolpath status
and successful posting were not sufficient geometry validation.**

Closed through-pocket selections had not explicitly chosen the machining side.
The fix projects exact BRep edges into a hidden native sketch, requires one closed
profile, selects the appropriate outside-loop boundary with `AlwaysInsideSideType`,
disables stock contours and verifies inside-side readback. Internal finishing
chains are reversed appropriately. Preserve this behavior and its tests.

The corrected job `3c06fcb9-33c7-486e-8b54-386c0515ae21` is titled
"Part 48 - INSIDE pocket correction". Older bad outputs were preserved rather
than overwritten. Do not equate a historical `complete` status with approval to cut.

## 7. Default 4 mm, accepted 2D preview and explicit removal

The user requested 4 mm throughout unless maximum cutter diameter is selected.
This became a saved/frozen strategy, preserving 6→5 mm geometric preference only
for maximum-mode aluminum non-bore features. Polycarbonate/Bore remain 4 mm.
Retained job `5f15994e-76bc-4ba6-a1f4-186b1e671f9e` completed with current 4 mm T2.
Tool numbering is profile-defined; imported library draft/completeness issues
previously changed which numbered tool was resolved. Never infer tool number
from diameter alone.

A simple static top-down NC viewer was built and accepted as the final preview
scope. It reads posted files over frozen geometry, with travel toggle, pan/zoom
and fit. It is deliberately 2D; source STEP remains a separate 3D viewer.
Unsupported NC modes stop preview; no stock-removal or collision simulation exists.

The user requested removal with a popup and checkbox. Generation/output-set,
saved-setup and original-STEP removal were added with dependency guards. The user
explicitly allowed everyone on the local test app to remove; future shared-host
admin-only deletion was not revoked.

## 8. Final app review and documentation handoff

The app review removed outdated UI development notes, corrected stale cutter copy,
fixed failed upload batches leaving hidden partial records, blocked missing-source
saved setups, expired abandoned running leases on status polling and strengthened
NC expression/axis rejection. It also separated successful removal from refresh
failure in UI feedback.

A fresh actual Fusion Part 48 generation completed with five valid/nonempty
outputs. The live workflow, both themes, search, save/reopen, preview and checkbox
removal were exercised. Only review-created setup/job/output records were removed;
original three sources and six complete generations remained. Full tests/builds
passed. Exported F3D reopening and physical machining remain unverified.

The user then chose preparation for BeanParts integration and clarified that
another AI agent will implement it. This handoff consolidates current documentation
and preserves the development record; it does not add integration code or claim
shared login, production hosting, stable host contracts or general machining approval.

## 9. Machining review and material defaults

Bore template/NC review retained its settings; interpreting the template ramp
versus posted helix still requires native review. Pocket review confirmed Adaptive.
The user set aluminum pocket maximum stepdown to 0.08 in (2.032 mm), current
4 mm/6061 cutting feed to 540 mm/min, zero stock and no finishing. Pocket-only
overrides preserved shared Bore/outside settings. Native Part 48 NC confirmed
principal levels -2.032, -4.064, -6.096 and -6.35 mm; smaller intermediate moves
remain distinct from full roughing levels.

Polycarbonate received a separate 0.30 in (7.62 mm) maximum via materialStepdowns,
leaving its existing 1900 mm/min feed unchanged. Blind floors retain CAD depth.
Stock/profile length inputs default to inches while storage stays mm. Material
selection became a dropdown without rewriting historical snapshots.

## 10. Optional one-path manufacturing

The user requested one program only when every group uses one cutter. The option
is default off; split files remain alternatives. A temporary reviewed grblHAL
wrapper posts all operations natively, without concatenating programs or changing
the stored post asset. Browser/server/native tool gates and a runner capability
protect eligibility. Backend checks manifest, file and pause policy atomically.

Each group boundary raises Z to established machine home and pauses. Only after
bores does XY also go home for installing screws. Resume restores modes/G54,
returns XY while raised, restarts the spindle with dwell and positions for the
next group before lowering. Explicit G53 commands avoid saved G28 behavior;
modal-aware tests prevent suppressed commands after manual sender jogging.

Native Part 48 job 2e014449-3fe7-46c5-8c76-3692b2565d7e produced six outputs.
Its combined NC had two pauses; all 115,801 cutting XY segments matched the
individual programs. Physical air testing and F3D reopening remain pending.
Run the combined file or individual alternatives, never both for the same sheet.

## 11. 3D toolpath viewer

The user asked to replace the 2D NC preview with a full 3D viewer, read from the
posted NC only, with playback, and only for completed jobs. Rapid limits for time
estimates were set by the user at 200 ipm X/Y and 100 ipm Z (editable). The NC
reader keeps Z, line numbers, feeds, BeanCAM section comments and `M0` pauses;
G19 lead-in arcs and helical bores draw in true 3D; `G53` moves are gaps. Parts
use a TypeScript port of the runner's placement math, checked against
`placement.py`. A real Part 48 one-path output (CRLF, 34,194 segments) read in
about 0.1 s and estimates about 22 minutes. The STEP viewer now shares the same
Three.js setup; its hidden-dialog regression still passes.

## 12. Outside contour on the wrong side

Some jobs placed the outside-contour cutter inside the part outline, not every
time. The runner selected the bottom outer loop as a raw edge chain with
`isReverted: False`; with the template's left compensation the cutter goes to the
left of the chain direction, and that direction follows how the STEP stores its
edges (and reverses when a plate is turned feature-up). The October 25 Part 48
one-path sample shows it: its outside loop runs counter-clockwise and its corner
arcs are concentric with bores at 2.76 mm tool-centre radius, i.e. 4.76 mm corners
cut from the inside. Same class of defect as the earlier external-clearing pockets.

Fix: outside contours (`AlwaysOutsideSideType`) and through-cutout finishing
(`AlwaysInsideSideType`) use the native-sketch selection with outer-loop type and
side readback. Independently, the server rejects completion if any posted
outside-contour cutting move puts the tool centre over a part silhouette, and the
viewer warns on older jobs. Native Fusion verification of the new selection is
required after reloading the add-in.

## 13. Gouge check and crash recovery

The outside-side check was generalized into a gouge check for every stage: posted
NC is replayed against a height map of the placed source meshes (feature-up,
no undercuts), and any cutting move whose tool footprint has material above its
tip blocks publication. Runner disconnects now requeue jobs (3 attempts) and the
runner marks only temporary failures as retryable, so geometry problems are not
retried pointlessly; a Retry button covers the rest.

