# Fusion desktop runner

Maintained add-in source: `BeanCAM/`. Manifest version 0.4.0 supports macOS/Windows.
Actual installed desktop source may live in a different directory; updating this
folder alone does not reload that installed add-in.

Read [current status](../../PROJECT-STATUS.md), [operations](../../docs/OPERATIONS.md),
[architecture](../../docs/ARCHITECTURE.md) and [runner protocol](../../docs/API-AND-DATA.md#runner-protocol).
Real Part 48 CAM generation/posting has succeeded. Earlier statements that outside
selection and all native toolpaths were still pending are superseded.

## Setup

1. Prepare the web app and matching server key. From `app/`, `npm run setup:runner`
   preserves existing keys and creates ignored source config if absent. It does not
   install or update an already installed runner's config.
2. Copy/review private `config.json` beside the installed `BeanCAM.py`. `url` is the
   web server base URL; `key` matches `BEANCAM_RUNNER_KEY`; `runner` is its ID.
   Use `connectionOnly:true` to test availability without processing pending work.
3. In Fusion: Utilities → Scripts and Add-ins → Add-ins, add the folder containing
   `BeanCAM.py` and `BeanCAM.manifest`, then Run. Fusion must stay open. Review the
   queue before changing connection-only to false and reloading the add-in.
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
retained events, job-ID checks, dispatch retries/timeout and cancellation ownership
prevent stale tasks or unstarted cancelled tasks from blocking the next job.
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

`BeanCAM-runner.log` beside the installed entry file records startup, claim,
dispatch, real handler entry, stages and reporting failures. It redacts the runner
key and current claim token. `tail -n 100` is usable over SSH without screen access.
A source update needs add-in reload; preserve installed config and manifest startup
preferences. Follow the desktop restart rules in Operations.

From `app/`, run `npm run test:runner` for the Python regression scripts. These
exercise pure logic and SDK-shaped fixtures, not the actual Autodesk kernel.
Actual Part 48 single-plate exports/downloads and preview passed on the Mac;
reopening exported F3D and physical machining remain unverified. General blind/
stepped/island/sloped geometry, every material, Windows parity and multi-part
coverage are not established by that one test. Synchronous network requests may
block Fusion briefly; there is no independent pause UI. Failures are reported with
`retryable` true only for temporary causes: network errors/timeouts (except on
`complete`), server 5xx or "database is locked" responses, the Fusion handler not
starting within 60 seconds, or the add-in stopping mid-job. The server then restarts
the job from the beginning, up to 3 attempts. Geometry/validation failures and the
30-minute toolpath limit are not retried. A `complete` upload (600-second timeout)
that times out or loses its connection is not reported as failed: the server's
outcome stands, or lease expiry requeues it. The server receives a short error
ending in `TypeName: message`; the full traceback stays in `BeanCAM-runner.log`.

`python3 scripts/package-runner.py` builds an ignored credential-free bundle for
macOS/Windows under `app/data/`. It includes source/manifest/example config and
setup guide, not production assets, real credentials or CAD. Runtime uses Fusion's
bundled Python; a separate Python installation is for developer tests/packaging.

Optional one-path jobs additionally require `same-tool-pauses-v1`. `combined.py`
wraps a temporary compatible grblHAL post; deployed add-ins need that new module
as well as updated BeanCAM.py. It never modifies the original stored CPS or
concatenates posted NC. The runner test scripts include modal-aware post-hook
checks (that check uses local Node as well as Python). The native Part 48 post test
passed; physical pause/park/resume remains to air-test.
