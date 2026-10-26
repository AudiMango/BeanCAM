# VERIFIED FUSION CHECKPOINT — 2026-10-26 19:35 EDT

Checkpoint ID: `beancam-2026-10-26-1935-edt-fusion-verified`

This source checkpoint includes feature-up plate orientation, one STEP import per
unique part ID per sheet, preserved native transforms, and the native Fusion fix
that creates all occurrences before moving any. It includes the regression that
fails with the old placement ordering and the recorded single-part, two-sheet and
mixed-part native generation/F3D/posted-depth checks in PROJECT-STATUS.md.

After fetching this commit from AudiMango/BeanCAM main, run from the repository root:

```sh
git log -1 --format='%H %s'
python3 app/scripts/verify-source-checkpoint.py
```

The checker must print this checkpoint title and zero mismatches. The JSON manifest
checks the listed source, tests and documentation by SHA-256, including the runner.
It does not hash itself or this explanatory file. It detects missing or modified
listed files; it does not reject extra files or prove a server/add-in loaded them.
For a strict Git checkout also inspect `git status --short` and compare HEAD with
the published commit SHA. Preserve intentional local/private files and do not
reset another workspace merely to make it match.

The runner SHA-256 is:
`253ff0bf9f275b138e5fd811b9dba0632daf6126add5b85673c1d26b3642d064`.
Verify the actual directory loaded by Fusion separately and reload an idle add-in
if needed. Native Fusion may retain old Python code despite source-file changes.
Never force-close unsaved documents. Preserve installed config and startup choices.

This is a source checkpoint, not a database/configuration backup or deployment to
another host. Local CAD, F3D/NC outputs, profiles, templates, posts, saved jobs,
credentials and private config are excluded from Git. See PROJECT-STATUS.md for
tested job IDs and limits. No physical CNC operation or comparable speed baseline.
