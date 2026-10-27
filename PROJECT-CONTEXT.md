# BeanCAM project decisions

October 26 aluminum tool-profile updates: user set 35% stepover for 5/6 mm
cutters in 6061 and 7075 (1.75/2.10 mm). The 7075 profiles remain incomplete
drafts, with other cutting values unset. For 6061 the user reports checked
feeds: 5 mm cutting/ramp 1000 mm/min, 6 mm cutting/ramp 1200 mm/min. Current
saved RPM is 24000 for 5 mm and 17000 for 6 mm. The 4 mm settings are unchanged.
Keep the pocket ramp angle at 2 degrees. No height/stay-down/linking change
was authorized by the settings review.

October 26 feature-up orientation requirement: face countersinks, counterbores,
blind pockets and other partial-depth features upward in the single-sided setup.
Use feature-side geometry rather than arbitrary bounding-box axis handedness;
never mirror parts. Features on opposing sides require review/two-sided machining,
not a guessed face. Orientation does not expand the runner's supported machining
features. Existing generated jobs retain their original frozen geometry.

October 26 Adaptive depth update: user set pocket roughing maximum stepdown
for 6061 aluminum to 0.127 in (3.2258 mm), superseding its earlier 0.08 in
pocket limit. Store this as a 6061 material-specific pocket override; retain
the polycarbonate 0.30 in override and outside-contour 2.117 mm limit.
No 50% stepover change was authorized; 4 mm keeps 1.25 mm optimal load, while
the later 5/6 mm decision above uses 35%.

October 26 three-pass contour update (supersedes the 0.08 in outside limit below):
user authorized three depth passes through 0.25 in aluminum, with short 2 degree
ramps between levels. Outside maximum stepdown is 2.117 mm (approximately
0.08333 in), with even stepdowns. Pocket depth overrides and Bore stay unchanged.
The local BEAN-three-pass-contours template disables alwaysMakeContourRamp and
sets rampAngle=2 deg; maximumRampZStepdown=100 mm removes the separate full-lap
ramp limiter while doMultipleDepths and maximumStepdown still bound each actual
cutting level. Verified posted depths are -2.117, -4.233 and -6.35 mm for Part
4005; the ramp segments between levels are about 60.6 mm long. The original
template remains stored. This is local configuration, not a source-code default
or deployment to another host; physical cutting remains unverified.

October 26 contour clarification: the 0.08 in (2.032 mm) maximum stepdown
also applies to outside contours, not only pocket roughing. Apply an
outside-contours operation override; preserve Bore and shared tool/material
profiles. The polycarbonate 0.30 in exception remains pocket-only.

Optional one-path output decision, October 25: Create CAM may enable "One path
manufacturing" only for a complete BEAN recipe using one cutter throughout.
Default is off. Keep individual stage/tool files and add one alternative combined
NC per occupied sheet; never combine different cutters. Pause between operation
GROUPS, not between each pocket/feature. Every pause retracts Z to established
machine home and stops spindle. Only after the Bore group does XY also park at
machine home for screws. Resume reasserts modes/G54, retracts Z again, returns to
pre-pause XY while raised, restarts spindle with configured dwell and approaches
the next group at raised Z before descending. Uses G53 machine X0/Y0/Z0 (user
confirmed AltMill established home), never G54 work zero or saved G28 park.
Current implementation wraps a compatible reviewed grblHAL post; no arbitrary
custom-command editor. Physical machine execution remains to validate.

Polycarbonate pocket clarification, October 25: maximum pocket stepdown is
0.30 in (7.62 mm) for polycarbonate; aluminum keeps 0.08 in (2.032 mm).
These are maximum depths, not a command to cut below a feature's CAD bottom.
Pocket operation materialStepdowns overrides the common maximumStepdown for
that material only. Bore/outside and existing material feed profiles are unchanged.

October 25 pocket-settings update: user set maximum pocket roughing stepdown to
0.08 in (2.032 mm), cutting feed 540 mm/min, zero radial/axial stock and no pocket
finishing. Applied to the active BEAN initial-test recipe via pocket-only
maximumStepdown override, preserving shared Bore/outside profiles. Adaptive remains
the required strategy. Length inputs default to inches; explicit unit preference
is remembered per browser. In inch mode lengths show in inches except tool sizes
(tool geometry in the profile editor and the Settings clearance cutter diameter),
which stay mm. Feeds remain mm/min in profiles; profile stepdown, stepover and
stock to leave show in inches to 5 decimals; rapid speeds show in in/min (the
user's ipm). Stored geometry/NC contracts remain metric. Fresh installs default to
round inches: 24 × 24 × 0.25 in stock, 5/16 in spacing, 1/2 in margin, 1/16 in
snap (spacing and margin saved in Settings still win).

Current specification, consolidated October 25, 2026. This defines intended
behavior; [PROJECT-STATUS.md](PROJECT-STATUS.md) records verification. The original
chronological notes are preserved in [the archive](docs/archive/PROJECT-CONTEXT-through-2026-10-25.md)
and must not be used as current operating instructions.

## Ownership and scope

BeanCAM is a focused flat-plate STEP-to-CAM application for Team 1833. It stays a
separate app/repository until integration work explicitly changes that. Future
hierarchy: Bean Tools → BeanParts → BeanCAM module. BeanParts owns part records,
BOMs, inventory, manufacturing tracking and eventual job-history presentation.
Fusion remains a separate desktop processing service behind an API; BeanParts
must not need to run Fusion inside its web process.

The user assigned implementation of the main integration to another AI agent.
The current handoff task is documentation of the system, its dependencies,
development decisions and integration gaps. No BeanParts changes or production
migration are part of this documentation task.

Included: flat plates, holes/bores, supported pockets/counterbores, internal
cutouts, outside profiles, arrangements, reusable machining profiles, technical
processing queue, permanent saved files, editable F3D and posted NC downloads.
Excluded: tubes, general 3D machining, purchasing, BOM/inventory management,
manufacturing-completion tracking and direct CNC/router control.

## Feature freeze (user decision, October 27, 2026)

**Do not add new features.** Work is limited to verifying, fixing and simplifying
what exists: native Fusion checks, desktop deployment, physical testing, bug
fixes and UI simplification. A fix should be the smallest change that solves the
problem. New capabilities (for example counterbore/stepped-pocket support,
integrations or new tools) need the user's explicit approval first.

## User workflow and appearance

1. Select/upload STEP parts and quantities.
2. Enter stock dimensions/material and cutter strategy.
3. Create CAM automatically nests and submits a validated frozen arrangement.
4. Follow processing, review posted NC in the 3D toolpath viewer, download F3D/NC/run instructions.

Manual arrangement editing is optional. Machine/template/post/tool configuration
is reusable, not a required manual step for every job. Nest actual projected
silhouettes, reserve enclosed holes, allow configured rotations and extra sheets.
Nesting is heuristic, not guaranteed optimal.

**Matches BEANParts (user decision, October 27, 2026):** BeanCAM uses the
current BEANParts look — dark by default with a light mode toggle, BEANParts
colour tokens for both themes, Segoe UI/Inter type, coral accent line, icon
navigation tabs and teal primary actions. Light mode remains fully supported.
Keep the UI compact and nontechnical.

**Beginner-first UX (user rule, October 27, 2026):** rookie and junior FRC team
members must be able to use BeanCAM. Keep the common path as simple as possible:
plain words over CAM jargon, the fewest visible controls, one obvious primary
action per screen, and advanced machine configuration kept out of the way in
Settings. The UI speaks for itself; no extra notes or comments.

**No slogans, filler text or subtitles (user rule, October 26, 2026).** Let the UX speak for itself. On-screen text is limited to labels, headings, values, status, actionable errors, short empty states and what a destructive action removes. No taglines, eyebrow captions, page subtitles, explanatory paragraphs, disclaimers or on-screen mouse/keyboard hints; put optional explanations in tooltips (`title`) and keep keyboard instructions available to screen readers only.

**Toolpath viewer (user decision, October 26, 2026; supersedes the earlier
"CAM path preview stays 2D only" decision):** completed jobs open a 3D viewer
built from the posted NC files only (no runner changes, no local NC upload).
It shows stock, the frozen part placements and tool-centre paths coloured by
stage, with playback, per-file toggles, pause markers and a G-code readout.
Time estimates assume user-provided rapid limits of 200 ipm X/Y and 100 ipm Z,
editable in Machine settings; acceleration is ignored. One window for now; a
full page may be tried later. Still no stock-removal or collision simulation.

## Machining decisions to preserve

- Default cutter strategy: 4 mm throughout ("Minimize tool changes").
- "Use maximum cutter diameter": Bore remains 4 mm; aluminum non-bore features
  prefer 6 mm, then 5 mm by geometric fit. Polycarbonate remains 4 mm.
- Bore covers supported full cylindrical holes above 4 mm through 7.5 mm inclusive.
  Bore depth defaults through stock unless explicitly specified otherwise; a short
  cylindrical CAD face alone does not request a blind hole. Explicit blind-Bore
  editing is not implemented. Retain stock/body alignment and reach checks.
- Internal pockets/cutouts: 2D Adaptive, optionally followed by 2D Contour wall
  finishing. Intended finishing remains supported, but the current Part 48 initial
  test recipe disables it. Disabled finishing means zero roughing radial stock.
  Do not require or invent missing finishing feeds for a disabled pass.
- Outside profile: 2D Contour, last. No 2D Pocket strategy in the BEAN recipe.
- Closed blind pocket floors use CAD depth; through cutouts use stock depth.
  Plate scope does not mean that every future pocket is through.
- Toe clamps hold stock; wood screws through machined bores hold parts to wasteboard.
  No extra clamp allowance, tabs or onion skin in the current BEAN recipe.
- Export stage/tool NC files per occupied sheet, F3D per sheet, and run-order JSON.
  Run instructions call for screw installation after the last bore file. Default split output has no combined-program M0. The optional one-path mode
  adds the separately specified pause/home sequence.
- Preserve exact reviewed placement, stock and lower-left/stock-top origin in Fusion.
  Missing/unsupported geometry and missing cutting profiles require review.
  Never fabricate cutting presets or treat valid-toolpath status as proof of geometry coverage.

## Editing, deletion and file retention

Editing is open to authorized BEAN users; do not invent admin-only restrictions
on arrangements, stock, profiles or settings. Source STEP and generated F3D/NC
are permanent until explicitly removed. No expiry or automated user-file cleanup.

Future shared integration: only admins delete stored files. **Approved local-test
exception:** everyone using the standalone test app can remove when the server has
`BEANCAM_LOCAL_DELETE=true`. That exception is not shared authentication. The
current endpoint otherwise requires a separate admin key; shared-role enforcement
remains to implement. Keep the popup with an unchecked confirmation checkbox and
a final explicit Remove action. Removing a generation removes its output set,
not the source files. Protect saved-setup and active-generation source dependencies.

## Integration direction and unresolved decisions

Reuse BeanParts identity, parts, stock and history rather than duplicating them.
Preserve many-to-many links between each generation and all included parts and
quantities, including the exact CAD revision used. Maintain independent STEP
uploads/testing. Current IDs are local BeanCAM UUIDs, not BeanParts IDs.

The entry point (BOM selection, dedicated CAM page or both), identity contract,
CAD revision mapping, stock mapping, writeback/idempotency contract, durable file
storage and database migration remain unresolved. Do not claim they exist.
Team production/shared-login migration still needs separate review/authorization.
The previously inspected `team1833/tools` Azure/shared-login configuration is
historical context, not evidence of current production deployment.

References: [architecture](docs/ARCHITECTURE.md),
[integration handoff](docs/BEANPARTS-INTEGRATION.md),
[history](docs/DEVELOPMENT-HISTORY.md),
[dated UI reference](BEANPARTS-UI-REFERENCE.md).
