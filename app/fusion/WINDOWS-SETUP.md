# Test Fusion on Windows with BeanCAM on your Mac

Both computers must be able to reach each other on the same local network.
The Mac keeps the app/database; Windows runs Fusion and the BeanCAM add-in.
This connection test needs no STEP files, machining presets, CAM template or post.

## 1. Make BeanCAM reachable on the network

In the Mac Terminal running BeanCAM, press Ctrl+C. Start the app on port 3002:

```sh
cd ~/Documents/ChatGPT/BeanCAM/app
~/Downloads/BEANParts-main/.runtime/node-v24.22.1-darwin-arm64/bin/node node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port 3002
```

On Windows, open http://YOUR_MAC_IP:3002 in a browser. Use the Mac's current Wi-Fi
IP address, not localhost. Leave the Mac app running. A network with client
isolation may prevent the computers reaching each other; use an allowed shared
LAN. Do not disable firewalls or expose this test server to the public internet.

## 2. Configure the runner

1. Extract the runner ZIP into a permanent folder on Windows.
2. Copy the private `config.json` from the Mac's
   `Documents/ChatGPT/BeanCAM/app/fusion/BeanCAM/` folder directly to Windows.
   Do not share the key in chat or include it in a public repository.
3. Open `Configure-BeanCAM.html` locally on Windows.
4. Enter the same Mac address you just opened in the browser.
5. Import that copied Mac configuration to fill the matching key. Leave
   **Connection test only** selected, then download the new `config.json`.
6. Move the new file into the extracted `BeanCAM` folder beside `BeanCAM.py`.
   Its name must be exactly `config.json` (rename `config (1).json` if needed).

The package contains no real credentials. Fusion uses its bundled Python;
you do not need to install Node, Python or this web app on Windows.

## 3. Run the add-in

In Fusion, open Utilities → Scripts and Add-Ins → Add-Ins. Use the add/browse
control to select the extracted `BeanCAM` folder (containing BeanCAM.py and
BeanCAM.manifest), then run BeanCAM. Keep Fusion open.

After a few seconds, BeanCAM on the Mac should show **Fusion connected · test only**.
Connection-only mode sends heartbeats but never claims queued CAM jobs.
For connection errors, check Fusion's Text Commands/log output. An invalid-credential
error means the key differs; a network/timeout error means the Mac address,
server binding or network needs attention. No real CAM files are produced by
this connection test.

Only after connection testing and configuration review, regenerate config.json
with Connection test only cleared, stop the add-in and run it again to process
jobs. Feature-fit code supports resolved horizontal CAD faces and closed CAD
loops; unsupported selections fail with review diagnostics. Machining presets,
source template geometry, NC posting and editable F3D need real Fusion testing.
