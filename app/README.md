# BeanCAM web app

The web app, the Fusion add-in source (`fusion/`) and the tests live here. Start
with the [repository guide](../README.md); it has the first-time setup steps.

## Run

Requires Node.js 24+ and pnpm. From this folder:

```sh
pnpm install --frozen-lockfile
npm run setup:runner   # once: creates the runner key
npm start              # builds, then serves http://127.0.0.1:3002
```

| Command | Use |
|---|---|
| `npm run dev` | Development server on 127.0.0.1:3002 |
| `npm start` | Builds, then serves this computer only |
| `npm run build` then `npm run start:lan` | Serves the shop network on port 3002 (`start:lan` does not build) |
| `npm run setup:runner` | Creates `BEANCAM_RUNNER_KEY` in `.env.local` and a matching add-in `config.json` |
| `npm run package:runner` | Writes the add-in ZIP to `data/BeanCAM-Runner.zip` |

On a network, open BeanCAM by this computer's name or IP address. Any other name
(DNS alias, reverse proxy, port-forward) must be listed in `BEANCAM_ALLOWED_HOSTS`
or the API answers 403. Settings, backups, upgrading and troubleshooting are in
[Operations](../docs/OPERATIONS.md); `.env.example` lists the server variables.

## Using it

**Settings (once).** Upload your Fusion CAM template, post processor and tool
library. Then, under **CAM profiles**:

- **Materials:** your own list. Each material has a name and a type (Metal,
  Plastic, Wood or composite). A new install starts with Polycarbonate, 6061
  aluminum and 7075 aluminum. The type decides the cutter rule below and how far
  apart BeanCAM expects screws to be (metals are treated as stiffer). Removing a
  material removes its cutting values.
- **Tools:** copy your flat end mills from the library, or add them by hand. Any
  diameter works, metric or inch; sizes are shown in mm.
- **Material profiles:** each tool and material has a tick, **Use this cutter for
  …**, and its cutting values. Tick up to 6 cutters per material, one per
  diameter. BeanCAM only chooses among ticked cutters.

When you save a first template and no recipe exists, BeanCAM adds a
**Plate recipe** if the template has a Bore, a 2D Adaptive (with stock to leave) and
two 2D Contour operations; otherwise use **Add plate recipe**. **Save settings**
also saves unsaved profile edits. Nothing here is included with BeanCAM, and it
never fills in cutting values on its own, except that tools copied from a library with
6061 values and no 7075 values get the 6061 values as a 7075 starting point.
**Use Team 1833 feeds and speeds** (Material profiles) is an optional starting point:
it sets Team 1833's values for single-flute 4, 5 and 6 mm tools in polycarbonate,
6061 and 7075 (whichever of those you still have) as a draft you check and save.
It does not tick the 6 mm cutter for polycarbonate; that team does not use it
there. The values were chosen for that team's cutters and Sienci AltMill, cutting
dry. Other sizes and materials get no values.

Settings saved before materials and ticks existed keep their meaning until you
save the profiles again: the three original materials, 4, 5 and 6 mm cutters for
the two aluminums, 4 and 5 mm for polycarbonate. Saving writes the ticks.

**Create CAM.** Upload STEP files (each file is reported as added, already in the
library, or why it failed), set quantities, stock and material, then **Create CAM**.
BeanCAM arranges the real part outlines, shows how many layouts it has tried, and
can be stopped with **Stop arranging**, which keeps the best layout so far. The
layout view also shows the smallest blank each sheet needs. Arranging by hand is
optional: a valid hand-edited layout is queued as it is.

A fresh install starts with 24 × 24 × 0.25 in stock, 6 mm part spacing, 0.5 in edge
margin and 15° rotation steps; spacing, margin and rotations saved in Settings win.
Lengths follow the chosen unit except tool sizes (mm) and profile feeds (mm/min).

**Cutter strategy** (shown when a plate recipe is selected). BeanCAM assigns the
ticked cutters by size:

- **Largest cutter that fits** (default).
  - Metals: the smallest cutter bores the holes; pockets try every cutter from the
    largest down; outside contours try all but the smallest (with one ticked
    cutter, it does everything).
  - Plastics, wood and composites: one cutter for the whole job. Each ticked
    cutter is tried, largest first; a larger one is tried only when its values
    are complete. If a feature rejects it, the whole job restarts with the next
    smaller cutter.
- **Smallest cutter only**: the smallest ticked cutter does every operation.

Holes larger than the bore cutter, up to 1.875 × its diameter (7.5 mm for a 4 mm
cutter), are bored; larger ones are cut as pockets. If no cutter can enter a small
pocket, the operation's smallest cutter, if it fits, retries with a helix a quarter
of its diameter (1 mm for 4 mm).

**Hold parts with** (shown when a plate recipe is selected):

- **Screws through bored holes** (default): the programs stop after the bores so
  you can screw each part down, and the screw check below runs.
- **My own method** (vacuum, tape, a fixture): no screw stop, no screw check and no
  hold for review. A sheet without bored holes is allowed. One path manufacturing
  is not available. Nothing in the program keeps a part in place when it is cut
  free; that is up to you.

**One path manufacturing** (off by default; only for jobs that use one cutter and
are held by screws) adds one combined program per sheet with pauses between
operation groups. It is an alternative to the individual files; never run both. See
[Operations](../docs/OPERATIONS.md#one-path-manufacturing).

**Completed jobs** provide one F3D per sheet, one NC file per stage and cutter, and
a run-order file. NC files download under the job's name, for example
`MyJob-sheet1-T1_4mm-op1.nc`. Two checks decide whether the NC files are offered:

- **Safety check.** Posted NC is checked against the placed parts before a job
  completes. A job whose program cuts into a part fails. An older completed job
  that fails today's check shows **Do not run** and hides its NC files.
- **Screw check** (jobs held by screws). BeanCAM marks bored holes a later cut
  would reach as no-go and selects screws per part. If a part needs a no-go hole or lacks support, the job
  shows **Review screws**: its NC files stay hidden until you **Approve** (after
  ticking the acknowledgement) or **Cancel job**. Screw head size is under Settings.

**View toolpaths** opens the 3D viewer, read from the posted NC:

- Opens on the parts being cut (**Fit**); **Sheet** frames the whole stock.
- Paths coloured by stage; plunges highlighted, rapids dashed; per-file toggles.
- Playback with speed control, stepping by NC line, click a path to jump to it,
  stops at program pauses and at the screw stop.
- From the screw stop on: selected screws, no-go holes, and outside contours
  coloured green to red by how well nearby screws support the part.
- Estimated run time from the rapid limits in Settings (acceleration ignored).
- `G53`/`G28` machine moves cannot be placed in work coordinates and show as gaps.

It is not a material-removal or collision simulation.

**Removing files.** Remove buttons appear only when the server has
`BEANCAM_LOCAL_DELETE=true`, which lets everyone who can open the app remove
stored files. Each removal needs a ticked checkbox and a final **Remove**. Nothing
is ever removed automatically.

## Source

| Path | Contents |
|---|---|
| `src/app/api/` | Server routes (Node runtime, SQLite) |
| `src/components/` | The interface, viewers and dialogs |
| `src/lib/`, `src/workers/` | Layout, nesting, recipes, NC reading, checks, storage |
| `fusion/BeanCAM/` | Fusion add-in; see the [add-in guide](fusion/README.md) |
| `tests/` | Unit tests (`*.test.ts`) |
| `scripts/` | Route tests, STEP reader, runner setup and packaging |
| `data/`, `.env.local`, `fusion/BeanCAM/config.json` | Your data and keys; ignored by Git |

The [architecture](../docs/ARCHITECTURE.md) and [API and data](../docs/API-AND-DATA.md)
documents describe the code in detail.

## Tests

```sh
npm run typecheck
npm test            # tsx --test tests/*.test.ts, then scripts/test-*.cjs
npm run test:runner # add-in logic in Python, with stand-ins for the Fusion API
npm run build
```

`npm run test:runner` needs Python 3.9+ (`PYTHON` can point at one). Neither suite
runs Fusion. See [current status](../PROJECT-STATUS.md) for what has and has not
been verified in real Fusion and on a machine.
