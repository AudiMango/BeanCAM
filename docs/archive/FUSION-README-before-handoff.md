> ARCHIVED RECORD: superseded October 25, 2026. Read the current root README
> and PROJECT-STATUS.md before acting. Older statements below may be incorrect today.

# Local Fusion runner

Runner 0.4 adds `plate-recognition-v1` for new BEAN profile jobs. It recognizes
simple closed horizontal pockets and straight through-cutouts from placed CAD,
excludes circular openings through 7.5 mm for Bore, and creates matching Adaptive
and optional finishing selections per feature. It applies explicit CAD depths.
Axial stock is zero; radial stock is zero when finishing is disabled. Older
runners cannot claim these jobs. Legacy snapshots retain their earlier contract.

This first recognition scope flags open/stepped/island-bearing pockets, chamfers,
tapers, sloped or curved faces for review. Outside geometry still comes from its
source operation; automatic outside selection remains pending. API-shaped tests
are not native Fusion/kernel or machining verification. Use a mapped app-owned
BEAN recipe; importing a template alone does not activate recognition.

From app/, run `npm run setup:runner`. This writes a matching local credential to
ignored `.env.local` and `fusion/BeanCAM/config.json`. It preserves existing keys.
Restart the app after setup. Do not commit either credential file.

In Fusion, open Utilities → Scripts and Add-ins → Add-ins, add the BeanCAM folder
containing BeanCAM.py and its manifest, then run BeanCAM. Fusion must remain open.
Stop the add-in to stop claiming new jobs. The web app reports recent connectivity.

The runner reports per-sheet imports, setup, feature recognition and cutter-fit
checks, toolpath counts, validation, export filenames and output upload. During
generation it polls Fusion's completed-operation count at most every five seconds;
this measures the toolpath phase, not a predicted percentage of total job time.
Queue-card bars use an activity indicator for phases without native counts.

For terminal diagnosis, BeanCAM-runner.log beside BeanCAM.py records startup,
job claim, custom-event acceptance, entry into Fusion's task handler, stage
reports, server acknowledgements and errors. It redacts the configured key and
current job token. A connected heartbeat alone does not prove the Fusion task
handler has entered. Read the log with tail -n 100; no UI interaction is needed.

Runner-created documents close automatically after successful export and after a
failed task has been reported. Manually opened documents are left alone. Set
`"keepFailedDocuments": true` in config.json to retain failed task documents for
inspection instead. Cleanup errors are logged without changing the job outcome.

Upload and select your tested `.f3dhsm-template` and `.cps` in Machining. The template
must contain its tools, cutting settings and applicable geometry-selection rules.
The runner does not invent feeds, speeds, tabs, feature coverage or post properties.
A template's valid toolpaths alone do not prove that every pocket or hole is covered.

The runner imports one solid component per STEP, applies the reviewed placement,
constructs exact sheet stock, and checks the returned work coordinate system against
lower-left/top before and after toolpath generation. Unsupported structures and
coordinate mismatches fail the job with diagnostics. Failed documents stay open
only when keepFailedDocuments is enabled. Successful jobs export one F3D and NC per sheet.

## Validation still required

The add-in has syntax and API-reference checks, not an executed Fusion CAM test.
Test single-solid STEP imports, template selections (including holes, pockets and
counterbores), stock orientation, post file extensions/properties, and a reopened
F3D retaining editable CAM. Tool library/template/post assets are still needed.
Network operations in the generation handler remain synchronous; large transfers
may briefly block Fusion. There is no independent pause UI or resume-after-crash.
Do not regard API fixture downloads from automated tests as real machining output.

## App-owned profiles

The runner now advertises `cam-profiles-v1`. Stop and rerun the updated add-in to
enable claiming jobs with app profiles. These jobs carry frozen tool geometry,
numbers, material cutting values, selected source operations and numeric overrides.
profiles.py patches only the downloaded temporary template before importing it;
original assets and Fusion's local tool libraries are unchanged. Source geometry
selection, heights, tabs/workholding rules and unexposed parameters remain inherited.
Template-only jobs use the existing behavior. XML conversion is regression-tested
without Fusion; actual operation values, posted numbers and editable F3D still
require inspection during the planned Fusion test.

## BEAN plate recipe and separate programs

The updated add-in also advertises `operation-tool-output-v1`. New profile jobs
export numbered NC files for each operation stage/tool, plus F3D and a JSON run
order per sheet. Operation names embed frozen IDs for exact export mapping.
Mapped operations and read-back tool numbers must match the job. Bore files run
first; run instructions mark the last bore file as the stop for wood screws.
Outside contours are last. Polycarbonate retains separate stage files with T1.
Recipe tabs are disabled; no extra clamp allowance or onion skin is added.

Automatic aluminum 6→5 selection now uses feature_adapter.py and feature_fit.py.
The adapter reads resolved horizontal CAD faces/closed loops, constructs transient
B-rep regions, and tests cutter-radius offsets. It splits selected features into
explicit operations and checks finite flute reach/depth. Unsupported selectors or
geometry stop with review diagnostics. Analytic geometry and SDK-shaped selection
tests pass; actual Fusion kernel behavior remains untested.
Radial stock and separate finishing values remain unset until configured. Real
toolpaths, separate posted files and F3D editability remain untested in Fusion.
