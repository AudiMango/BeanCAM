# BeanCAM

BeanCAM prepares flat STEP plates for Team 1833's CNC router. A Next.js web app
stores parts, arrangements and CAM jobs; a separate Autodesk Fusion desktop add-in
generates editable F3D archives and posted NC files. Completed jobs open in a 3D
toolpath viewer with playback, read from the posted NC. BeanCAM currently runs
independently of BeanParts.

**Start here if you are the BeanParts integration agent:**

1. [Project decisions](PROJECT-CONTEXT.md) — scope and permissions to preserve.
2. [Current status](PROJECT-STATUS.md) — verified behavior and remaining limits.
3. [Architecture](docs/ARCHITECTURE.md) — code map, dependencies and data flow.
4. [API and data contracts](docs/API-AND-DATA.md) — actual existing interfaces.
5. [Integration handoff](docs/BEANPARTS-INTEGRATION.md) — boundaries, gaps and suggested sequence.
6. [Development history](docs/DEVELOPMENT-HISTORY.md) — why the implementation works this way.
7. [Operations and verification](docs/OPERATIONS.md) — startup, upgrading, desktop maintenance and checks.

The integration is assigned to a different agent. This documentation handoff does
not implement BeanParts integration, shared login, hosting migration or writeback.

## Quick start

Requires Node.js 24+ and pnpm (lockfile v9 compatible); run from `app/`:

```sh
pnpm install --frozen-lockfile
npm run dev
```

Open http://127.0.0.1:3002. This starts the web app, not Fusion. A fresh checkout has
no user CAD, machine assets, saved profiles or credentials. See the
[application guide](app/README.md) and [runner guide](app/fusion/README.md). To update
an existing install, follow [Upgrading an existing install](docs/OPERATIONS.md#upgrading-an-existing-install).

## Repository boundaries

- `app/`: maintained application, Fusion add-in and tests.
- `docs/`: current technical handoff; `docs/archive/` holds superseded notes.
- `BEANPARTS-UI-REFERENCE.md`: dated visual reference, not a current API contract.
- `reference-patches/`: earlier AutoCAM experiments and attribution; not runtime dependencies.
- `Website/`, `Runner/`, `local-services/`, `tools/`: ignored reference/local directories,
  if present. They are not the BeanCAM runtime.

STEP, F3D, NC, SQLite, machine assets (`.cps`, `.f3dhsm-template`, `.tools`),
credentials/config and generated bundles remain local and ignored (synthetic test
fixtures excepted); `.gitattributes` keeps LF line endings on every platform.
No Git checkout alone can restore a running host's saved parts and outputs.
