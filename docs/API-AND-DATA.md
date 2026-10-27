# Current API and data contracts

Implementation reference, October 25, 2026. These are standalone same-origin
routes, not a promised stable/versioned external BeanParts API. Handler source
under `app/src/app/api/` is authoritative. All routes use Node runtime.

## Access and error behavior

Browser mutation handlers call `guard(req)`, which compares supplied Origin host
with Host. **This is origin checking, not login or authorization**; missing Origin
is accepted. Read routes are not protected by shared identity. Do not expose this
standalone service as an authenticated production backend by assumption.

Runner requests use `Authorization: Bearer <BEANCAM_RUNNER_KEY>`. Removal requires
`confirmed: true` and either explicit server local-test enablement or a separate
`x-beancam-admin-key` matching `BEANCAM_ADMIN_KEY`. No tenant/project scope or
per-user row ownership exists. UI does not currently collect the separate admin key.

Most invalid mutations return HTTP 400 and `{error: string}`; profile revision
conflict returns 409; removal also uses 403/404/409. Missing downloads and missing /
noncomplete previews return 404. Runner auth errors currently return 400, not 401.
Consumers must check status and read the error body; do not assume uniform REST semantics.

## Route inventory

| Route | Request | Response / mutation |
|---|---|---|
| `GET /api/workspace` | None | `{parts, setups}` with parsed meshes and saved setup JSON strings / included part summaries |
| `POST /api/workspace` multipart | Repeated `files` fields, 1–30 STEP files | Parse then atomically save source records; files with the same name and bytes as a stored part are skipped; `{ok:true,added:[names],skipped:[names]}` |
| Same, JSON | `{action:"save",name,setup}` | New saved setup UUID, included names/quantities frozen; `{ok:true}` (ID not returned) |
| `GET /api/processing` | None | Jobs, complete-job artifact metadata, runner availability, settings, profiles, template sources, tool libraries/overrides, default post and `rapidRates` |
| Same | `?download=<artifact-id>` | Complete-job artifact bytes and attachment filename |
| Same | `?part=<part-id>` | Original STEP bytes and attachment filename |
| `POST /api/processing` multipart | `kind=post|template|tools`, `file` | Save versioned original asset; `{ok:true,asset:{id,kind,name}}` |
| Same, JSON | `{action:"settings",stock,machining}` | Reusable machining selection and clearance subset; `{ok:true}` |
| Same, JSON | `{action:"tool-numbers",library,numbers}` | Unique integer number overrides for imported 4/5/6 mm references |
| Same, JSON | `{action:"rapid-rates",rapid:{xy,z}}` | Viewer-only rapid limits, mm/min, 60–100000; settings key `rapid-rates`; default `{xy:5080,z:2540}` (200/100 ipm); never changes posted NC |
| Same, JSON | `{action:"generate",name,setup}` | Validate/freeze/enqueue; `{id:<job UUID>}` |
| Same, JSON | `{action:"retry",id}` | Failed/cancelled job → new queued job with the same frozen snapshot plus `retryOf`; the failed job stays; refuses duplicates and removed sources/assets; `{id}` |
| Same, JSON | `{action:"cancel",id}` | Queued/running → cancelled, invalidate claim token |
| `GET /api/profiles` | None | `{profiles,sources}` |
| `POST /api/profiles` | Full profiles object incl. current `revision` | Validate, revision-CAS save; `{profiles}` with incremented revision |
| `GET /api/preview` | `?job=<complete-job-id>` | `checks:[string]` lists outside contours whose tool centre runs over a part (older jobs); `{name,stock:{w,h,t,material},placed,placements:[{id,part,sheet,matrix}],parts:[{id,name,w,h,t,path,available,triangles?}],tools:[{number,name,diameter,fluteLength,overallLength,shaftDiameter}],rapidRates,files:[{id,name,kind}]}`; `matrix` is row-major STEP-world mm → NC work mm (lower-left stock top); `triangles` only for parts no longer in the library; files are NC and run-order JSON only |
| `POST /api/remove` | `{kind:"job"|"setup"|"part",id,confirmed:true}` | Transactional explicit removal; `{ok:true}` |
| `POST /api/runner` | Runner protocol below | Claim/heartbeat/progress/fail/complete |

Runner `complete` is also rejected when any posted NC (every stage file, one-path
program or legacy sheet file) gouges a part: a cutting move below the stock top
whose flat-end-mill footprint (radius minus 0.5 mm) contains part material above
the tool tip, using a 0.5 mm height map of the placed source meshes
(`lib/gouge-check.ts`, `lib/toolpath-check.ts`). This catches wrong-side contours,
pockets cleared outside their opening and cuts below a CAD floor. Gouges under
about 0.5 mm are below its resolution. If a source mesh was removed, that sheet
falls back to the outline-only outside-contour check (`lib/side-check.ts`).
Legacy template-only jobs (no app tool profile, cutter shapes unknown) are not checked.
`GET /api/preview` returns the same results as `checks` for older jobs.

Processing GET expires overdue running claims even if no runner is connected.
Jobs include stage/status/error, creation time, included parts/quantities, progress
and derived heartbeat time. UI polls every 5 seconds. Queue position is submission
order; incompatible jobs can be skipped by capability filtering.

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

New jobs store a snapshot with setup fields plus `schema:1`, resolved `camProfile`
and selected `parts:[{id,name,geometry}]`. Geometry includes projected path/triangles,
bounds/axes/sign for placement. Names and machining values are frozen. Raw STEP
bytes and base template/post bytes are looked up separately during claim; **the
snapshot alone is not a self-contained file backup**.

## SQLite schema

Location: `${BEANCAM_DATA_DIR || process.cwd()+"/data"}/beancam.sqlite`.

| Table | Columns / use |
|---|---|
| `parts` | `id` PK, `name`, `bytes` BLOB (STEP), `mesh` JSON text |
| `setups` | `id` PK, `name`, `json` snapshot text, `updated` ISO time |
| `assets` | `id` PK, `name`, `kind`, `bytes` BLOB, `hash` SHA256 |
| `jobs` | `id` PK, `name`, `snapshot`, `status`, `stage`, `token`, `lease`, `created`, `error` |
| `artifacts` | `id` PK, `job` UUID, `name`, `kind`, `bytes` BLOB, `hash` SHA256 |
| `settings` | `key` PK, `value` JSON/string |
| `runners` | `id` PK, `seen` epoch milliseconds |

No declared foreign keys, external part IDs or part-to-job junction table exists.
Relations/deletion guards are enforced in handlers; preserve them during migration.
Settings keys include `machine`, `cam-profiles`, `tool-number-overrides`,
`default-post`, `runner-mode:<runner-id>`, `job-progress:<job-id>`.
Machine persistence retains machining selection and clearance fields, not an
inventory stock record. Profile/template IDs inside profile JSON are not asset IDs.

## Runner protocol

Every payload includes `action`, `runner`, `connectionOnly`, `capabilities`.
Capabilities: `cam-profiles-v1`, `operation-tool-output-v1`, `feature-fit-v1`,
`plate-recognition-v1`, `same-tool-pauses-v1`. Missing capabilities restrict
eligible queued jobs.

- `claim`: `{job:null}` or `{job:{id,token,snapshot,files,assets}}`.
  `files:[{id,name,bytes:<base64 STEP>}]`, `assets:[{kind,name,bytes:<base64>}]`
  for selected post/template. `connectionOnly:true` does not claim work.
- `heartbeat`: runner availability; include `id,token` for a running claim to renew it.
- `progress`: `id,token,stage`, optional `progress` with phase, paired sheet/sheets
  or completed/total counts. Phases: preparing/importing/setup/recognition/toolpaths/
  validating/exporting/uploading. `startedAt` is retained; counts are validated.
- `fail`: `id,token,error`, optional boolean `retryable`. The runner marks as
  retryable: network errors/timeouts on calls other than `complete`, server 5xx or
  "database is locked" responses, the Fusion handler not starting within 60 seconds,
  and the add-in stopping mid-job; these requeue up to 3 attempts. Geometry/validation
  failures and the 30-minute toolpath limit are not retried. `error` is a short
  summary whose last line is `TypeName: message`; the full traceback is in the runner log.
- `complete`: `id,token,files:[{name,bytes:<base64>}]` → validate and atomically publish.

Status: queued → running → complete/failed/cancelled; queued may be cancelled.
An expired lease (runner stopped responding) requeues the job from the start, up
to 3 attempts in total, then fails. Each ended attempt is logged under settings
`job-attempts:<id>` and returned as `attempts:[{at,reason,error}]`, `maxAttempts`
and `retryOf` in `GET /api/processing` jobs (`lib/job-recovery.ts`).
Cancelled, expired or completed tokens cannot upload later results. Claim uses
`BEGIN IMMEDIATE`; eligible queue ordering is created time then rowid.
The runner has a 30-second HTTP timeout (600 seconds for `complete`, whose
validation is synchronous), 5-second polling/heartbeats and a 60-second
unstarted-handler timeout. A `complete` that times out or loses its connection is
not reported as failed: the server's outcome stands, or lease expiry requeues the
job. After an unstarted-handler timeout the runner claims no further jobs, sending
only connection heartbeats, until Fusion runs its event handler again. An
interrupted job is retried by submitting a new job; there is no partial resume or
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

Removal of a generation deletes all its artifacts and progress entry together.
Saved setup removal preserves sources/outputs. Source removal rejects dependencies
in saved setups or queued/running jobs; completed previews use frozen geometry and
keep working after source removal. No configuration-asset deletion API exists.

Limits: source file ≤20 MB, 30 files and ≤100 MB per upload request (the browser
skips over-20 MB files before sending and splits larger selections into several
requests); CAD worker timeout 30 seconds and 500,000 triangles. Configuration
assets ≤5 MB; profile POST ≤1 MB text; other JSON requests ≤5 MB (remove ≤64 KB).
Browser request bodies are read with these limits and refused as soon as they are
exceeded (`lib/request-limit.ts`), not after buffering. Runner requests are
authenticated and not size-capped; result file base64 text ≤100 MiB, manifest
base64 ≤8 MiB. The toolpath viewer caps
3 million segments per file and 200,000 segments per arc, and stops on unsupported
modes/expressions.

### October 25 unit/depth update

Stock and CAM-profile length controls default to inches, storing the user's choice
in browser `beancam.units`; internal setup/profile/API values remain mm. Feeds
remain explicitly mm/min. The active desktop recipe has pocket-only
`overrides.maximumStepdown=2.032` (0.08 in), zero stock and finishing disabled.
This is saved configuration, not a new global hardcoded cutting preset. Other
recipes/material/cutter feeds must be reviewed independently.

### Material-specific pocket stepdown

An OperationProfile may contain `materialStepdowns`, a partial map keyed by
`polycarbonate`, `6061`, `7075`, with positive mm values (max 1000). It requires
a pocket-roughing stage mapped to a source supporting `maximumStepdown`.
Validation/persistence retain this map. Resolution applies the selected material
value to the frozen `overrides.maximumStepdown`; absent entries use the common
override, then normal tool-profile/template fallback. Runner protocol is unchanged.
The UI exposes the values in the selected length unit. Active recipe configuration
is polycarbonate=7.62 mm (0.30 in), common/aluminum=2.032 mm (0.08 in). Existing
job snapshots and Bore/outside operation depths remain unchanged.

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
