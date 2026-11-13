# BeanCAM Fusion runner setup

For **BeanCAM by Team 1833** with Autodesk Fusion on Windows or macOS. Fusion can
be on the same computer as BeanCAM or on another computer on your network.

You need: BeanCAM running, Autodesk Fusion, and the runner key (below). The Fusion
computer needs no Node or separate Python.

## 1. BeanCAM computer

From the BeanCAM `app` folder (Node.js 24+ and pnpm):

```sh
pnpm install --frozen-lockfile
npm run setup:runner
npm run build
npm run start
```

`npm run setup:runner` creates the private runner key (`BEANCAM_RUNNER_KEY` in
`.env.local`). Keep it private. With Fusion on the same computer it also creates
`fusion/BeanCAM/config.json`, so you can skip to step 3.

For Fusion on another computer, start BeanCAM with `npm run start:lan` instead
and open `http://BEANCAM_HOST_IP:3002` in a browser on the Fusion computer to check
that it is reachable. Use the BeanCAM computer's IP address or computer name; any
other name must be listed in `BEANCAM_ALLOWED_HOSTS` on the server, or BeanCAM
answers 403. Your firewall must allow the port. The key travels with each request,
so use plain `http` only on a network you trust.

## 2. Fusion computer: configuration

1. Put the `BeanCAM` add-in folder somewhere permanent.
2. Open `Configure-BeanCAM.html`. Enter the BeanCAM address
   (`http://127.0.0.1:3002` on the same computer, otherwise
   `http://BEANCAM_HOST_IP:3002`) and the runner key.
3. Leave **Computer name** blank to use this computer's own name. Give each Fusion
   computer a different name if you set one.
4. Keep **Connection test only** ticked for the first run.
5. Download `config.json` and put it beside `BeanCAM.py`. The name must be exactly
   `config.json`, not `config (1).json`.

## 3. Fusion

**Utilities → Add-Ins → Scripts and Add-Ins → Add-Ins**: add the `BeanCAM` folder
and **Run**. This is needed once; the add-in starts with Fusion after that. Leave
Fusion open. If `config.json` is missing, the add-in says so and does nothing.

BeanCAM should now show the runner as connected. In connection-test mode this
proves only the address and key; no job is taken.

If it does not connect, read `BeanCAM-runner.log` beside `BeanCAM.py`:
"Invalid runner credential" means the keys differ; a connection error means the
address, `start:lan`, firewall or network needs checking.

## 4. Start processing

1. In BeanCAM Settings, upload your own CAM template and post processor and
   complete the tool and material profiles. None are included.
2. Set `"connectionOnly": false` in `config.json` (or untick the box and download
   again), then Stop and Run the add-in. It now takes queued jobs.
3. Treat the first jobs as a test. Open the exported F3D, check stock, work origin,
   selections, tools and depths, and simulate before cutting. Generated toolpaths
   do not verify your machine setup.

## What is supported

- Flat plates, one solid per STEP file, cut from one side.
- Any cutter sizes: BeanCAM picks cutters by diameter from your tool profiles.
- Through holes larger than the bore cutter, up to 1.875 × its diameter (7.5 mm
  for a 4 mm cutter), are bored. Closed pockets and cutouts, outside contours.
- Counterbores and stepped pockets with flat floors and vertical walls.
- Normal jobs: the largest approved cutter that fits each feature. If nothing can
  enter a small pocket, the smallest cutter may retry with a helix a quarter of
  its diameter when the job allows it.
- One-cutter jobs (plastics, wood): one cutter for the whole job, the largest
  size that passes every check.
- Screw workholding: each bored hole's position and size is reported so BeanCAM
  can show which holes suit workholding screws. With "My own method" (Hold parts with) there
  is no screw stop and a sheet needs no holes.

Islands, undercuts, sloped walls and features on both sides stop with a review
message instead of guessing.

## Updating the add-in

1. Wait until no job is running, then Stop the add-in.
2. Copy **all** `.py` files and `BeanCAM.manifest` from the new `BeanCAM` folder
   over the installed one. Keep your `config.json`.
3. Quit Fusion completely and start it again.
4. `BeanCAM-runner.log` should say `Runner starting (version 0.9.0)`. No version,
   or an older one, means the old code is still loaded.
