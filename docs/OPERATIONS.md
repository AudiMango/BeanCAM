# Operations

Running, configuring, backing up, upgrading and testing BeanCAM. Run commands from
`app/` unless stated.

## Install and start

Use Node.js 24+ (`node --version`) and pnpm.

```sh
pnpm install --frozen-lockfile
npm run setup:runner
npm run build
npm run start:lan
```

- The repository has `pnpm-lock.yaml` and no `package-lock.json`, so `npm ci` fails.
- `npm run start:lan` serves every network interface on port 3002 and does not
  build. Use it only on a network you trust: there is no login.
- `npm start` builds and serves this computer only (127.0.0.1:3002).
  `npm run dev` is the development server on the same address.
- Open BeanCAM by this computer's hostname or IP address. `0.0.0.0` and any other
  name are refused unless listed in `BEANCAM_ALLOWED_HOSTS`.
- Your firewall must allow port 3002 for other computers to reach it.

A fresh install has no parts, machine files, profiles or jobs. The app starts
without a runner; generating needs Fusion with the add-in connected, a template, a
post and complete cutting values. Defaults on a fresh install: 24 × 24 × 0.25 in
stock, 6 mm part spacing, 0.5 in edge margin, 15° rotation steps, "Largest cutter
that fits", parts held by screws through bored holes, and the materials
Polycarbonate, 6061 aluminum and 7075 aluminum. Values saved in Settings win over
these.

To keep the server running after you close the terminal on macOS or Linux:

```sh
nohup node node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port 3002 > beancam-server.log 2>&1 < /dev/null &
```

Then check it answers, rather than trusting the process ID:

```sh
curl --fail --silent --output /dev/null http://127.0.0.1:3002/api/processing && echo ok
```

## Configuration

Server variables go in the environment or in `app/.env.local` (ignored by Git; see
`app/.env.example`). Restart the server after changing them.

| Setting | Meaning |
|---|---|
| `BEANCAM_RUNNER_KEY` | Key the Fusion add-in must present. Without it the runner route answers 503 |
| `BEANCAM_DATA_DIR` | Folder for `beancam.sqlite`; default `app/data` |
| `BEANCAM_ALLOWED_HOSTS` | Comma-separated extra names (port optional) BeanCAM may be opened by: a DNS name, reverse proxy or port-forward. This computer's hostname, `.local` name, IP addresses and localhost are always allowed |
| `BEANCAM_LOCAL_DELETE=true` | Lets everyone who can open the app remove stored files; the Remove buttons appear only then |
| `BEANCAM_ADMIN_KEY` | Separate key for removal through the API (`x-beancam-admin-key` on `POST /api/remove`) when the setting above is off. The page has no field for it |
| `BEANCAM_ALLOW_UNCHECKED=true` | Allows jobs with no operation template. Their programs are not safety-checked. Off unless set |
| `PYTHON` | Development only: path to the Python 3.9+ used by `npm run test:runner` and one check in `npm test` |

The add-in's own `config.json` (`url`, `key`, `runner`, `connectionOnly`,
`keepFailedDocuments`) is described in the [add-in guide](../app/fusion/README.md).

`npm run setup:runner` keeps an existing server key, creates
`fusion/BeanCAM/config.json` only if it is absent, and stops without changing
anything if an existing config holds a different key. It does not copy anything
into a separately installed add-in folder. Never put keys in logs, screenshots,
chat or a shared ZIP.

## Fusion and machine files

Install the add-in with the [setup guide](../app/fusion/WINDOWS-SETUP.md). A
computer that only runs Fusion needs no Node or Python. To hand the add-in to
another computer, `npm run package:runner` writes `data/BeanCAM-Runner.zip` (no
keys or user files inside). To prefill the server address, run
`python3 scripts/package-runner.py --server-url http://HOST:3002` instead.

In Settings:

1. Upload your template (`.f3dhsm-template`, must contain operations), post (`.cps`)
   and tool library (`.tools` or `.json`). Uploaded templates and posts are selected
   automatically.
2. Under **CAM profiles → Materials**, list the materials you cut and give each a
   type (Metal, Plastic, Wood or composite).
3. Under **Tools**, copy your flat end mills from the library (any diameter, metric
   or inch). Under **Material profiles**, tick **Use this cutter for …** for each
   cutter BeanCAM may use with a material (at most 6 per material, one per
   diameter) and complete its cutting values. Tool numbers can be set for every
   flat end mill in a library.
4. Save. If the template has a Bore, a 2D Adaptive with stock to leave and two 2D
   Contour operations, a **Plate recipe** is added and selected. Otherwise add a
   plate recipe and map its stages (bores, pocket roughing, pocket wall finishing,
   outside contours) to the template's operations yourself.
5. Set the screw head size under **Screw workholding** and the rapid limits used
   for the viewer's time estimate. Whether a job uses screws at all is chosen per
   job in Create CAM (**Hold parts with**), not here.

An incomplete draft can be saved; Create CAM refuses a job whose needed values are
missing. With no operation template selected, Create CAM is refused, because a job
made straight from the Fusion template has no geometry recognition and cannot be
safety-checked. A server owner who accepts that can allow it with
`BEANCAM_ALLOW_UNCHECKED=true`. Your post is your responsibility;
BeanCAM does not know your controller.

`scripts/import-local-post.cjs` and `scripts/import-local-tools.cjs` are developer
helpers that write directly to the local database. Read them before use.

## Backups and restore

Everything (parts, settings, jobs, outputs) is in SQLite under `data/` (or
`BEANCAM_DATA_DIR`). SQLite's `-wal` file can hold committed data that is not yet
in the main file, so do not copy only `beancam.sqlite` while the server runs.

- **Back up:** stop the server and wait for running jobs to finish, then copy the
  whole data folder. Keep `.env.local` and the installed add-in's `config.json`
  separately and privately. Store backups outside the source folder.
- **Restore:** with the server stopped, put the folder back, start the server, and
  check parts, settings, a completed job's viewer and its downloads before
  generating again.

Git, the add-in ZIP and a copy of the source contain none of your data.

## Upgrading

1. Wait until no job is queued or running (or cancel them).
2. Stop the server and wait until port 3002 is free.
3. Back up the data folder, `.env.local` and the installed add-in's `config.json`.
4. Update the source. Keep `.env.local` and `data/`.
5. `pnpm install --frozen-lockfile`, then `npm run build`, then start the server.
6. Reload open browser tabs.
7. Update the add-in as described in the
   [add-in guide](../app/fusion/README.md#updating): copy every `.py` file and
   `BeanCAM.manifest`, keep `config.json`, quit and restart Fusion, and confirm the
   log says `Runner starting (version 0.9.0)`.

What to expect after upgrading to the version with user-defined materials and
cutter sets (add-in 0.9.0):

- **Update the add-in.** Every new plate-recipe job needs the add-in capability
  `cutter-sets-v1`. An older add-in stays connected but is not given these jobs;
  they wait in the queue and the header shows **Fusion add-in needs update**.
- Saved profiles keep their meaning. They have no material list and no ticks, so
  until you save the profiles again BeanCAM uses the three original materials,
  4, 5 and 6 mm cutters for 6061 and 7075, and 4 and 5 mm for polycarbonate.
  Saving writes these ticks; change them afterwards if you want other cutters.
- "One 4 mm cutter" is now **Smallest cutter only**. A saved choice carries over.
- The **Check screw holes** tick in Settings is gone, and the screw check runs for
  every job held by screws. If you had turned it off, choose **My own method**
  under **Hold parts with** in Create CAM instead.
- Jobs frozen earlier, and retries of them, keep their old settings and stay valid.

What to expect after upgrading from a version before 0.2.0:

- Saved spacing, margin, rotations and cutter strategy are kept. To use the new
  defaults (6 mm spacing, 15° rotation steps, "Largest cutter that fits"), enter
  them in Settings and save.
- Existing recipes are kept as they are, including pocket wall finishing.
- Older completed jobs are checked once against today's safety check and may then
  show **Do not run**; regenerate those. Their screws show as not checked.
- An add-in older than 0.9.0 is not given new jobs made with a plate recipe.
  Update it.

## Tests

```sh
npm run typecheck
npm test
npm run test:runner
npm run build
```

| Command | What it covers |
|---|---|
| `npm test` | `tsx --test tests/*.test.ts`: layout and nesting, plate orientation, recipes and cutter choice, cutter sets and materials, completion evidence, NC reading, safety checks, screw check, output names, minimum blank, workspace and default recipe. Then `scripts/test-*.cjs`: request limits, API and queue, tool library, profiles, runner link, toolpath viewer data, job recovery, removal, host check, STEP upload. Route tests use temporary databases |
| `npm run test:runner` | Twelve Python scripts through `scripts/run-python.cjs` (first Python 3.9+ among `python3`, `py -3`, `python`, or `PYTHON`): placement, stock and origin, profile patching, output grouping, cutter fit, bore and pocket recognition, connection, retry, one-path post hooks (needs Node), packaging. Uses stand-ins for the Fusion API |
| `python3 scripts/package-runner.py --check` | Confirms `data/BeanCAM-Runner.zip` matches the current source |

The viewer placement check inside `npm test` runs the add-in's `placement.py`;
without Python it prints SKIP, and with `CI` set it fails instead.

Optional checks that need your own files (never commit real CAD or NC):

| Command | Needs |
|---|---|
| `BEANCAM_SAMPLE_NC=<file> npm test` | Also reads a real NC file in the NC reader test |
| `node scripts/test-upload.cjs` | A STEP file at `data/test-parts/1833-26-P-4001.step` |
| `node scripts/test-real-layout.cjs` | Parts already uploaded to the local database |
| `node scripts/test-viewer.cjs` | At least three parts in the local database |

No automated test runs Fusion. To verify in Fusion, generate a clearly named test
job, reopen the F3D, check stock, origin, selections, tools and depths, compare the
NC in the viewer, and record what you tested in
[PROJECT-STATUS.md](../PROJECT-STATUS.md).

## Troubleshooting

| Symptom | What to check |
|---|---|
| App not reachable | Is the server listening (`curl` above)? Node version, build result, server log, firewall |
| "Open BeanCAM at this computer’s address." / 403 | The browser or the add-in's `url` uses a name that is not this computer's hostname, `.local` name or IP. Use those, or add the name to `BEANCAM_ALLOWED_HOSTS` and restart |
| "Invalid request origin" | The page was opened at a different address than the one requests go to, or a reverse proxy rewrites Host. Open BeanCAM at one address; make the proxy forward the original Host |
| `EADDRINUSE` | Another process is on port 3002; stop it and wait |
| "Invalid runner credential" (401) | The add-in's `key` differs from `BEANCAM_RUNNER_KEY` |
| "Set BEANCAM_RUNNER_KEY on the server" (503) | Run `npm run setup:runner` and restart the server |
| Fusion connected but a job waits | Connection-test mode is on, or the add-in is older than the job needs; check `BeanCAM-runner.log` |
| **Fusion add-in needs update** in the header | The connected add-in cannot generate the waiting jobs. Install the current add-in as described in the [add-in guide](../app/fusion/README.md#updating) |
| "Turn on at least one cutter for …" | No cutter is ticked for the job's material. Tick one under Settings → CAM profiles → Material profiles |
| "Choose a material from your material list" | The stock material is not in Settings → CAM profiles → Materials. Pick a listed material or add it |
| "Use only one cutter of each diameter for …" / "Use at most 6 cutters for …" | Untick cutters for that material until at most 6 remain, each a different diameter |
| "Waiting for Fusion task handler" | A dialog or active command blocks Fusion; close it. Unstarted jobs time out after 60 s |
| Old add-in still running | The log has no `Runner starting (version 0.9.0)` line: quit Fusion completely and start it again |
| Thickness message before Create CAM | With a recipe selected the stock must match the part within 0.01 mm; use **Use part thickness** |
| No cutter fits a feature | The job fails and lists each cutter's reason. Check the feature size against your cutters and tool profiles |
| Job fails at completion: toolpath cuts into the part | The message names the file, line, tool and position. Open the F3D and check the selection and depth. Never bypass the check |
| **Do not run** on an older job | Today's safety check found a problem; open the viewer to see it, then regenerate |
| "Checking files…" | An older job is being checked; one job per poll |
| **Review screws** | A part needs a no-go hole or lacks support. Open the viewer, then Approve or Cancel job. Adding holes to the part or changing the screw head size in Settings changes later jobs. If you do not hold parts with screws, choose **My own method** in Create CAM |
| A job held by screws fails because a sheet has no bored hole | Nothing on that sheet can be screwed down. Add a hole to a part, or choose **My own method** |
| "Attempt 2 of 3" | The add-in stopped responding or reported a temporary failure; the job restarts from the beginning. After 3 attempts it fails; fix the cause and use Retry |
| Profiles conflict | Another window saved profiles first; reload and repeat the edit |
| No Remove buttons | Removal is off unless the server has `BEANCAM_LOCAL_DELETE=true` |
| Removal blocked | Remove the saved setup that uses the part first, or cancel the job |

The add-in log is `BeanCAM-runner.log` beside the installed `BeanCAM.py`. It never
contains the runner key, but may contain file names.

## One path manufacturing

Tick **One path manufacturing** in Create CAM for a job that uses one cutter
throughout and is held by screws through bored holes; the tick appears only then.
It adds one combined program per sheet and keeps the individual programs. Run one or the
other, never both.

- Pauses come between stage groups, not after every pocket.
- At every pause Z retracts to machine home and the spindle stops. After the bores,
  XY also moves to `G53 X0 Y0` so you can install screws.
- On resume the program restores modes and G54, retracts Z, returns to the earlier
  XY while raised, starts the spindle with the configured dwell and continues.
- The machine must be homed, and `G53 X0 Y0 Z0` must be a safe position on your
  machine. This is a positioning move, not a homing cycle.
- Do not change tools or work offsets during a pause.
- It needs a compatible grblHAL post; other posts fail instead of guessing.
- Check how your sender handles `M0`, spindle stop and resume before relying on it.

The pause and resume sequence has been read back from Fusion output but has not
been run on a machine. Do an air test first.
