# Fusion desktop runner

Maintained add-in source: `BeanCAM/`. Manifest version 0.5.0 supports macOS/Windows.
Actual installed desktop source may live in a different directory; updating this
folder alone does not reload that installed add-in.

Read [current status](../../PROJECT-STATUS.md), [operations](../../docs/OPERATIONS.md),
[architecture](../../docs/ARCHITECTURE.md) and [runner protocol](../../docs/API-AND-DATA.md#runner-protocol).
Real Part 48 CAM generation/posting has succeeded. Earlier statements that outside
selection and all native toolpaths were still pending are superseded.

## Setup

1. Prepare the web app and matching server key. From `app/`, `npm run setup:runner`
   preserves existing keys and creates ignored source config if absent; if an
   existing config key disagrees it stops without changing either file. It does not
   install or update an already installed runner's config. The config it creates
   has no `connectionOnly`, so that runner processes queued jobs as soon as it runs.
2. Copy/review private `config.json` beside the installed `BeanCAM.py`. `url` is the
   web server base URL; `key` matches `BEANCAM_RUNNER_KEY`; `runner` is its ID.
   To test availability first without processing pending work, add
   `"connectionOnly": true` before running the add-in.
3. In Fusion: Utilities → Scripts and Add-ins → Add-ins, add the folder containing
   `BeanCAM.py` and `BeanCAM.manifest`, then Run. Fusion must stay open. Review the
   queue before removing connection-only (or setting it to false); Stop and Run the
   add-in to reread `config.json`.
4. Upload/select reviewed template/post and mapped app profiles in web Settings.
   Tools/material fields must be complete for enabled recipe stages.

On a remote runner, `url` must reach the web host; `127.0.0.1` means the runner's
own machine. On the current Mac desktop both app/Fusion run together, so the
installed runner uses `http://127.0.0.1:3002`. Cross-machine setup is documented in
[Windows setup](WINDOWS-SETUP.md); the protocol is the same on macOS.
Never copy real keys into docs, source control or the browser UI.

## Behavior to preserve

The runner polls every five seconds and advertises profile, split-output,
feature-fit, plate-recognition and `same-tool-pauses-v1` capabilities. Claims/heartbeats carry an expiring
job token. Custom events marshal CAD/CAM work onto Fusion's main API thread.
Heartbeat connectivity alone does not prove that handler has started. Unique
per-run events, job-ID checks, dispatch retries/timeout and cancellation ownership
keep stale events and unstarted or cancelled tasks from blocking the next job. A
task still unstarted when the add-in is stopped and run again is re-dispatched on
the new run's event with the same timeout. A started handler keeps the runner busy
until it finishes or fails.
If the handler does not start within 60 seconds (open dialog or active command),
that job fails once as temporary and the runner claims nothing more, sending only
connection heartbeats, until Fusion runs its event handler again.

Only one solid component per STEP is supported. Original import transforms are
composed with reviewed placements, precise bounds are checked, exact stock is
assigned and WCS is verified. Frozen app profiles patch a temporary XML copy;
original template assets and Fusion's local tool library are not modified.
Mapped BEAN jobs explicitly recognize supported Bore/pocket/outside geometry.
Template-only jobs do not automatically gain this behavior.

Supported through-pocket roughing uses explicit closed native-sketch inside
selection; never regress to ambiguous boss/outside selection. Outside contours
and through-cutout finishing contours likewise use a closed native sketch with an
explicit `AlwaysOutsideSideType` / `AlwaysInsideSideType` and outer-loop type, read
back after applying. Never select them as raw edge chains: a chain's side follows
its stored edge direction (with left compensation), which varies between STEP
files and reverses when a plate is turned feature-up. Cutter fit and
reach are validated, unsupported geometry needs review. Bore defaults through
stock subject to alignment/reach, with no added countersink operation.
See [decisions](../../PROJECT-CONTEXT.md) for exact defaults and geometry limits.

Export split stage/tool NC, per-sheet editable F3D and run-order JSON; tool numbers
come from frozen profiles. Bore files are first and the last bore marks screw
installation in instructions; outside contours are last. Backend validates the
complete output set before publication. Old nonsplit snapshots keep their contract.

Runner-created documents close after successful or failed processing. Set
`keepFailedDocuments:true` to retain failed task documents for diagnosis.
Manually opened documents are preserved by normal task cleanup. Temporary
processing files are distinct from permanent server-held user artifacts.

## Diagnosis and verification

`BeanCAM-runner.log` beside the installed entry file records startup (with the
loaded add-in version), claim, dispatch, real handler entry, stages and reporting
failures. It redacts the runner key and current claim token. `tail -n 100` is
usable over SSH without screen access. Follow the desktop restart rules in Operations.

To update an installed add-in:

1. Wait until the runner is not processing a job.
2. Copy **all** `.py` files from `BeanCAM/` and `BeanCAM.manifest` over the installed
   add-in folder. Keep the installed `config.json`. If the installed manifest had
   `"runOnStartup": true`, set it to true again in the copied manifest.
3. Fully quit Fusion and start it again, then Run the add-in. Stop/Run alone can keep
   the old Python code loaded.
4. Check `BeanCAM-runner.log` for `Runner starting (version 0.5.0)`, the version in
   the new manifest. No version, or an older one, means the old code is still loaded.

From `app/`, run `npm run test:runner` for the Python regression scripts; it uses
the first Python 3.9+ among `python3`, `py -3` and `python` (set `PYTHON` to choose).
These exercise pure logic and SDK-shaped fixtures, not the actual Autodesk kernel.
Actual Part 48 single-plate exports/downloads and preview passed on the Mac. The
October 26 native tests in PROJECT-STATUS added multi-part jobs (three Part 4004
copies on one and on two sheets; two copies each of Parts 4005 and 4006, with simple
blind pockets, on one sheet) and reopened their exported F3D in Fusion, where every
operation was valid and editable. Coverage is limited to those parts, macOS Fusion
and the saved 6061/4 mm recipe: general stepped/island/sloped geometry, other
materials, Windows parity and physical machining remain unverified. Synchronous
network requests may block Fusion briefly; there is no independent pause UI.
Progress and heartbeat updates are best effort: one that fails or times out (network
error, server 5xx or "database is locked") is logged and generation continues; lease
loss or another rejection stops the job. Failures are reported with `retryable` true
only for temporary causes: network or server trouble (except on `complete`), the
Fusion handler not starting within 60 seconds, or the add-in being stopped while
toolpaths are generating (the only stage that checks; at other stages the job
carries on). The server then restarts the job from the beginning, up to 3 attempts.
Geometry/validation failures and the 30-minute toolpath limit are not retried. A
`complete` upload (600-second timeout) that times out or loses its connection is not
reported as failed: the server's outcome stands, or lease expiry requeues it. The
server receives only `TypeName: message`, without file paths or line numbers; the
full traceback stays in `BeanCAM-runner.log`. A post that does not write the expected
`.nc` file fails with a plain message naming that file.

`python3 scripts/package-runner.py` builds an ignored credential-free bundle for
macOS/Windows under `app/data/`. It includes source/manifest/example config, the
setup guide (as the ZIP's `README.md`) and `Configure-BeanCAM.html`, not this README,
production assets, real credentials or CAD; the contents are checked before the ZIP
is written. Runtime uses Fusion's bundled Python; a separate Python installation is
for developer tests/packaging.

Optional one-path jobs additionally require `same-tool-pauses-v1`. `combined.py`
wraps a temporary compatible grblHAL post; deployed add-ins need that new module
as well as updated BeanCAM.py. It never modifies the original stored CPS or
concatenates posted NC. The runner test scripts include modal-aware post-hook
checks (that check uses local Node as well as Python). The native Part 48 post test
passed; physical pause/park/resume remains to air-test.
