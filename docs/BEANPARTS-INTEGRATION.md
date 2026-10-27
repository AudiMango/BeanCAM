# BeanParts integration handoff

For the separate AI agent implementing integration. Documentation prepared
October 25, 2026, updated October 27; **no integration code was added by this handoff**.

## Read and inspect first

Read [decisions](../PROJECT-CONTEXT.md), [status](../PROJECT-STATUS.md),
[architecture](ARCHITECTURE.md), [current API/data](API-AND-DATA.md), then
[development history](DEVELOPMENT-HISTORY.md). Verify the actual source before
changing a contract. Do not use archived pending/failed checkpoints as today's status.

The known BeanParts development checkout is
`/Users/adityameduri/Downloads/BEANParts-main`. It was previously inspected as a
Next.js/React/TypeScript, local SQLite app with Onshape/Drive integration and port
3001. **Its current branch, schema, auth and endpoints were not revalidated for
this handoff.** Inspect its own AGENTS.md and current code. Do not infer API shapes
from UI labels or filenames, and do not copy/alter its live database to discover them.

The future Tools/shared-login/Azure arrangement in prior notes is an architectural
target based on an earlier repository inspection, not a production integration
contract. No credentials, shared storage or production deployment are supplied here.

## Intended ownership

| Owner | Responsibilities |
|---|---|
| BeanParts | User identity/roles, project/BOM parts, part revisions, stock/inventory, manufacturing tracking and host navigation/history |
| BeanCAM service | CAM validation, arrangements, frozen machining jobs, queue, Fusion runner protocol, output validation/storage and technical progress |
| Fusion desktop | Actual CAD import, placement, recognition, cutter fit, toolpaths, postprocessing and editable F3D export |
| Host CAM UI | Select BeanParts parts/quantities, stock, create/review, display status, 3D toolpath viewer and downloads |

Avoid rebuilding a second part/manufacturing tracker inside BeanCAM. CAM completion
means files generated; it does not mean parts physically manufactured or inventory
consumed. Do not silently mark manufacturing complete on a successful CAM job.

## Decisions still requiring agreement

These are unresolved, not instructions to invent a final product contract:

- Entry point: BOM selection, dedicated CAM page or both. Both opening one screen
  was suggested; the user did not choose before assigning the handoff task.
- How host identity/project scope reaches the CAM service and how shared admin
  roles authorize deletion. Preserve open editing for authorized users.
- Stable part/revision identity, STEP retrieval and access, deduplication and
  handling updated/deleted/revoked host source records.
- Stock/inventory ID, material normalization and dimensions. Stock chosen for CAM
  must not automatically consume inventory without an agreed BeanParts workflow.
- Submission idempotency, retry behavior, result/history writeback and who owns
  the mapping if one part appears in many jobs or one job contains many parts.
- Permanent storage/database hosting and data migration. Preserve existing local
  sources, archives, NC, recipes and job history; no automatic retention expiry.

## Important current implementation gaps

1. `BeanCAM.tsx` fetches `/api/...` directly (through `lib/api-client.ts`, which only
   turns failures into plain messages), includes standalone header/navigation
   and owns its own initial state. No host adapter, external part picker, public
   component props or service-base configuration exists.
2. Root layout/global CSS initializes theme and styles document elements. The
   existing `ThemeToggle` accepts controlled theme props, but the full BeanCAM
   component does not expose host-theme injection yet. Namespace/scoped styles,
   asset URLs and worker bundling need an explicit embedding plan.
3. `Part.id` and all `qty`/placement references are local UUIDs. Names are filenames;
   there is no BeanParts `partId`, BOM line ID, revision, project or CAD content hash
   attached to source records. Do not use a filename as the external primary key.
4. Jobs freeze geometry/names/machining, but claim still reads original STEP and
   base template/post BLOBs by ID. Do not remove or replace those records while
   jobs need them. Snapshot JSON is not a complete source-file backup.
5. There is no auth/session adapter, tenant isolation, external API versioning,
   CORS gateway or callback/webhook system. The origin guard and Host allow-list
   are not authentication.
6. The local deletion exception must not be copied into shared production. Current
   UI sends no admin key and hides Remove unless `BEANCAM_LOCAL_DELETE=true`.
   Replace permission resolution with host roles while retaining confirmation and
   server enforcement.
7. Persistence is directly queried by route handlers using Node SQLite. There is
   no repository interface or migration tool. BLOBs/metadata publish together
   today; a separate file store must preserve equivalent visibility guarantees.
8. Submission is not idempotent. Repeated generate requests create distinct jobs.
   Cancellation prevents later publication, but does not instantly kill a running
   native Fusion computation. Runner disconnects and temporary failures restart a
   job from the beginning (3 attempts); Retry creates a new linked job.
9. `app/next.config.ts` sends `Content-Security-Policy: frame-ancestors 'self'` and
   `X-Frame-Options: SAMEORIGIN`, so a BEANParts page on another origin cannot
   iframe BeanCAM unless that file changes. Every API route refuses Host names other
   than this computer's own names/addresses and `BEANCAM_ALLOWED_HOSTS` (403); a host
   that embeds, proxies or forwards to BeanCAM must be listed there. Browser writes
   need an Origin matching Host.

## Suggested implementation sequence (proposal)

1. **Agree the host contract.** Inspect current BeanParts structures and choose
   identity/project authorization, part/revision and stock references, launch
   points, status ownership and result links. Record this before migration.
2. **Extract replaceable boundaries in BeanCAM.** Add a typed browser service client
   and host UI inputs/theme/navigation integration. Add server persistence and
   identity interfaces without changing the proven Fusion numerical/geometry code.
   Keep standalone defaults available for regression testing.
3. **Implement explicit CAD handoff.** Host/server sends authorized STEP bytes plus
   stable external provenance; parse using the existing worker. Persist the exact
   source revision or immutable bytes/hash used. Avoid unrestricted client-provided
   download URLs; prefer trusted server-to-server retrieval or byte upload.
4. **Freeze provenance per generation.** Link all external parts/revisions and
   quantities to the local generation and output set. A new CAD revision must not
   silently change old layouts, queued jobs, previews or archived results.
5. **Connect the UI and history.** Reuse selection → stock → layout → generation →
   status/toolpath viewer/downloads. Add authorized status retrieval and stable output
   references. Any writeback needs idempotency and retry/reconciliation behavior.
6. **Migrate storage/auth behind adapters.** Back up first, validate record/file
   counts and hashes, run isolated rehearsals and retain a rollback plan. Keep
   runner authentication separate from browser/host permissions.
7. **Run the acceptance checks below.** Only then consider shared-host deployment
   with the team's explicit approval. Do not point a live processing runner at an
   unreviewed queue during deployment testing.

Potential provenance fields to discuss (not current schema): external project ID,
part ID, revision/CAD export ID or hash, stock ID, submitting identity, host request
ID, and links from one local job to multiple part revisions/quantities. Model the
many-to-many relationship explicitly; do not assume one NC file belongs to one part.

## Acceptance checklist for the integration agent

- Standalone source upload, queue, previews and downloads still work independently.
- Existing local source/output bytes and snapshot identities survive migration.
- Two BOM parts with the same filename remain distinguishable by stable identity.
- Repeated submissions have defined behavior; network retries do not accidentally
  multiply jobs if an idempotent host request is promised.
- A queued job survives subsequent host CAD/profile edits with its original inputs.
- Multiple parts/copies/sheets link correctly to each job and its complete output set.
- BeanParts user/project access is enforced on every read/write/download. Runner
  key never reaches the browser. Editing is available to authorized users;
  deletion requires host admin role plus unchecked checkbox confirmation.
- Source revocation/removal does not silently break active jobs or historical files;
  deletion dependency rules are defined and tested server-side.
- Offline/stale/connection-only runner, capability mismatch, cancellation,
  unstarted dispatch, lease loss, duplicate completion and failed output upload work.
- Partial output sets are never published as complete; obsolete claims cannot publish.
- 4 mm defaults, optional finishing, explicit pocket-inside side, origin/units,
  workholding sequence and frozen post/tool settings remain unchanged.
- Embedded routing, asset/worker URLs, CSS, dialogs and host light/dark mode work,
  with the framing headers and Host allow-list set deliberately.
- The 3D toolpath viewer (posted NC, no simulation) is the accepted preview scope; no router control is added.

See [operations](OPERATIONS.md) for regression commands and live-test limits.

### Additional output option to preserve

One path manufacturing is now opt-in for single-cutter jobs. The flag belongs to
machining settings; the frozen profile and runner capability are versioned as
`same-tool-pauses-v1`. Preserve individual artifacts plus the optional combined
alternative and its run-order metadata. Do not merge across cutters or drop the
server validation/native post pause hooks when moving this workflow into BeanParts.
Machine home is G53 zero for the confirmed AltMill; do not replace it with work zero.
