# Operations and verification

Current standalone instructions, updated October 27, 2026. Run commands from `app/`
unless specified. This guide does not authorize production migration or changes to
BeanParts.

## Fresh local setup

Use Node.js 24+ (`node --version`) and pnpm, then:

```sh
pnpm install --frozen-lockfile
npm run typecheck
npm test
npm run build
npm run start:lan
```

The repository has `pnpm-lock.yaml` and no `package-lock.json`, so `npm ci` fails.
`start:lan` serves `0.0.0.0:3002`; only use on the intended trusted test network.
Open it by this computer's hostname or IP (`0.0.0.0` itself is refused); other names
need `BEANCAM_ALLOWED_HOSTS`. For loopback development use `npm run dev`
(127.0.0.1:3002). `npm start` runs its `prestart` build and starts loopback
production; `start:lan` does not build. To start an already-built loopback server
without rebuilding: `node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3002`.
There is no separate npm workspace install or reference-checkout prerequisite.

A fresh checkout intentionally lacks source CAD, machine assets, profiles, saved
jobs, outputs and private config. The app can start without a runner; generation
requires a reviewed layout, material, template/post and applicable cutting values.
A fresh install starts in round inches: 24 × 24 × 0.25 in stock, 5/16 in spacing,
1/2 in margin, 1/16 in snap; spacing and margin saved in Settings win over these.
Do not run seeding/import helpers on an existing host unless their mutations are intended.

## Configuration inventory

Server variables go in the server environment or the ignored `app/.env.local`
(see `app/.env.example`). Restart the server after changing them.

| Setting | Location / behavior |
|---|---|
| `BEANCAM_DATA_DIR` | Server env; default `app/data` when cwd is app; contains `beancam.sqlite` |
| `BEANCAM_RUNNER_KEY` | Server env / ignored `.env.local`; separate runner bearer credential |
| `BEANCAM_ALLOWED_HOSTS` | Server env; comma-separated extra names (port optional) BeanCAM may be opened by, such as a DNS name, reverse proxy or port-forward; this computer's hostname, `.local` name, IP addresses and localhost are always allowed; other names get 403 |
| `BEANCAM_LOCAL_DELETE=true` | Server-only local-test exception allowing confirmed removal for all local users; only then does the UI show Remove buttons |
| `BEANCAM_ADMIN_KEY` | Server-only separate deletion key when local exception is off; `x-beancam-admin-key` header on `POST /api/remove`; no UI; not shared login |
| `PYTHON` | Developer machine only; path to the Python 3.9+ used by `npm run test:runner` and the viewer parity check in `npm test` |
| `url` | Installed add-in `config.json`; base server URL, no `/api/runner` suffix; its host must be an allowed name |
| `key` | Installed private runner key; must match server runner key |
| `runner` | Stable name used for heartbeat availability |
| `connectionOnly` | Boolean; true reports connectivity without claiming queued jobs |
| `keepFailedDocuments` | Boolean; true retains runner-created failed docs for debugging; default false |

Run `npm run setup:runner` only for a new/config-reviewed host. It preserves an
existing server key and creates source `fusion/BeanCAM/config.json` only if absent;
it fails if existing keys disagree. It does not install/synchronize a different
installed add-in directory or enable connection-only mode automatically. Review
that mode before starting a runner against an existing queue. Restart the server
after environment changes; never print keys to logs, chat, screenshots or docs.

## Fusion configuration and setup

See [runner guide](../app/fusion/README.md). Fusion must be installed/running with
the add-in loaded. No Node or separately installed Python is required on a machine
that runs only Fusion. The web host requires Node; Python 3.9+ is needed for
developer runner tests and packaging, not a separate runtime daemon.

Use Settings to upload reviewed `.f3dhsm-template`, `.cps` and `.tools`/`.json`
assets (a template must contain operations; a post must contain `function onOpen(`).
Copy complete 4/5/6 mm tools into app profiles, configure explicit material
profiles, map Bore/Adaptive/pocket Contour/outside Contour source operations and
select the mapped BEAN recipe. The current initial test disables pocket finishing.
Saving an incomplete draft is allowed; generation blocks missing required values.
Original Fusion-template mode does not activate the BEAN geometry recognizer.
**Save settings** also saves unsaved CAM profile edits.

The active test host uses V1perations.f3dhsm-template, grblHAL.cps and the imported
BEAN tool library. These are local assets, not bundled ready-to-cut defaults.
The post is not blanket approval for another router/controller. Local helpers
`import-local-post.cjs`, `import-local-tools.cjs`, `seed-plate-recipe.cjs` mutate
the selected local DB; inspect them before use, do not use them as migrations.

## Upgrading an existing install

For a host on an older build (for example the 1366fe7 checkpoint). In order:

1. **No job running.** Check the Queue and wait for a running job to finish, or
   cancel it. A job left running whose lease expires is now requeued and run again
   from the start (older builds failed it); queued jobs wait for the runner.
2. **Stop the server**: only the verified listener PID (see below); wait until the
   port is free.
3. **Back up** all of `data/` (or `BEANCAM_DATA_DIR`) including SQLite `-wal`/`-shm`
   files, `.env.local`, and the installed add-in `config.json` and `BeanCAM.manifest`
   (see [Backups and restore](#backups-and-restore)).
4. **Update the source** to the intended commit; keep `.env.local` and `data/`.
5. **Install dependencies:** `pnpm install --frozen-lockfile`.
6. **Build:** `npm run build`.
7. **Start:** `npm run start:lan` or the `nohup` command below (neither builds), then
   check the `curl` commands below.
8. **Other names:** if the team opens BeanCAM by a name other than this computer's
   hostname or IP (DNS name, reverse proxy, port-forward), add it to
   `BEANCAM_ALLOWED_HOSTS` in `.env.local` and restart; otherwise every API request
   gets 403 "Open BeanCAM at this computer’s address."
9. **Spacing:** saved settings keep winning over the new round-inch defaults. If
   Settings shows 8 mm spacing / 12 mm margin and 5/16 in / 1/2 in are wanted,
   enter them and **Save settings**.
10. **Reload open browser tabs.** Dark is now the default; a saved light choice is kept.
11. **Update the Fusion add-in** while idle: copy all nine `.py` files and
    `BeanCAM.manifest` from `app/fusion/BeanCAM/` over the installed folder; keep the
    installed `config.json`; if the old manifest had `"runOnStartup": true`, set it
    to true again. Fully quit and restart Fusion, Run the add-in, and confirm
    `BeanCAM-runner.log` shows `Runner starting (version 0.5.0) from …`.
12. **Run one real job** and watch for false safety rejections: the check now
    covers rapids and moves after `G53`/`G28` on a finer 0.25 mm raster.
13. **Expect older results to change:** each older completed job is checked once
    ("Checking files…", one per poll) and may then show **Do not run** with its NC
    downloads hidden; regenerate those. `python3 scripts/verify-source-checkpoint.py`
    reports mismatches on any commit other than 1366fe7; that is expected
    ([checkpoint notes](../VERSION-CHECKPOINT.md)).

## Current desktop and remote maintenance

Known October 25 host: `adityameduri@10.0.0.222`.
App: `/Users/adityameduri/Documents/ChatGPT/BeanCAM/app`.
Installed add-in: `/Users/adityameduri/Documents/BeanCAM-Windows/BeanCAM`.
Runner connects locally to `http://127.0.0.1:3002`.
Host/IP availability is time-dependent: verify before deployment.

```sh
ssh adityameduri@10.0.0.222
cd /Users/adityameduri/Documents/ChatGPT/BeanCAM/app
lsof -nP -iTCP:3002 -sTCP:LISTEN
```

Obtain SSH credentials privately; none belong in source/docs. Before updating:
inspect `/api/processing` for active/queued jobs, confirm target directories, save
source/config backups, and preserve all DB/user files. Do not overwrite
`.env.local`, `data/` or the installed `config.json`. Copy the new
`BeanCAM.manifest` with the `.py` files (it carries the version the runner logs),
but keep the installed startup choice: the source manifest has
`runOnStartup:false`, so if the installed one had `true`, set it to `true` again.

Stop only the listener PID just verified (never reuse a PID from old notes).
Wait until the port is free, deploy the intended source files, then build:

```sh
npm run build
nohup node node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port 3002 > /tmp/beancam-server.log 2>&1 < /dev/null &
disown
```

The desktop previously used `/usr/local/bin/node`; verify the actual Node 24 binary
on the destination. Do not assume a shell's PATH is the same as the interactive
terminal. Disown the background job so SSH termination does not stop the server.
Check HTTP after launch rather than treating a spawned PID as successful startup:

```sh
curl --fail --silent --output /dev/null http://127.0.0.1:3002/
curl --fail --silent --output /dev/null http://127.0.0.1:3002/api/workspace
curl --fail --silent --output /dev/null http://127.0.0.1:3002/api/processing
```

Fusion source updates require reloading its add-in: fully quit and restart Fusion,
since Stop/Run alone can keep the old Python code loaded, then check the version
in `BeanCAM-runner.log`. For this desktop the user explicitly allowed
force-closing/reopening Fusion over SSH without saving documents.
Identify the actual Fusion process and installed app path before acting; no fixed
PID/app path is promised here. That permission is not a blanket instruction to
close other users' unsaved Fusion work on future hosts. Review pending jobs before
starting/restarting a processing runner.

Deploy only the intended app/add-in source and dependencies. A successful local
build does not update the desktop, and a desktop web restart does not reload
Fusion's Python modules. No deployment is performed merely by editing docs.

## Backups and restore

All DB metadata, source meshes/bytes and artifacts live in SQLite. SQLite WAL may
contain committed data not yet in the main DB file. Do not copy only a live
`beancam.sqlite` and call it a consistent backup.

For a simple maintenance backup, stop runner writes and web writes, then copy the
entire `data/` directory with associated SQLite files. Preserve private `.env.local`
and **installed** `config.json` / manifest separately with restricted access.
Alternatively use a tested SQLite online backup tool; no backup/migration helper
is implemented by this handoff. Store backups outside the deployed source tree.

Restore only while writers are stopped. Restore data/config from a matching
checkpoint; verify counts, representative bytes/hashes, selected asset/profile
references, source dependencies and completed preview/downloads before enabling
processing. Git, runner ZIPs and source-only deployment archives omit user data
and secrets. Keep them separate from a recoverable data backup.

## Verification

Standard source checks:

```sh
npm run typecheck
npm test
npm run test:runner
npm run build
```

| Check | Coverage / prerequisites |
|---|---|
| `npm test` | Nineteen JS test scripts; orientation, request limits (`test-request-limit.cjs`), layouts, API/queue (light poll, summaries, stored checks, flagged downloads, repeated claims), readiness, library/profiles, recipe/output evidence, runner link (busy database 503), NC toolpath reader, toolpath viewer data/placement parity, outside side check, gouge check, crash recovery/retry, removal, combined output, Host allow-list and Origin (`test-host-check.cjs`), per-file STEP upload results (`test-step-upload.cjs`); temporary stores for route tests. The parity check runs `placement.py` with the Python found by `scripts/run-python.cjs`; without Python it prints SKIP, and with `CI` set it fails |
| `BEANCAM_SAMPLE_NC=<file> node scripts/test-nc-toolpath.cjs` | Optional: also reads a real local NC output (never commit real outputs; only synthetic fixtures in `scripts/fixtures/` are tracked) |
| `npm run test:runner` | Eleven Python scripts via `scripts/run-python.cjs` (first Python 3.9+ among `python3`, `py -3`, `python`; `PYTHON` overrides); placement, stock/WCS, XML profiles, output grouping, feature fit/adapter, Bore, pockets, event/cancellation/document cleanup, retry classification; no live Autodesk kernel |
| `node scripts/test-upload.cjs` | Optional real STEP upload test (per-file results, duplicate skip); ignored `test-parts/1833-26-P-4001.step` in `BEANCAM_DATA_DIR` or `app/data` required; isolated temp DB |
| `node scripts/test-real-layout.cjs` | Optional three copies per saved source; reads `beancam.sqlite` from `BEANCAM_DATA_DIR` or `app/data` (upload parts first) |
| `node scripts/test-viewer.cjs` | Optional saved-mesh viewer regression with stub GPU; at least three saved parts in that database; not proof of native WebGL rendering |
| `python3 scripts/package-runner.py` | Builds ignored `app/data/BeanCAM-Windows-Runner.zip` (optional `--server-url`); syntax/credential exclusion checks; not installation or generation |
| `python3 scripts/verify-source-checkpoint.py` | Compares listed files with SOURCE-CHECKPOINT.json; zero mismatches only at commit 1366fe7 |

Do not add the optional CAD checks to a clean-checkout CI command without provisioning
the private fixture. Test API artifacts are explicit dummy fixtures, not real CAM.
Pure/SDK-shaped tests cannot establish Fusion kernel behavior or exported F3D editability.

For live regression, use a clearly named disposable setup/generation. Test save,
reopen, units, cutter strategy, queue/progress, supported geometry, preview and
all downloads; remove only your own test data with checkbox confirmation. Record
which host, part/material/recipe, job ID and output checks were used. Preserve
pre-existing user records. The October 25 review used Part 48 and passed; the
October 26 native tests reopened exported F3D for the tested parts (see status).
Physical cutting and general geometry coverage remain unverified.

## Troubleshooting

| Symptom | Check / interpretation |
|---|---|
| App missing after restart | Listener, Node version/PATH, build result, `/tmp/beancam-server.log`, HTTP status; a closed browser tab is not a stopped server |
| "Open BeanCAM at this computer’s address." / HTTP 403 | The browser or runner `url` uses a name that is not this computer's hostname, `.local` name or IP (DNS alias, reverse proxy, port-forward, `0.0.0.0`). Use the IP/hostname, or add the name to `BEANCAM_ALLOWED_HOSTS` and restart the server |
| "Invalid request origin" | The browser's Origin names a different host/port than the request's Host: a reverse proxy that rewrites Host (forward the original Host), or a page opened from another address or a sandboxed frame; open BeanCAM directly at one address |
| `EADDRINUSE` | Inspect actual listener; stop that process and wait before starting another |
| Fusion online but job waits | Connection-only flag, advertised capabilities, stage, then dedicated add-in log; heartbeat is not handler entry |
| Waiting for Fusion task handler | Main thread/dialog/command may block dispatch; inspect log for actual handler entry; unstarted tasks time out after 60 seconds |
| Cancel then next job stalls | Confirm current cancellation/BUSY-release and stale-event source loaded; reload add-in after updates |
| Old runner code still running | No `Runner starting (version 0.5.0)` line in `BeanCAM-runner.log`; fully quit and restart Fusion after copying the add-in files |
| Import bounds/WCS mismatch | Source axes/import transform, mm↔cm conversion and exact stock origin; do not bypass with arbitrary offsets |
| No machinable faces / empty selections | Verify mapped BEAN profile and correct source indices; imported template alone is insufficient |
| Thickness message before Create CAM | With an operation template selected, stock must match the part within 0.01 mm (0.15 mm otherwise); use the part thickness |
| Toolpath cuts into the part | Job fails at completion with the file, line, tool and position. Older completed jobs show **Do not run** and their NC downloads are hidden; the viewer shows the problem. For outside contours check the runner loaded the explicit-side sketch selection (reload the add-in after updating); for pockets check the recognized boundary/depth. Never bypass the check |
| "Checking files…" on a completed job | It finished before checks were stored; one older job is checked per poll, NC downloads appear once it passes |
| Job requeued / "Attempt 2 of 3" | The runner stopped responding ("The Fusion runner stopped responding.") or reported a temporary failure; the job restarts from the beginning automatically. After 3 attempts it fails; fix the runner, then use Retry |
| Pockets clear external stock | Check explicit inside sketch selection; old complete files may predate the correction; see history |
| Profiles conflict | Reload saved profiles; revision conflict is intentional, avoid overwriting another window |
| No Remove buttons / removal forbidden | Remove is shown only with `BEANCAM_LOCAL_DELETE=true`; otherwise only the API with `BEANCAM_ADMIN_KEY`; no shared role resolver exists; UI never bypasses server checks |
| Removal blocked by dependencies | Remove saved setup first or cancel active job ("Cancel the job before removing it."); do not delete sources beneath queued claims |

Runner log is `BeanCAM-runner.log` beside the installed `BeanCAM.py`; logs redact
configured runner key/current job token. Review for private filenames before sharing.

## One-path operation pauses

Enable One path manufacturing in Create CAM only for single-cutter jobs. It adds
an alternative combined program per sheet while retaining the individual programs.
Use one alternative, never both. Pauses occur between stage/tool groups, not every
individual pocket. Z retracts and spindle stops at every pause; XY also parks at
G53 X0 Y0 only after bores. Resume restores modes/G54, retracts Z again, returns
pre-pause XY at machine-home Z, starts spindle with configured delay, then begins
the next operation. Machine must already be homed and G53 X0/Y0/Z0 must be the
established home, as confirmed for this AltMill. This is a positioning move, not
a `$H` homing cycle. Do not change tools or work offsets during a combined pause.

Support currently requires the compatible reviewed grblHAL CPS. Unsupported posts
fail instead of concatenating NC or guessing post semantics. `test-combined-post.py`
uses Python plus Node to exercise modal-aware JS post hooks; app development
already requires Node. The October 25 native Fusion test produced a valid combined
file, but the machine/sender pause/return sequence still needs an air test before
cutting. Account for any gSender pause/resume automations on that machine. Sienci
notes that spindle pause/resume needs explicit commands or configured automation:
[spindle guide](https://resources.sienci.com/view/spindlevfd-quickstart/). This post
explicitly emits M5, M0 and then S/M3 plus the existing configured spin-up dwell.
