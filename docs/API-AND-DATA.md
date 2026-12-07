# API and data

Checked against the source on November 13, 2026. These are the app's own
same-origin routes, used by its browser page and its Fusion add-in. They are not a
stable or versioned public API; the handlers under `app/src/app/api/` are
authoritative. All routes run on the Node runtime.

## Access and errors

Every route, the runner route included, first checks the request's Host name
(`lib/host-check.ts`, protection against DNS rebinding). Accepted, on any port:
`localhost`, `127.0.0.1`, `[::1]`, this computer's hostname with and without
`.local`, its current network addresses, and the comma-separated entries of
`BEANCAM_ALLOWED_HOSTS`. Any other Host gets 403
`{error:"Open BeanCAM at this computer’s address."}`.

Browser writes and `?download=` / `?part=` reads also call `guard(req)`: a supplied
Origin must name the same host and port as Host, otherwise 400
`Invalid request origin`. A missing Origin is accepted.

**These checks are not a login.** There are no users, roles or per-row ownership.
Anyone who can reach the server can read and change everything in its workspace.

Each route resolves a workspace (`lib/workspace.ts`) and opens that workspace's
database. A self-hosted install always resolves to `local`.

`app/next.config.ts` sends `X-Frame-Options: SAMEORIGIN`,
`Content-Security-Policy: frame-ancestors 'self'`, `X-Content-Type-Options: nosniff`
and `Referrer-Policy: same-origin` on every response, `Cache-Control: no-store` on
`/api/*`, and no `X-Powered-By`.

**Runner:** `Authorization: Bearer <BEANCAM_RUNNER_KEY>`. A missing or wrong key
gets 401 `Invalid runner credential`; a server with no `BEANCAM_RUNNER_KEY` set
gets 503 `Set BEANCAM_RUNNER_KEY on the server`.

**Removal:** needs `confirmed: true` and either `BEANCAM_LOCAL_DELETE=true` on the
server or an `x-beancam-admin-key` header equal to `BEANCAM_ADMIN_KEY`. The page
shows Remove only in the first case and never asks for the admin key.

Status codes: most invalid requests 400 with `{error}`; Host refusals 403; profile
revision conflict 409; removal also 403/404/409; NC downloads that are flagged or
held 409; missing downloads and previews 404. On the runner route, validation and
lease errors are 400, a busy or locked database (SQLite codes 5 and 6) is 503 and
any other database error 500. Always read the status and the error body.

## Routes

| Route | Request | Response |
|---|---|---|
| `GET /api/workspace` | | `{parts:[{id,name,meshes}],setups:[{id,name,json,updated,parts:[{id,name,quantity}]}]}`, setups newest first |
| `POST /api/workspace` multipart | `files` repeated, 1–30 STEP files | `{ok:true,added:[names],skipped:[names],failed:[{name,error}]}`; identical name-and-bytes files are skipped |
| Same, JSON | `{action:"save",name,setup}` | Saves a named setup (needs a name and ≥1 part with quantity > 0); `{ok:true}` |
| `GET /api/processing` | | The 5 s poll: `{online,connectionOnly,runnerOutdated,assets:[{id,name,kind}],jobs,artifacts:[{id,job,name,kind}],serverTime,removalAllowed,configRevision}` |
| Same | `?config=1` | Also `rapidRates`, `defaultPost`, `profiles`, `templateSources`, `machine`, `toolNumberOverrides`, `toolLibraries`, `screwWorkholding` |
| Same | `?download=<artifact-id>` | Output of a complete job as an attachment. NC is refused with 409 when the job's safety result is not empty (`This output failed the safety check. Do not run it.`) or the job is held by the screw check. File name: see [Download names](#download-names) |
| Same | `?download=<id>&view=1` | NC only: `text/plain` inline under its stored name, never 409 (the toolpath viewer reads it) |
| Same | `?part=<part-id>` | Original STEP bytes; 404 if removed |
| `POST /api/processing` multipart | `kind=post\|template\|tools`, `file` ≤5 MB | Post `.cps` containing `function onOpen(`; template `.f3dhsm-template` with at least one operation; tools `.tools`/`.json` that parses. `{ok:true,asset:{id,kind,name}}` |
| Same, JSON | `{action:"settings",stock,machining}` | Saves `machine` = `{machining,clearance:{gap,margin,minimumWeb,cutterStrategy,rotations,operations}}`; origin must be `lower-left-top` and the post and template must exist. Adds the default plate recipe when it applies. `{ok:true,recipe:boolean}` |
| Same, JSON | `{action:"tool-numbers",library,numbers}` | Unique integers 1–999 for every flat end mill in that library (a tool with no type counts as one) |
| Same, JSON | `{action:"rapid-rates",rapid:{xy,z}}` | Viewer-only rapid limits, mm/min, 60–100000; default `{xy:5080,z:2540}`; never changes posted NC |
| Same, JSON | `{action:"screw-workholding",screws:{headDiameter,headHeight,clearance}}` | Screw head used by the screw check, mm: diameter 0.5–50, height 0–50, clearance 0–25. Default 0.37 in × 0.25 in, clearance 0. Applies to jobs completed afterwards. Whether a job uses screws is `machining.workholding` in its setup |
| Same, JSON | `{action:"generate",name,setup}` | Validates, freezes and queues a job (name cut to 100 characters); `{id}` |
| Same, JSON | `{action:"retry",id}` | Failed or cancelled job → new queued job with the same snapshot plus `retryOf`; `{id}` |
| Same, JSON | `{action:"cancel",id}` | Queued or running → cancelled |
| Same, JSON | `{action:"approve-screws",id,acknowledged:true}` | Releases a held job's NC files and stores the approval time; refused without `acknowledged:true` or when the job is not held |
| Same, JSON | `{action:"cancel-screws",id}` | Marks a held job cancelled (`Cancelled: screw workholding risk`); its record and files stay, its outputs are no longer offered |
| `GET /api/profiles` | | `{profiles,sources}` |
| `POST /api/profiles` | Whole profiles object with the current `revision`, ≤1 MB | Validates and saves; `{profiles}` with the next revision; 409 if the revision is stale. See [Profiles](#profiles) |
| `GET /api/preview` | `?job=<complete-job-id>` | `{name,stock:{w,h,t,material},placed,placements:[{id,part,sheet,matrix}],parts:[{id,name,w,h,t,path,available,triangles?}],tools:[{number,name,diameter,fluteLength,overallLength,shaftDiameter}],rapidRates,files:[{id,name,kind}],checks:[string],screws}`. `matrix` is row-major, STEP mm → work mm (lower-left, stock top). `files` are NC and run order only. `screws` is the full screw result below |
| `POST /api/remove` | `{kind:"job"\|"setup"\|"part",id,confirmed:true}`, ≤64 KB | Removes in one transaction; `{ok:true}` |
| `POST /api/runner` | [Runner protocol](#runner-protocol) | |

**Poll jobs**, newest first: `{id,name,status,stage,created,error,parts:[{id,name,quantity}],retryOf,progress,heartbeatAt,attempts,maxAttempts}`.
Complete jobs add `checked`, `checks` and
`screws:{status:"checked"|"unchecked"|"not-needed",held,approved,unsafeParts:[{placement,name,sheet,holes,plan?:{selected,fallback,issues}}]}`.
`not-needed` means the job holds parts without screws (`workholding:"none"`).

`artifacts` lists complete jobs' files. `online` means a runner was seen in the
last 30 s; `connectionOnly` that every online runner is in connection-test mode;
`runnerOutdated` that, in the last 30 s, an online runner asked for work while jobs
were queued and none suited its capabilities (the page then shows "Fusion add-in
needs update");
`removalAllowed` that `BEANCAM_LOCAL_DELETE=true`. `configRevision` hashes the
assets and the `cam-profiles`, `tool-number-overrides`, `machine`, `rapid-rates`,
`default-post` and `screw-workholding` settings. `heartbeatAt` is the lease minus
60 s for running jobs. Each poll first expires overdue claims.

## Posted-NC safety check

The runner's `complete` is rejected when any posted NC gouges a part: a move below
the stock top, rapids included, whose flat-end-mill footprint contains part
material above the tool tip (`lib/gouge-check.ts`, `lib/toolpath-check.ts`).

- Placed source meshes are rasterized at 0.25 mm (0.5 mm for areas over about
  2 × 2 m). Each cell holds an upper bound of the surface nearby, the footprint is
  shrunk by 0.1 mm plus that radius, and moves are sampled every half cell.
- Wall gouges deeper than about 0.52 mm (0.93 mm on the coarse grid) are always
  reported; shallower ones often; material within 0.1 mm of the cutter edge never.
- A move from an unknown position (after `G53`/`G28`) is checked where it ends.
- A file that cannot be read, has more than 8 million segments, or has moves with
  an unknown or too-small tool counts as unchecked, which also blocks completion.
- Parts spanning more than about 4 × 4 m cannot be checked and are not published.
- If a source mesh was removed, that sheet falls back to an outline-only check of
  the outside contours (`lib/side-check.ts`).
- Jobs without a plate recipe or app tool profile are not checked (cutter shapes
  unknown).

Results are stored as `job-checks:<id>`: `[]` at completion. A job completed before
results were stored is checked once, one per poll or when its viewer opens. A check
that throws is stored as a failure. A non-empty list makes the page show **Do not
run** and hides the NC downloads.

## Screw check

Computed at `complete` from the run order's `screwHoles` and the NC that runs after
the screw stop (`lib/screw-check.ts`, `screw-selection.ts`); stored as
`job-screws:<id>`; never fails a job. A job frozen with `workholding:"none"` is not
checked: it stores `{status:"unchecked",reason,notNeeded:true}` and is never held.
The support estimate uses the job's frozen `materialKind` (metals are treated as
stiffer); jobs frozen without one are judged by the material's name.

```
{status:"unchecked",reason,notNeeded?}
{status:"checked",settings,selectionVersion:1,
 sheets:[{sheet,unchecked?,holes:[{placement,x,y,diameter,counterbored?,safe,
          interferenceMm?,selected,conflict?:{file,line,stage,tool,rapid}}]}],
 parts:[{placement,part,name,sheet,holes,safe,plan:{selected,fallback,supportRadius?,issues}}],
 unsafe:[placement...], approval?:{at}, cancelled?:{at}}
```

`safe:false` is a no-go hole. `unsafe` lists placements whose plan has issues. A
job is **held** while `unsafe` is not empty and it has neither `approval` nor
`cancelled`. Jobs whose run order has no `screwHoles` are `unchecked` and not held.

## Setup and snapshot

Types are in `app/src/lib/model.ts`. An illustrative setup (not cutting advice):

```json
{
  "qty": {"part-uuid": 2},
  "stock": {
    "w": 610, "h": 610, "t": 6.35,
    "gap": 6, "margin": 12.7, "material": "6061 aluminum",
    "cutterStrategy": "maximum-diameter",
    "rotations": [0, 90, 180, 270]
  },
  "placed": [
    {"id":"copy-1","part":"part-uuid","x":12.7,"y":12.7,"rot":0,"sheet":1},
    {"id":"copy-2","part":"part-uuid","x":150,"y":12.7,"rot":90,"sheet":1}
  ],
  "sheetCount": 1,
  "machining": {
    "template":"template-asset-uuid", "post":"post-asset-uuid",
    "origin":"lower-left-top", "profile":"bean-plate-recipe"
  }
}
```

- Everything is mm, mm/min, RPM and degrees. Display units never change stored
  values. `x`,`y` are the lower-left of the rotated bounds; sheets count from 1.
- `stock.material` is the name of a material in the profiles' material list,
  matched ignoring case and spacing. Any other name is refused when a recipe is
  selected.
- `cutterStrategy` is `maximum-diameter` ("Largest cutter that fits", the default
  when absent) or `minimise-tool-changes` ("Smallest cutter only").
- `machining.workholding` is `"screws"` (the default when absent) or `"none"`
  ("My own method"). Any other value is refused.
- Optional: `stock.minimumWeb`, `stock.operations`
  (`{name,diameter,radialAllowance,leadReach,external}`), and
  `machining.onePathManufacturing` (refused unless a plate recipe is selected,
  one cutter is used throughout and workholding is `"screws"`).
- Optional: `stock.usedSheet` = `{outline:[[x,y],…],holes:[[[x,y],…],…],allowance}`, a
  partly used sheet in mm from the work origin. `stock.w` and `stock.h` are its
  bounding rectangle. At most 20000 points in all; `allowance` 0 to 100 mm. With it,
  every placement must be on sheet 1, on the outline's material and at least
  `margin + allowance` from the outline and every hole.
- Limits: 100 copies per part, 300 copies and 300 sheets per setup, 24 rotations,
  30 clearance operations.
- Part and stock thickness must agree within 0.01 mm when a recipe
  (`machining.profile`) is selected, otherwise within 0.15 mm.

A job snapshot is the setup plus `schema:1`, `parts:[{id,name,geometry}]`, the
resolved `camProfile` and, for retries, `retryOf`. STEP bytes and the template and
post are fetched by ID at claim time; a snapshot alone is not a backup of the files.

For a plate recipe `camProfile` holds:

| Field | Value |
|---|---|
| `material`, `materialName`, `materialKind` | The material's id, its name, and `metal`, `plastic` or `wood` |
| `workholding` | `screws` or `none` |
| `recipe` | Version 2 constants: `workholding.parts` (`screws-through-part-holes` or `none`), `installScrewsAfter:"bores"` for screws only, no tabs, no onion skin, split output with outside contours last, and `cutters:"by-size-v1"` |
| `cutterStrategy` | As in the setup |
| `geometrySelection` | `plate-brep-v1` |
| `boreMaxDiameter` | Computed: 1.875 × the smallest ticked cutter's diameter, rounded to 0.0001 mm (7.5 for a 4 mm cutter) |
| `boreRange` | `1.875`, single-cutter jobs only: each attempt bores up to this many diameters of the cutter it uses, replacing `boreMaxDiameter` for that attempt |
| `pocketFinishing`, `featureFit`, `entryFit` | Wall finishing on or off; `fusion-planar-offset-v1`; `minimum-helix-v1` |
| `entryFallback` | `quarter-helix-v1`: the operation's smallest cutter may retry a pocket entry with a helix a quarter of its diameter |
| `singleTool` | `single-cutter-v1`, only for plastic and wood or composite jobs with "Largest cutter that fits": one of the candidates does the whole job |
| `output` | `split:"operation-and-tool"`, optional `combined:"same-tool-pauses-v1"` |
| `operations` | Each with its ordered cutter `candidates` (tool geometry, tool number and cutting values), largest first |

Jobs frozen earlier keep their older values, which stay valid:
`entryFallback:"4mm-quarter-helix-v1"` (the 4 mm cutter with a 1 mm helix),
`singleTool:"polycarbonate-5-or-4-v1"`, `boreMaxDiameter:7.5`, and no
`workholding`, `materialName`, `materialKind` or `recipe.cutters`.

## Profiles

The `cam-profiles` setting, read and written through `/api/profiles`
(`lib/cam-profiles.ts`):

```
{revision,
 materialList:[{id,name,kind:"metal"|"plastic"|"wood"}],
 tools:[{id,name,number,diameter,flutes,fluteLength,overallLength,shaftDiameter,
         bodyLength,shoulderLength,gaugeLength}],
 materials:[{id,tool,material,rpm,feed,plunge,ramp,stepdown,stepover,coolant,
             finishing?,enabled}],
 templates:[...]}
```

- `materialList` holds 1 to 40 materials with different names (≤60 characters).
  When it is absent the three defaults apply: `polycarbonate` (plastic), `6061`
  and `7075` (metal), named Polycarbonate, 6061 aluminum and 7075 aluminum.
- `materials` holds one cutting-value profile per tool and material; `material` is
  a material id. `enabled` is the "Use this cutter for …" tick.
- A profile saved before the tick existed has no `enabled`. It then counts as
  ticked only for 4, 5 and 6 mm tools (4 and 5 mm for `polycarbonate`)
  (`cutterEnabled`). Every save writes `enabled` explicitly.
- Per material, at most 6 tools may be ticked, each a different diameter. A save
  that breaks this, or that keeps profiles for a removed material, is refused.
- Tool diameters are mm, 0.01–100; any size is accepted.
- Cutter roles are derived from the ticked tools by `stageCutters`
  (`lib/plate-recipe.ts`); the rules are in the
  [specification](../PROJECT-CONTEXT.md#machining-decisions).

## Database

`<data>/beancam.sqlite`, where `<data>` is `BEANCAM_DATA_DIR` or `app/data` for the
`local` workspace (`lib/workspace.ts`).

| Table | Columns |
|---|---|
| `parts` | `id`, `name`, `bytes` (STEP), `mesh` (JSON) |
| `setups` | `id`, `name`, `json`, `updated` |
| `assets` | `id`, `name`, `kind` (`post`, `template`, `tools`), `bytes`, `hash` |
| `jobs` | `id`, `name`, `snapshot`, `status`, `stage`, `token`, `lease`, `created`, `error`; index `jobs_queue` |
| `artifacts` | `id`, `job`, `name`, `kind` (`f3d`, `nc`, `instructions`), `bytes`, `hash` |
| `settings` | `key`, `value` |
| `runners` | `id`, `seen` |

There are no foreign keys; handlers enforce the relations and removal rules.
Settings keys: `machine`, `cam-profiles`, `tool-number-overrides`, `default-post`,
`rapid-rates`, `screw-workholding`, `runner-mode:<runner>`,
`runner-outdated:<runner>`, and per job
`job-summary:<id>`, `job-progress:<id>`, `job-attempts:<id>`, `job-checks:<id>`,
`job-screws:<id>`. Assets never change once stored; there is no route to delete one.

**Default plate recipe** (`lib/default-recipe.ts`). When `settings` is saved with a
template selected, no recipe selected and no recipe existing, BeanCAM adds the
recipe `bean-plate-recipe` ("Plate recipe") and selects it, provided the template
has a bore, a 2D Adaptive whose own stock to leave is above 0 and at most 5 mm, and
at least two 2D Contour operations (first = pocket wall finishing, last = outside
contours). Wall finishing is off. Otherwise nothing is added.

## Runner protocol

`POST /api/runner`, JSON up to 1 GiB. Every request carries `action`, `runner`
(1–100 characters), `connectionOnly` and `capabilities`, and records that the
runner was seen.

Capabilities: `cam-profiles-v1`, `operation-tool-output-v1`, `feature-fit-v1`,
`plate-recognition-v1`, `same-tool-pauses-v1`, `4mm-quarter-helix-v1`,
`cutter-sets-v1`. A job is only given to a runner that has every capability its
snapshot needs: in that order, a recipe (`camProfile`), split output, `featureFit`,
`geometrySelection`, combined output, any `entryFallback`, and `recipe.cutters`.
Every plate-recipe job made now has `recipe.cutters`, so it needs `cutter-sets-v1`
(add-in 0.9.0). When a runner asks for work, jobs are queued and none suits it,
the server notes `runner-outdated:<runner>`, which the poll reports as
`runnerOutdated`.

- `claim` → `{job:null}` or `{job:{id,token,snapshot,files,assets}}`, with
  `files:[{id,name,bytes}]` (base64 STEP) and `assets:[{kind,name,bytes}]` (post and
  template). A connection-test runner never gets a job. A runner that claims again
  before reporting progress gets the same job with a new token.
- `heartbeat`: with `id,token` renews the lease.
- `progress`: `id,token,stage` (200 characters), optional `progress` with a phase
  (preparing, importing, setup, recognition, toolpaths, validating, exporting,
  uploading) and counts. Renews the lease.
- `fail`: `id,token,error`, optional `retryable`. Retryable failures requeue the
  job, up to 3 attempts in total.
- `complete`: `id,token,files:[{name,bytes}]`. Names must match the
  [output names](#output-files); at most 10,000 files, each ≤100 MiB of base64 and
  not empty. Then the completion evidence, the safety check and the screw check
  run, and one transaction publishes everything.

Job status: queued → running → complete, failed or cancelled. A lease that expires
requeues the job from the start, up to 3 attempts, then fails it; each ended
attempt is logged (`job-attempts:<id>`). Cancelled, expired or completed tokens
cannot report. There is no resume part-way and no idempotency key on `generate`.
Add-in timings and retry rules are in the [add-in guide](../app/fusion/README.md).

## Output files

Stored names for plate-recipe jobs, per occupied sheet `N`:

- `sheet-N.f3d`
- `sheet-N-SS-<stage>-tT.nc`: `SS` is the sequence, `T` the frozen tool number;
  stages are `bores`, `pocket-roughing`, `pocket-finishing`, `outside-contours`
  (`internal-contours` only in old jobs)
- `sheet-N-run-order.json`
- `sheet-N-one-path-tT.nc` when one path manufacturing was requested

Jobs without a plate recipe produce `sheet-N.f3d` and `sheet-N.nc`.

**Run order.** Schema 1 lists the operation groups. Schema 2 (plate recipes) adds
per-feature evidence: identity, depth, the cutter tests in preference order and
geometry digests. It also carries `screwHoles`
(`[{placement,x,y,diameter,counterbored?}]`, work mm), `singleTool` (the tool
number used) for single-cutter jobs, the `installScrewsAfter` marker on the last
bore group, and `combined` for one-path jobs. A job with `workholding:"none"` has
no `installScrewsAfter` marker, must not carry `screwHoles`, and may have a sheet
with no bore group. `combined` is:
`{file,tool,groups,pauseBetweenGroups:true,parkAfterBores:true,machineHome:{x:0,y:0,z:0}}`.
What the server requires of it is listed under
[Completion evidence](ARCHITECTURE.md#completion-evidence).

### Download names

Stored names never change. NC downloads are renamed by `lib/output-names.ts` to
`<Job>-sheet<n>-T<tool>_<diameter>mm-op<sequence>.nc` (for example `MyJob-sheet1-T1_4mm-op1.nc`;
the diameter is in mm to at most 3 decimals, so a 1/4 in cutter gives `6.35mm`)
and `<Job>-T<tool>_<diameter>mm-one-path.nc`; other files become
`<Job>-<stored name>`. Spaces are removed from the job name.

### Removal and retention

Nothing expires. Removing a job deletes its outputs and all its `job-*` settings;
queued and running jobs must be cancelled first. Removing a setup keeps parts and
outputs. A part used by a saved setup or by a queued or running job cannot be
removed; completed jobs keep working after their part is removed because they hold
frozen geometry.

## Limits

- STEP: ≤20 MB per file, 1–30 files and ≤100 MB per request, ≤500,000 triangles,
  30 s to read; at most two parsed at once.
- Machine files ≤5 MB; profiles ≤1 MB; other browser JSON ≤5 MB; remove ≤64 KB.
- Request bodies are refused as soon as they pass their limit, and time out after
  120 s, or 600 s for STEP uploads and runner results (`lib/request-limit.ts`).
- Viewer: 3 million segments per file, 200,000 per arc. Safety check: 8 million
  segments per file.

## Units

Stored lengths are mm. The browser's unit (`beancam.units`, inches by default) only
changes display and input. In inch mode tool sizes stay in mm and profile feeds in
mm/min; profile stepdown, stepover and stock to leave show in inches to 5 decimals;
viewer rapids and feed readout show in in/min.

## Material-specific pocket stepdown

A pocket-roughing operation in a recipe may carry `materialStepdowns`, a map from
a material id in the material list to a positive mm value (≤1000). When the job's
material has an entry it becomes the frozen `overrides.maximumStepdown`; otherwise
the operation's common override applies, then the tool profile's stepdown.
