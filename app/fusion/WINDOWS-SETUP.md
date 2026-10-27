# Separate Fusion computer setup

For Windows Fusion with BeanCAM on another host; also applicable to a separate
Mac runner. Current active test deployment runs both app and Fusion on one Mac.
Use this guide only when creating a separate runner.

## Web host

From the app checkout with Node.js 24+, pnpm and configured private server key:

```sh
pnpm install --frozen-lockfile
npm run build
npm run start:lan
```

Open `http://YOUR_MAC_IP:3002` on the runner computer to verify connectivity.
Use the host's current reachable LAN address; localhost on the runner will not
reach another machine. The host's IP address or computer name works as is; any
other name (a DNS alias, for example) must be added to `BEANCAM_ALLOWED_HOSTS` on
the server, or BeanCAM answers 403. This is a local test service, not a public authenticated
production deployment. Full operational details are in the repository's
`docs/OPERATIONS.md` (not included in the runner ZIP).

## Runner configuration

1. Extract the credential-free runner bundle into a permanent folder.
2. Obtain the matching web host runner key privately. Do not commit or share it.
3. Open the bundled `Configure-BeanCAM.html`, enter the web host address and matching
   key (or import its private configuration). Keep **Connection test only** selected.
4. Download `config.json` and put it beside `BeanCAM.py` in the `BeanCAM` folder.
   The filename must be exactly `config.json`, not `config (1).json`.
5. In Fusion → Utilities → Scripts and Add-ins → Add-ins, add that folder and Run.
   Leave Fusion open. No Node/app/separate Python installation is needed on a
   Fusion-only runner computer.

The app should report the connected runner in test-only mode. This only proves
HTTP connectivity/authentication, not CAD import or toolpath generation. Test-only
mode does not claim queued jobs. Check the installed `BeanCAM-runner.log` if it
fails: invalid credential means keys disagree; connection failure means address,
server binding or network reachability needs diagnosis.

## Enable processing

Review pending jobs and machine/template/post/profiles first. Set connection-only
to false in private config, then Stop and Run the add-in (it rereads `config.json`).
The runner then claims queued jobs. A mapped BEAN profile activates
recognition; an empty-selection imported template alone is insufficient. Real
Part 48 generation was verified on the Mac; this does not establish Windows parity
or new-machine/template correctness. Check exact stock, WCS, selections, outputs
and exported archive before treating a new installation as validated.

## Updating the add-in

1. Wait until the runner is not processing a job.
2. From the new bundle's `BeanCAM` folder, copy **all** `.py` files and
   `BeanCAM.manifest` over the installed `BeanCAM` folder. Keep the installed
   `config.json`. If the installed manifest had `"runOnStartup": true`, set it to
   true again in the copied manifest.
3. Fully quit Fusion and start it again, then Run the add-in. Stop/Run alone can
   keep the old code loaded.
4. Check `BeanCAM-runner.log` in the `BeanCAM` folder for
   `Runner starting (version 0.5.0)`, the version in the new manifest. No version,
   or an older one, means the old code is still loaded.

Capabilities and limitations are described in `app/fusion/README.md` in the BeanCAM
repository (not included in the runner ZIP).
