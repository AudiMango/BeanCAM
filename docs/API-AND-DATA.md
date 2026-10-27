# Current API and data contracts

Implementation reference, updated October 27, 2026. These are standalone same-origin
routes, not a promised stable/versioned external BeanParts API. Handler source
under `app/src/app/api/` is authoritative. All routes use Node runtime.

## Access and error behavior

Every API route, the runner route included, first checks the request's Host name
(`lib/host-check.ts`, protection against DNS rebinding). Served names, on any port:
`localhost`, `127.0.0.1`, `[::1]`, this computer's hostname with and without
`.local`, its current network interface addresses, and the comma-separated entries
of `BEANCAM_ALLOWED_HOSTS` (a port in an entry is ignored). Any other Host gets 403
`{error:"Open BeanCAM at this computer’s address."}`, so a DNS alias, reverse proxy
or port-forward name must be listed there.

Browser mutation handlers and `?download=`/`?part=` reads call `guard(req)`: a
supplied Origin must name the same host and port as Host; `null`, malformed or
foreign origins get 400 `Invalid request origin`. Missing Origin is accepted.
**These are host/origin checks, not login or authorization.** Read routes are not
protected by shared identity. Do not expose this standalone service as an
authenticated production backend by assumption.

`app/next.config.ts` sends `X-Frame-Options: SAMEORIGIN`, `Content-Security-Policy:
frame-ancestors 'self'`, `X-Content-Type-Options: nosniff` and `Referrer-Policy:
same-origin` on every response, `Cache-Control: no-store` on `/api/*`, and no
`X-Powered-By` header.

Runner requests use `Authorization: Bearer <BEANCAM_RUNNER_KEY>`. Removal requires
`confirmed: true` and either `BEANCAM_LOCAL_DELETE=true` on the server or an
`x-beancam-admin-key` header matching `BEANCAM_ADMIN_KEY`. No tenant/project scope or
per-user row ownership exists. The UI shows Remove only when the local exception is
on (`removalAllowed`) and never collects the admin key.

Most invalid requests return HTTP 400 and `{error: string}`; Host refusals 403;
profile revision conflict 409; removal also uses 403/404/409; a plain download of
NC that failed the safety check 409. Missing downloads and missing / noncomplete
previews return 404. Runner auth, validation and lease errors return 400 (not 401);
a busy or locked database (SQLite result codes 5 and 6) returns 503 and any other
database error 500. Consumers must check status and read the error body; do not
assume uniform REST semantics.

## Route inventory

| Route | Request | Response / mutation |
|---|---|---|
| `GET /api/workspace` | None | `{parts:[{id,name,meshes}],setups:[{id,name,json,updated,parts:[{id,name,quantity}]}]}`, setups newest first; `json` is the saved setup string |
| `POST /api/workspace` multipart | Repeated `files` fields, 1–30 STEP files | Per-file result, 200 `{ok:true,added:[names],skipped:[names],failed:[{name,error}]}`; good files are saved together, files with the same name and bytes as a stored part are skipped (rechecked inside the write, so racing identical uploads add one); request-level problems are 400 `{error}` |
| Same, JSON | `{action:"save",name,setup}` | Needs a name, ≥1 part with quantity > 0 and existing sources; new saved setup UUID with included names/quantities frozen; `{ok:true}` (ID not returned) |
| `GET /api/processing` | None | Light 5-second poll: `{online,connectionOnly,assets:[{id,name,kind}],jobs,artifacts:[{id,job,name,kind}],serverTime,removalAllowed,configRevision}`; jobs and artifacts below |
| Same | `?config=1` | Also `rapidRates`, `defaultPost`, `profiles`, `templateSources`, `machine`, `toolNumberOverrides`, `toolLibraries` |
| Same | `?download=<artifact-id>` | Complete-job artifact as `application/octet-stream` attachment; NC of a job whose checks are not empty (checked first if not yet stored) → 409 `{error:"This output failed the safety check. Do not run it."}`; unknown or not complete → 404 |
| Same | `?download=<artifact-id>&view=1` | NC only: `text/plain` inline, never 409 (toolpath viewer reads); other kinds download as above |
| Same | `?part=<part-id>` | Original STEP bytes as attachment; 404 if removed |
| `POST /api/processing` multipart | `kind=post\|template\|tools`, `file` ≤5 MB | Post `.cps` containing `function onOpen(`; template `.f3dhsm-template` with at least one operation; tools `.tools`/`.json` that parses; saves a versioned original asset; `{ok:true,asset:{id,kind,name}}` |
| Same, JSON | `{action:"settings",stock,machining}` | Lower-left-top origin, existing post/template, outside cutters > 0; settings `machine` = `{machining,clearance:{gap,margin,minimumWeb,cutterStrategy,rotations,operations}}`; `{ok:true}` |
| Same, JSON | `{action:"tool-numbers",library,numbers}` | Unique integers 1–999 for every 4/5/6 mm tool in that library; settings `tool-number-overrides` |
| Same, JSON | `{action:"rapid-rates",rapid:{xy,z}}` | Viewer-only rapid limits, mm/min, 60–100000 each (else "Enter valid rapid speeds for X/Y and Z."); settings key `rapid-rates`; default `{xy:5080,z:2540}` (200/100 ipm); never changes posted NC |
| Same, JSON | `{action:"generate",name,setup}` | Validate/freeze/enqueue (name cut to 100 characters); `{id:<job UUID>}` |
| Same, JSON | `{action:"retry",id}` | Failed/cancelled job → new queued job with the same frozen snapshot plus `retryOf`; the failed job stays; refuses duplicates and removed sources/assets; `{id}` |
| Same, JSON | `{action:"cancel",id}` | Queued/running → cancelled, invalidate claim token, delete progress; otherwise 400 |
| `GET /api/profiles` | None | `{profiles,sources}` |
| `POST /api/profiles` | Full profiles object incl. current `revision`, ≤1 MB | Validate, revision-CAS save; `{profiles}` with incremented revision; 409 on conflict |
| `GET /api/preview` | `?job=<complete-job-id>` | `{name,stock:{w,h,t,material},placed,placements:[{id,part,sheet,matrix}],parts:[{id,name,w,h,t,path,available,triangles?}],tools:[{number,name,diameter,fluteLength,overallLength,shaftDiameter}],rapidRates,files:[{id,name,kind}],checks:[string]}`; `matrix` is row-major STEP-world mm → NC work mm (lower-left stock top); `triangles` only for parts no longer in the library; files are NC and run-order JSON only; `checks` as below |
| `POST /api/remove` | `{kind:"job"\|"setup"\|"part",id,confirmed:true}`, ≤64 KB | Transactional explicit removal; `{ok:true}` |
| `POST /api/runner` | Runner protocol below | Claim/heartbeat/progress/fail/complete |

Poll jobs, newest first: `{id,name,status,stage,created,error,parts:[{id,name,quantity}],
retryOf,progress,heartbeatAt,attempts,maxAttempts}`, plus `checked` and `checks` on
complete jobs only. `artifacts` lists complete jobs' files. `online` means a runner
was seen within 30 seconds; `connectionOnly` that every online runner is in
connection-only mode; `removalAllowed` that `BEANCAM_LOCAL_DELETE=true`.

Runner `complete` is rejected when any posted NC (every stage file, one-path
program or legacy sheet file) gouges a part: a move below the stock top, rapids
included, whose flat-end-mill footprint contains part material above the tool tip
(`lib/gouge-check.ts`, `lib/toolpath-check.ts`). A move from an unknown position
(after `G53`/`G28`) is checked at its end point; `G43` lines with axis words move.
The placed source meshes are rasterized at 0.25 mm (0.5 mm only for part areas over
about 64 million cells, roughly 2 × 2 m); each cell stores an upper bound of the
surface within half a cell diagonal, the footprint is shrunk by `TOLERANCE` (0.1 mm)
plus that radius, and moves are sampled every half cell. Wall gouges deeper than
`detectionDepth` (about 0.52 mm at 0.25 mm, 0.93 mm at 0.5 mm) are always reported;
shallower ones are often found (from about 0.28 mm in tests); material within
0.1 mm of the cutter edge never is. Webs thinner than a cell are not missed. This
catches wrong-side contours, pockets cleared outside their opening, cuts below a
CAD floor and rapids into parts. A file that cannot be read, exceeds 8 million
segments, or has moves whose tool is too small to check or has no known diameter
is reported as unchecked, which also blocks publication. One sheet's height map is
held at a time (≤64 million cells, about 256 MB); parts spanning more than about
4 × 4 m cannot be checked and are not published. If a source mesh was removed, that
sheet falls back to the outline-only outside-contour check (`lib/side-check.ts`,
rapids included). Every job with CAM-profile operations is checked, including older
recipe snapshots without split output; template-only jobs (no app tool profile,
cutter shapes unknown) are not.

Check results per complete job are stored in settings `job-checks:<id>`: `[]` when
the job publishes; jobs completed before this are checked once, one per processing
poll (oldest first) or when their preview opens. A check that throws is stored as
"The NC files could not be checked for gouges (…)", which counts as flagged. A
non-empty `checks` makes the UI show **Do not run** and hide the job's NC downloads
(also while `checked` is false: "Checking files…"). `GET /api/preview` returns the
same list.

Each processing GET first expires overdue running claims, even if no runner is
connected. Job rows are read from the `jobs_queue` index and the stored
`job-summary:<id>` (parts and `retryOf`; created once for older jobs) without
reading snapshots. `heartbeatAt` is lease − 60 seconds for running jobs, else null;
`progress.claimedBy` is never returned. `configRevision` hashes asset IDs/hashes and
the `cam-profiles`, `tool-number-overrides`, `machine`, `rapid-rates` and
`default-post` settings. The UI polls 5 seconds after each poll finishes and adds
`?config=1` on first load, after saving profiles and whenever `configRevision`
changes; `serverTime` corrects its elapsed-time display. Queue position is
submission order; incompatible jobs can be skipped by capability filtering.

## Core browser/server types

Exact definitions: `app/src/lib/model.ts`. Illustrative valid structure, not
approved cutting values or a ready-to-submit fixture:

```json
{
  "qty": {"local-part-uuid": 2},
  "stock": {
    "w": 610, "h": 610, "t": 6.35,
    "gap": 8, "margin": 12, "material": "6061 aluminum",
    "cutterStrategy": "minimise-tool-changes",
    "rotations": [0, 90, 180, 270]
  },
  "placed": [
    {"id":"instance-1","part":"local-part-uuid","x":12,"y":12,"rot":0,"sheet":1},
    {"id":"instance-2","part":"local-part-uuid","x":150,"y":12,"rot":90,"sheet":1}
  ],
  "sheetCount": 1,
  "machining": {
    "template":"template-asset-uuid", "post":"post-asset-uuid",
    "origin":"lower-left-top", "profile":"profile-template-id"
  }
}
```

Placement `part` references a source part UUID; placement `id` is an instance ID.
XY is the lower-left of rotated bounds on the sheet, not necessarily the original
CAD origin. Angles are degrees; sheet IDs are 1-based. All persisted dimensions,
feeds and geometry use mm / mm-min / RPM as appropriate; display units do not alter
stored units. `cutterStrategy` wire values use British spelling, despite UI text.

Optional stock fields: `minimumWeb`, `operations` with
`{name,diameter,radialAllowance,leadReach,external}`. `sheetCount` can retain empty
layout sheets; Fusion exports only occupied sheets. Max 300 copies / setup,
0–100 per part, at most 300 sheets, 24 allowed rotations, 30 clearance operations.
See `validSetup`, `problems`, `camReadiness` for distinct schema, layout and UI checks.
Part and stock thickness must agree within 0.01 mm when an operation template
(`machining.profile`, BEAN recipe or app template) is selected, because Fusion
recognition needs that; otherwise within 0.15 mm.

New jobs store a snapshot with setup fields plus `schema:1`, resolved `camProfile`
and selected `parts:[{id,name,geometry}]` (retries add `retryOf`). Geometry includes
projected path/triangles, bounds/axes/sign for placement. Names and machining values
are frozen. Raw STEP bytes and base template/post bytes are looked up separately
during claim; **the snapshot alone is not a self-contained file backup**.

## SQLite schema

Location: `${BEANCAM_DATA_DIR || process.cwd()+"/data"}/beancam.sqlite`.

| Table | Columns / use |
|---|---|
| `parts` | `id` PK, `name`, `bytes` BLOB (STEP), `mesh` JSON text |
| `setups` | `id` PK, `name`, `json` snapshot text, `updated` ISO time |
| `assets` | `id` PK, `name`, `kind`, `bytes` BLOB, `hash` SHA256 |
| `jobs` | `id` PK, `name`, `snapshot`, `status`, `stage`, `token`, `lease`, `created`, `error`; index `jobs_queue(created,status,stage,lease,error)` |
| `artifacts` | `id` PK, `job` UUID, `name`, `kind`, `bytes` BLOB, `hash` SHA256 |
| `settings` | `key` PK, `value` JSON/string |
| `runners` | `id` PK, `seen` epoch milliseconds |

No declared foreign keys, external part IDs or part-to-job junction table exists.
Relations/deletion guards are enforced in handlers; preserve them during migration.
Settings keys: `machine`, `cam-profiles`, `tool-number-overrides`, `default-post`,
`rapid-rates`, `runner-mode:<runner-id>`, and per job `job-summary:<id>`,
`job-progress:<id>`, `job-attempts:<id>`, `job-checks:<id>`.
Machine persistence retains machining selection and clearance fields, not an
inventory stock record or stock size. Profile/template IDs inside profile JSON are
not asset IDs. Parsed templates and tool libraries are cached per server process by
asset ID and hash (stored assets never change).

## Runner protocol

Every payload includes `action`, `runner` (1–100 characters), `connectionOnly`,
`capabilities`. Each request records the runner's `seen` time and
`runner-mode:<runner>`. Capabilities: `cam-profiles-v1`, `operation-tool-output-v1`,
`feature-fit-v1`, `plate-recognition-v1`, `same-tool-pauses-v1`. Missing capabilities
restrict eligible queued jobs.

- `claim`: `{job:null}` or `{job:{id,token,snapshot,files,assets}}`.
  `files:[{id,name,bytes:<base64 STEP>}]`, `assets:[{kind,name,bytes:<base64>}]`
  for selected post/template. `connectionOnly:true` does not claim work. If the same
  runner claims again before reporting any progress for its running job (a lost
  claim response), it gets that job again with a new token; no attempt is used.
- `heartbeat`: runner availability; include `id,token` for a running claim to renew it.
- `progress`: `id,token,stage` (kept to 200 characters), optional `progress` with phase,
  paired sheet/sheets or completed/total counts. Phases: preparing/importing/setup/
  recognition/toolpaths/validating/exporting/uploading. Renews the lease. `startedAt`
  is retained; counts are validated.
- `fail`: `id,token,error`, optional boolean `retryable`. The runner marks as
  retryable: network errors/timeouts on calls other than `complete`, server 5xx or
  "database is locked" responses, the Fusion handler not starting within 60 seconds,
  and the add-in being stopped while toolpaths generate; these requeue up to 3
  attempts. Geometry/validation failures and the 30-minute toolpath limit are not
  retried. `error` is a short summary whose last line is `TypeName: message`; the
  server keeps only the last line of any traceback; the full one is in the runner log.
- `complete`: `id,token,files:[{name,bytes:<base64>}]` → cheap checks first (≤10,000
  files, names matching the output contract, each base64 text ≤100 MiB, none empty),
  then manifest/coverage/order, then the posted-NC check, then one transaction that
  inserts artifacts, marks the job complete, deletes its progress and stores
  `job-checks:<id>` = `[]`.

Status: queued → running → complete/failed/cancelled; queued may be cancelled.
An expired lease ("The Fusion runner stopped responding.") requeues the job from the
start, up to 3 attempts in total, then fails. Requeued jobs show
`Requeued after … (attempt N of 3)`. Each ended attempt is logged under settings
`job-attempts:<id>` and returned as `attempts:[{at,reason,error}]`, `maxAttempts`
and `retryOf` in `GET /api/processing` jobs (`lib/job-recovery.ts`).
Cancelled, expired or completed tokens cannot upload later results. Claim uses
`BEGIN IMMEDIATE`; eligible queue ordering is created time then rowid.
The runner has a 30-second HTTP timeout (600 seconds for `complete`, whose
validation is synchronous), 5-second polling/heartbeats and a 60-second
unstarted-handler timeout. Progress and heartbeat posts are best effort. A
`complete` that times out or loses its connection is not reported as failed: the
server's outcome stands, or lease expiry requeues the job. After an
unstarted-handler timeout the runner claims no further jobs, sending only
connection heartbeats, until Fusion runs its event handler again. An interrupted
job restarts from the beginning automatically (lease expiry or a retryable failure,
3 attempts); after that, Retry queues a linked copy. There is no partial resume or
idempotency key on generation submission.

## Output contract and retention

BEAN split jobs produce `sheet-N.f3d`,
`sheet-N-SS-<stage>-tT.nc`, `sheet-N-run-order.json`. Stages are bores,
pocket-roughing, optional pocket-finishing, outside-contours; legacy internal-contours
is retained for older snapshots. T is the frozen tool number, not a fixed diameter
mapping. Current retained Part 48 tests use 4 mm T2; never hardcode T2 globally.

Run-order schema 1 validates operation grouping; schema 2 carries feature-fit
coverage, candidate tests, depth and geometry digests. `lib/job-artifacts.ts` checks
stage order, exact output set, coverage, tool number and screw-installation marker.
Legacy nonsplit jobs instead require one `sheet-N.f3d` + `sheet-N.nc` pair.
These schemas are separate from job snapshot `schema:1` and profile revisions.

Removing a job deletes all its artifacts and its `job-progress`, `job-attempts`,
`job-summary` and `job-checks` rows together; queued/running jobs are refused
("Cancel the job before removing it."). Progress rows are also deleted when a job
completes, is cancelled or an attempt ends. Saved setup removal preserves
sources/outputs. Source removal rejects dependencies in saved setups or
queued/running jobs; completed previews use frozen geometry and keep working after
source removal. No configuration-asset deletion API exists.

Limits: source file ≤20 MB, 1–30 files and ≤100 MB per upload request (the browser
lists non-STEP and over-20 MB files without sending them and splits larger
selections into several requests). Per-file upload errors: not a STEP file (name or
`ISO-10303-21;` header), over 20 MB, could not be read, too detailed (over 500,000
triangles), no solid geometry, or took too long (30-second CAD worker); at most two
STEP files parse at once per server. Configuration assets ≤5 MB; profile POST ≤1 MB
text; other browser JSON requests ≤5 MB (remove ≤64 KB). Browser request bodies are
read with these limits and refused as soon as they are exceeded
(`lib/request-limit.ts`), not after buffering. Runner requests are authenticated
and read with a 1 GiB limit; result file base64 text ≤100 MiB, manifest base64
≤8 MiB. The toolpath viewer caps 3 million segments per file and 200,000 segments
per arc, and stops on unsupported modes/expressions; the publish-time check reads
up to 8 million segments per file.

### Units and the October 25 depth update

Lengths are stored in mm everywhere; the browser's choice (`beancam.units`, inches
by default) changes only display and input. In inch mode lengths show in inches
except tool sizes (profile tool geometry and the Settings clearance cutter
diameter), which stay mm. Profile feeds remain mm/min; profile cutting lengths
(stepdown, stepover, stock to leave, maximum stepdowns) show in inches to 5
decimals; viewer rapid speeds and the viewer feed readout show in/min. On October 25 the active desktop recipe had
pocket-only `overrides.maximumStepdown=2.032` (0.08 in), zero stock and finishing
disabled; later saved values are recorded in PROJECT-STATUS.md. These are saved
configuration, not new global hardcoded cutting presets. Other recipes/material/
cutter feeds must be reviewed independently.

### Material-specific pocket stepdown

An OperationProfile may contain `materialStepdowns`, a partial map keyed by
`polycarbonate`, `6061`, `7075`, with positive mm values (max 1000). It requires
a pocket-roughing stage mapped to a source supporting `maximumStepdown`.
Validation/persistence retain this map. Resolution applies the selected material
value to the frozen `overrides.maximumStepdown`; absent entries use the common
override, then normal tool-profile/template fallback. Runner protocol is unchanged.
The UI exposes the values in the selected length unit. The saved values
(polycarbonate 7.62 mm / 0.30 in; 6061 3.2258 mm / 0.127 in since October 26; common
override 2.032 mm / 0.08 in) are local configuration recorded in PROJECT-CONTEXT.md
and PROJECT-STATUS.md. Existing job snapshots and Bore/outside operation depths
remain unchanged.

### Optional one-path output contract

`setup.machining.onePathManufacturing?: boolean` defaults false and is retained
in saved setups/reusable machine settings. When enabled for a BEAN recipe whose
resolved candidate tools all share one number, the server freezes
`camProfile.output.combined="same-tool-pauses-v1"`. Capability of the same name
is required to claim it. Mixed candidates/tool changes fail validation; the actual
runner/post also checks the generated operations. Old jobs/output sets are unchanged.

Individual files and schema-1/2 group/feature evidence remain mandatory. One extra
`sheet-N-one-path-tT.nc` is required, plus `run.combined` with exact fields:
`{file,tool,groups:[sequence...],pauseBetweenGroups:true,parkAfterBores:true,
machineHome:{x:0,y:0,z:0}}`. Backend rejects unexpected/missing combined files,
mixed tools, mismatched plans, stops/homes/order or missing restart/return evidence.
Combined source is generated through one native Fusion post over ordered operations,
not by concatenating NC programs. Never run both the combined and individual
alternatives for the same sheet. The toolpath viewer shows one set at a time
(one-path by default, switchable to individual files); machine-coordinate parking
moves are gaps with a warning.
