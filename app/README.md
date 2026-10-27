# BeanCAM application

The maintained standalone app lives here. Start with the [repository guide](../README.md)
and [current status](../PROJECT-STATUS.md); [architecture](../docs/ARCHITECTURE.md)
and [API/data](../docs/API-AND-DATA.md) describe the actual implementation.

Requires Node.js 24+ and pnpm. From this directory:

```sh
pnpm install --frozen-lockfile
npm run dev
```

Open http://127.0.0.1:3002. For built LAN testing:

```sh
npm run build
npm run start:lan
```

`start:lan` does not build; `npm start` builds via `prestart` and starts loopback
production. Open the app by this computer's hostname or IP; any other name (DNS
alias, reverse proxy, port-forward) must be listed in `BEANCAM_ALLOWED_HOSTS` or
the API answers 403. All commands, private configuration, upgrading, desktop
deployment and regression tests are documented in [Operations](../docs/OPERATIONS.md).

## Current workflow

Upload/select STEP files and quantities, enter stock/material, then Create CAM.
Uploads report each file: added, already in the library, or why it failed.
BeanCAM nests actual projected silhouettes, validates the result and queues an
immutable job for Fusion. Manual layout review/editing remains optional: Create CAM
queues a valid hand-edited layout as is, re-nests an automatic one made for other
quantities or settings, and shows the setup issues when a hand-edited layout has
problems. Quantity changes keep the other parts' placements (undoable). Machine
assets/settings are reusable; **Save settings** also saves unsaved CAM profile
edits. A fresh checkout intentionally contains no real CAD, credentials or
production machine presets. Fresh installs start in round inches (24 × 24 × 0.25 in
stock, 5/16 in spacing, 1/2 in margin); lengths follow the chosen unit except tool
sizes (mm) and profile feeds (mm/min).

Default cutter: 4 mm throughout. Optional maximum-diameter mode uses 6→5 mm for
supported aluminum non-bore features; Bore and polycarbonate remain 4 mm.
Pockets use Adaptive with optional wall finishing; current Part 48 initial test
has finishing disabled and zero roughing radial stock. Outside contours run last.
Do not invent missing feeds/speeds or enable an unconfigured finishing pass.

Completed setups provide editable F3D, stage/tool NC and run-order JSON. Posted NC
is checked for gouges before a job completes; a completed job whose NC fails the
check (older jobs are checked once, "Checking files…") shows **Do not run** and
hides its NC downloads. **View toolpaths** opens the 3D toolpath viewer
(`ToolpathViewer.tsx`), read from the posted NC in a background worker
(`lib/nc-toolpath.ts`), and still shows flagged files with the problem:

- Opens framed on the parts being machined (**Fit**); **Sheet** frames the whole
  stock. Scroll zoom moves toward the cursor in both 3D viewers.
- Stock and the job's frozen part placements (same math as the runner's
  `placement.py`; removed source parts fall back to an extruded outline).
- Tool-centre paths coloured by stage; plunges highlighted, feeds above the stock
  lighter, rapids dashed. Per-file toggles; one-path program or individual files.
- Playback with speed control, step by NC line, click a path to jump there, stop
  at program pauses (`M0`, screw stop between files), current line/tool/feed/XYZ.
- Estimated run time. Rapid limits (default 200 ipm X/Y, 100 ipm Z) are edited
  under Machine settings → Toolpath viewer timing; feeds are capped by the same
  per-axis limits; acceleration is ignored; pauses are not timed.
- `G53`/`G28` machine-coordinate moves cannot be placed in work coordinates and
  are shown as gaps, not invented lines.

It is not stock-removal or collision simulation. Source STEP has its own 3D viewer;
both share `lib/three-stage.ts`. Queue, Saved Files and Settings expose the
remaining workflows.

Remove buttons appear only when the server has `BEANCAM_LOCAL_DELETE=true`, which
lets everyone using the local test app remove. Remove opens a modal requiring an
unchecked checkbox and final explicit action. Without that flag the API requires a
separate admin key (`BEANCAM_ADMIN_KEY`); the UI has no key-entry control. Shared
BeanParts permissions remain future work. No automatic cleanup or expiry. Protect
permanent data and private config.

## Source and tests

- `src/app/api/`: actual server handlers; Node SQLite/worker runtime. Host
  allow-list and request limits: `src/lib/host-check.ts`, `request-limit.ts`;
  security headers: `next.config.ts`.
- `src/components/`: standalone UI and reusable geometry/viewing pieces.
- `src/lib/`, `src/workers/`: domain, recipe, layout, parsing and persistence.
- `fusion/BeanCAM/`: maintained desktop add-in source; see [runner setup](fusion/README.md).
- `scripts/`: test checks, credential setup, fixture parsing, packaging and
  `run-python.cjs` (finds Python 3.9+ for runner tests; `PYTHON` overrides).
- `data/`, `.env.local`, `fusion/BeanCAM/config.json`: ignored local data/secrets
  (`.env.example` lists the server variables).

```sh
npm run typecheck
npm test
npm run test:runner
npm run build
```

Optional real-CAD tests require ignored local data; see the operations test matrix.
Standard checks plus actual Part 48 generation/preview/downloads passed October 25;
October 26 native tests reopened exported F3D for the tested parts. Physical
machining remains unverified, and code newer than checkpoint 1366fe7 is not yet
Fusion-verified ([checkpoint notes](../VERSION-CHECKPOINT.md)).
Do not use old archived "pending" checkpoints as current setup instructions.

The [integration handoff](../docs/BEANPARTS-INTEGRATION.md) describes work for the
separate BeanParts agent. No BeanParts dependency, shared auth, host data mapping,
writeback or production storage migration is implemented yet. AutoCAM reference
checkouts/patches are not application runtime dependencies; preserve their attribution.

Optional **One path manufacturing** (off by default) adds a same-cutter combined
program with pauses between operation groups. After bores it retracts Z then
parks XY at established machine home for screws. Other group pauses raise Z only.
It restores the raised return/spindle/approach sequence on resume. Individual
programs remain available as alternatives; never run both alternatives. Cutter
changes require separate files. See current status and Operations for native-post
verification and the remaining physical air test.
