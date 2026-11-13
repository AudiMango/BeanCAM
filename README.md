# BeanCAM by Team 1833

BeanCAM turns flat STEP plates into CNC router programs. You upload the parts,
BeanCAM arranges them on sheets, an Autodesk Fusion add-in generates the toolpaths,
and you get an editable Fusion file (F3D) and posted NC files per sheet, with a 3D
viewer to check the toolpaths before cutting.

It is made by FRC Team 1833 for FRC teams and other small shops that cut flat
plates (aluminum, polycarbonate or your own materials) on a CNC router and already
use Autodesk Fusion.
You run it yourself, on your own computer or shop network. There are no accounts.

**Status: alpha.** The automated tests pass, but the current add-in has not yet been
run in real Fusion from this version, and nothing has been verified by cutting. Read
[Safety](#safety) and the [current status](PROJECT-STATUS.md) before relying on it.

## What it does

- Reads flat plates from STEP files (one solid per file) and shows them in 3D.
- Nests the real part outlines onto one or more sheets, with rotation, spacing and
  edge margin; you can also arrange parts by hand.
- Sends the frozen layout to Fusion, where the add-in places the parts, creates the
  stock and work origin (lower-left corner, stock top) and generates bores, pockets
  (including counterbores and stepped pockets) and outside contours.
- Uses the flat end mills you choose, metric or inch, and picks among them by size.
- Checks the posted NC before offering it: a program that cuts into a part is
  rejected, and, when parts are held with screws, holes that are unsafe for the
  screws are flagged.
- Gives you, per sheet: one F3D archive, one NC file per stage and cutter, and a
  run-order file. Completed jobs open in a 3D toolpath viewer with playback.

## What it does not do

- No tubes, 3D surfacing, two-sided machining, tabs or onion skin.
- No machine control: it does not send programs to a router.
- No material-removal or collision simulation; the viewer shows tool-centre paths.
- No post processor, Fusion template, tool library or cutting values are included.
  You upload your own and enter your own feeds and speeds.
- No accounts, part database, bill of materials, inventory or ordering.
- Not a hosted service. The data layer is prepared for one later, but it is not built.

## Requirements

- **BeanCAM computer:** Node.js 24 or newer and pnpm (Windows, macOS or Linux).
- **Fusion computer:** Autodesk Fusion with the Manufacture workspace, on Windows or
  macOS. It can be the same computer or another one on your network. Fusion must
  stay open while jobs are generated.
- Your own Fusion CAM template (`.f3dhsm-template`), post processor (`.cps`) and
  tool library (`.tools` or `.json`) for your machine.
- Python 3.9+ only if you want to run the add-in tests or build the add-in ZIP.

## Quick start

From the `app/` folder:

```sh
pnpm install --frozen-lockfile
npm run setup:runner
npm start
```

`npm run setup:runner` creates the private key the Fusion add-in uses to talk to
BeanCAM. `npm start` builds the app and serves it at http://127.0.0.1:3002 for this
computer only. To use it from other computers on your network, run `npm run build`
once and then `npm run start:lan`. See [Operations](docs/OPERATIONS.md).

## First-time setup

1. **Runner key:** `npm run setup:runner` (above). Restart BeanCAM afterwards.
2. **Install the add-in in Fusion:** follow the
   [add-in setup guide](app/fusion/WINDOWS-SETUP.md) (Windows and macOS). BeanCAM
   shows when Fusion is connected.
3. **Upload your machine files:** in Settings, upload your Fusion CAM template, post
   processor and tool library, select them, and save. If the template has a Bore, a
   2D Adaptive and two 2D Contour operations, BeanCAM adds a **Plate recipe** for you;
   otherwise add one in Settings.
4. **Set materials and cutters:** under Settings → CAM profiles:
   - **Materials:** a new install lists Polycarbonate, 6061 aluminum and 7075
     aluminum. Add, rename or remove materials and give each a type (Metal, Plastic,
     Wood or composite).
   - **Tools:** copy your flat end mills from the tool library. Any diameter works,
     metric or inch.
   - **Material profiles:** for each cutter and material, tick **Use this cutter
     for …** and enter speeds, feeds, stepdown and stepover. BeanCAM never guesses
     them; a job with missing values is refused. As a starting point you can press
     **Use Team 1833 feeds and speeds**: it fills in Team 1833's own values for
     single-flute 4, 5 and 6 mm cutters in polycarbonate, 6061 and 7075 (set for
     their Sienci AltMill, cutting dry). Check them against your machine and
     cutters before saving.
5. **Upload STEP files** and set quantities, stock size and material.
6. **Create CAM.** Choose how the parts are held (screws through bored holes, or
   your own method). BeanCAM arranges the parts and queues the job; Fusion
   generates it.
7. **Review before cutting:** open **View toolpaths**, answer any screw review, open
   the F3D in Fusion, and simulate.

## Safety

BeanCAM generates machine programs automatically. They can be wrong.

- Review and simulate every program before running it. Check stock size, work
  origin, tools, feeds, depths and workholding in Fusion and at the machine.
- BeanCAM's checks reduce some mistakes; they do not prove a program is safe.
- You are responsible for your machine, your material and the people near it.
- BeanCAM comes with no warranty of any kind.

## Documentation

| Document | Contents |
|---|---|
| [PROJECT-CONTEXT.md](PROJECT-CONTEXT.md) | Scope and the machining and interface decisions |
| [PROJECT-STATUS.md](PROJECT-STATUS.md) | What is verified, what is not, known limits |
| [app/README.md](app/README.md) | Using and developing the web app |
| [app/fusion/README.md](app/fusion/README.md) | The Fusion add-in: behaviour, failures, updating |
| [app/fusion/WINDOWS-SETUP.md](app/fusion/WINDOWS-SETUP.md) | Add-in installation, step by step |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Running, configuring, backing up, upgrading, testing |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Code map and how a job flows through the system |
| [docs/API-AND-DATA.md](docs/API-AND-DATA.md) | HTTP routes, database and file formats |

## Your data

Everything you upload or generate is stored in one SQLite database under
`app/data/` on the BeanCAM computer and is kept until you remove it. STEP files,
outputs, machine files, the database and keys are never part of this repository;
back up `app/data/` yourself.

## Credits and licence

BeanCAM is developed by FRC Team 1833. Some of its CAM logic was first developed in
Team 1833's BEANParts tool. Earlier experiments were based on
[AutoCAM-FRC](https://github.com/AutoCAM-FRC); a test fixture derived from it keeps
its MIT licence in `app/scripts/fixtures/AutoCAM-LICENSE`.

No licence has been chosen for BeanCAM itself yet, so the repository has no licence
file.
