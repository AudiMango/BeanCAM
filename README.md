# BeanCAM

Standalone STEP-to-CAM preparation app for FRC Team 1833. Uses Next.js, React,
TypeScript and SQLite, with an Autodesk Fusion add-in as the CAM processing engine.

The interface, layout tools, queue and machining profiles are implemented. Live
Fusion testing has reached toolpath generation, but automatic geometry selection
and successful end-to-end output are still pending. See [PROJECT-STATUS.md](PROJECT-STATUS.md)
for the current blockers and [PROJECT-CONTEXT.md](PROJECT-CONTEXT.md) for decisions.

## Run locally

Requires Node.js 24 or newer:

```sh
cd app
npm install
npm run dev
```

Open http://127.0.0.1:3002. See [app/README.md](app/README.md) for application details
and [app/fusion/README.md](app/fusion/README.md) for the runner. For a runner on a
second computer, the host must listen on its LAN interface and both machines must
be able to reach the configured server URL. Keep connection credentials private.

## Verify

```sh
cd app
npm test
npm run build
python3 scripts/test-fusion-placement.py
python3 scripts/test-fusion-stock.py
python3 scripts/test-fusion-profiles.py
python3 scripts/test-fusion-output.py
python3 scripts/test-feature-fit.py
python3 scripts/test-feature-adapter.py
python3 scripts/test-runner-connection.py
```

Automated fixtures and SDK-shaped tests do not verify live Fusion machining.

## Repository contents

- `app/`: standalone web app, Fusion runner, source fixtures and tests.
- `PROJECT-STATUS.md`: current implementation and test checkpoint.
- `PROJECT-CONTEXT.md`: historical decisions; later checkpoints supersede earlier ones.
- `BEANPARTS-UI-REFERENCE.md`: shared visual design reference.
- `reference-patches/`: local changes to the upstream AutoCAM reference checkouts.

Local databases, uploaded CAD, private configuration and generated outputs are
kept outside version control. Existing source fixture attribution is retained.
Future integration remains Bean Tools → BeanParts → BeanCAM, with Fusion separate.
