# BeanCAM Fusion runner

The Autodesk Fusion add-in for **BeanCAM by Team 1833**. It asks your BeanCAM server
for the next queued job, opens the job's STEP files in Fusion with the CAM template
and post processor you uploaded in BeanCAM, generates toolpaths and sends back one
editable F3D archive, the NC files and a run-order file per sheet. BeanCAM checks
that output before offering it for download.

Add-in source: `BeanCAM/` (manifest version 0.9.0, Windows and macOS). It runs on
Fusion's bundled Python; the Fusion computer needs no Node or separate Python.

**Check every program before cutting.** Generated toolpaths are not proof of a safe
setup: confirm stock, work origin, tools, feeds, depths and workholding in Fusion
and on your machine. See [Verification status](#verification-status).

## Install

Step-by-step instructions, including a Fusion computer separate from the BeanCAM
computer, are in [WINDOWS-SETUP.md](WINDOWS-SETUP.md) (it applies to macOS too).
In short:

1. On the BeanCAM computer, from `app/`: `npm run setup:runner`. It creates a
   private runner key in `.env.local` and, if absent, `fusion/BeanCAM/config.json`
   for Fusion on the same computer (`http://127.0.0.1:3002`). Existing keys are
   kept; if an existing config holds a different key it stops without changing
   either file. Restart BeanCAM afterwards.
2. `config.json` sits beside `BeanCAM.py`:

   | Key | Meaning |
   | --- | --- |
   | `url` | BeanCAM server address, for example `http://127.0.0.1:3002`. The add-in posts to `{url}/api/runner`. |
   | `key` | Must equal `BEANCAM_RUNNER_KEY` on the server. |
   | `runner` | Optional name shown in BeanCAM. Defaults to this computer's name. Each Fusion computer needs a different name. |
   | `connectionOnly` | Optional. `true` only reports that Fusion is connected and never takes jobs. |
   | `keepFailedDocuments` | Optional. `true` leaves a failed job's Fusion documents open for diagnosis. |

   `Configure-BeanCAM.html` makes this file in your browser without sending
   anything over the network. Never put a real key in source control, chat or a
   shared ZIP.
3. In Fusion: **Utilities → Add-Ins → Scripts and Add-Ins → Add-Ins**, add the
   `BeanCAM` folder and **Run**. Without `config.json` the add-in shows a message
   and does nothing. After the first Run it starts with Fusion
   (`"runOnStartup": true`). Fusion must stay open while jobs run.
4. In BeanCAM Settings, upload your CAM template and post processor and complete
   the tool and material profiles. BeanCAM does not include machine files.

`config.json` is read when the add-in starts: Stop and Run the add-in after editing it.

## What the runner does

- **Placement and stock.** One solid plate per STEP file. Each part's import
  transform is combined with the arrangement from BeanCAM, bounds are checked, an
  exact stock solid is created and the work origin (lower-left, stock top) is read
  back before anything is posted. A used sheet traced from a photo reaches the
  add-in as its bounding rectangle only; the add-in ignores the outline. The uploaded template and Fusion's tool library
  are not modified; profiles are applied to a temporary copy.
- **Cutters.** Cutters are chosen by diameter from the tools frozen in the job;
  no particular sizes are required. In pocket roughing, cutters of 5 mm and larger
  enter by helix and clear at full depth; smaller ones keep their depth passes.
- **Bores.** Complete vertical through holes larger than the job's bore cutter, up
  to the limit BeanCAM set for the job (1.875 × the bore cutter diameter: 7.5 mm
  for a 4 mm cutter), are bored through the stock. A hole no larger than the bore
  cutter stops the job. Larger round holes are cut as pockets.
- **Counterbores and stepped pockets.** A flat intermediate floor whose inner
  openings have vertical walls continuing below it is recognized as a counterbore
  or stepped pocket. The upper diameter is cut as a partial-depth pocket to the
  exact floor depth; the smaller throat stays a through bore. Cutter fit uses the
  whole outer opening. Each fitting cutter must also produce a valid Fusion
  Adaptive toolpath; only Fusion's explicit "Generated toolpath is empty" result
  moves on to the next approved cutter, any other generation error stops the job.
  Islands, undercuts, sloped walls and features on opposing sides still need review.
- **Cutter fit and entry.** For every pocket and contour the approved cutters are
  tried in the order BeanCAM froze them. A cutter is accepted only when clearing
  access, flute length and, for pocket roughing, the minimum helical entry
  (including ramp taper over the full depth) are verified. An offset Fusion cannot
  compute counts as unresolved for that cutter, never as a fit. If no cutter is
  verified the job fails and lists each cutter's reason.
- **Entry fallback.** When the job allows it and every normal cutter fails, the
  smallest cutter offered for that pocket, if it passes clearing but cannot enter,
  is retried with a minimum helix diameter of a quarter of its own diameter (1 mm
  for a 4 mm cutter). Clearing, depth, taper and flute checks still apply, and the
  entry is read back from the Fusion operation. There is no plunge or smaller-tool
  fallback. Jobs prepared before 0.9.0 keep their rule: 4 mm cutter only, 1 mm.
- **One-cutter jobs** (for plastics, wood and similar). One cutter is used for
  every stage on every sheet. The job's sizes are tried from largest to smallest;
  if any bore, pocket, entry or contour check rejects a size, the whole unfinished
  job restarts with the next one. Output never mixes sizes. Earlier polycarbonate
  jobs (5 mm, then 4 mm) run as before.
- **Workholding.** By default parts are held by screws through the bored holes:
  the run-order file stops after the bores for you to install them, and a sheet
  with no hole in the bore range stops the job. With BeanCAM's "hold parts
  myself" option there is no screw stop, holes in the bore range are still bored,
  and a sheet without such holes is made without a bore file.
- **Pocket finishing and outside contours** retract to 0.5 in above the stock with
  full retraction, so they clear workholding screws.
- **Output.** One NC file per stage and tool, bores first and outside contours
  last, plus `sheet-N.f3d` and `sheet-N-run-order.json`. The run-order file lists
  the files in order, the cutter-fit evidence for each feature and, with screw
  workholding, as `screwHoles`, every bored hole's centre, diameter and part
  (counterbored throats are flagged) so BeanCAM can report which holes suit
  workholding screws. Optional one-path jobs add a combined NC file as an
  alternative to the individual files.
- **Cleanup.** Documents the runner created are closed after each job; documents
  you opened are left alone.

The runner polls every five seconds and advertises `cam-profiles-v1`,
`operation-tool-output-v1`, `feature-fit-v1`, `plate-recognition-v1`,
`same-tool-pauses-v1`, `4mm-quarter-helix-v1` and `cutter-sets-v1`. A job that
needs a capability the runner lacks is not given to it.

## Failures and retries

- An open Fusion dialog or active command blocks the add-in. If a job cannot start
  within 60 seconds it fails as temporary and no more jobs are taken until Fusion
  responds again.
- Temporary failures (network or server trouble, Fusion blocked, add-in stopped
  during toolpath generation) are marked retryable; the server restarts such a job
  from the beginning, up to 3 attempts. Geometry and validation failures and the
  30-minute toolpath limit are not retried.
- A failed progress update is logged and generation continues. An upload whose
  result is unknown is not reported as failed.
- The server receives only a short `TypeName: message`. Full details are in
  `BeanCAM-runner.log` beside `BeanCAM.py`, which also records the loaded add-in
  version, and never contains the runner key or job token.
- "Invalid runner credential" means `key` and `BEANCAM_RUNNER_KEY` differ.

## Updating

1. Wait until no job is running, then Stop the add-in.
2. Copy **all** `.py` files and
   `BeanCAM.manifest` over the installed folder. Keep your `config.json`.
3. Quit Fusion completely and start it again. Stop/Run alone can keep the old code
   loaded.
4. `BeanCAM-runner.log` should say `Runner starting (version 0.9.0)`.
5. Update the BeanCAM server to the matching version and prepare CAM again; a
   retried old job keeps its old frozen settings.

## Packaging and tests

From `app/`, `python3 scripts/package-runner.py` writes `data/BeanCAM-Runner.zip`
(ignored by Git). It contains only the listed add-in modules, the manifest,
`config.example.json`, the setup guide as `README.md` and `Configure-BeanCAM.html`.
It refuses symbolic links and any file containing your live runner key, and the
same source always gives the same ZIP. `--server-url http://HOST:3002` prefills
the address; `--check` compares an existing ZIP with the current source.

`npm run test:runner` runs the Python tests with the first Python 3.9+ found
(`python3`, `py -3`, `python`, or the path in `PYTHON`). One test also needs Node.

## Verification status

- The tests exercise the add-in's logic against stand-ins for the Fusion API.
  They do not run Fusion's CAD/CAM kernel.
- Version 0.9.0 as packaged here has not yet been run in Fusion from BeanCAM, on
  Windows or macOS. Treat its first jobs on your computer as a test: inspect the
  exported F3D and simulate before cutting.
- No program produced by this runner has been verified by BeanCAM on a physical
  machine. Feeds, depths, pauses and workholding are your responsibility.
