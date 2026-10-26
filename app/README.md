# BeanCAM application

The maintained standalone app lives here. Start with the [repository guide](../README.md)
and [current status](../PROJECT-STATUS.md); [architecture](../docs/ARCHITECTURE.md)
and [API/data](../docs/API-AND-DATA.md) describe the actual implementation.

Requires Node.js 24+. From this directory:

```sh
pnpm install --frozen-lockfile
npm run dev
```

Open http://127.0.0.1:3002. For built LAN testing:

```sh
npm run build
npm run start:lan
```

`npm start` builds via `prestart` and starts loopback production. All commands,
private configuration, desktop deployment and regression tests are documented in
[Operations](../docs/OPERATIONS.md).

## Current workflow

Upload/select STEP files and quantities, enter stock/material, then Create CAM.
BeanCAM nests actual projected silhouettes, validates the result and queues an
immutable job for Fusion. Manual layout review/editing remains optional. Machine
assets/settings are reusable. A fresh checkout intentionally contains no real
CAD, credentials or production machine presets.

Default cutter: 4 mm throughout. Optional maximum-diameter mode uses 6→5 mm for
supported aluminum non-bore features; Bore and polycarbonate remain 4 mm.
Pockets use Adaptive with optional wall finishing; current Part 48 initial test
has finishing disabled and zero roughing radial stock. Outside contours run last.
Do not invent missing feeds/speeds or enable an unconfigured finishing pass.

Completed setups provide editable F3D, stage/tool NC and run-order JSON. **View
toolpaths** opens the 3D toolpath viewer (`ToolpathViewer.tsx`), read from the
posted NC in a background worker (`lib/nc-toolpath.ts`):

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

Remove opens a modal requiring an unchecked checkbox and final explicit action.
The local test app permits everyone to remove only when
`BEANCAM_LOCAL_DELETE=true`. Without it the API requires a separate admin key;
the current UI has no key-entry control. Shared BeanParts permissions remain future
work. No automatic cleanup or expiry. Protect permanent data and private config.

## Source and tests

- `src/app/api/`: actual server handlers; Node SQLite/worker runtime.
- `src/components/`: standalone UI and reusable geometry/viewing pieces.
- `src/lib/`, `src/workers/`: domain, recipe, layout, parsing and persistence.
- `fusion/BeanCAM/`: maintained desktop add-in source; see [runner setup](fusion/README.md).
- `scripts/`: test checks, credential setup, fixture parsing and packaging.
- `data/`, `.env.local`, `fusion/BeanCAM/config.json`: ignored local data/secrets.

```sh
npm run typecheck
npm test
npm run test:runner
npm run build
```

Optional real-CAD tests require ignored local data; see the operations test matrix.
Standard checks plus actual Part 48 generation/preview/downloads passed October 25.
Native exported F3D reopen/editability and physical machining remain unverified.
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
