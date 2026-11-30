# Working on BeanCAM

Read [PROJECT-CONTEXT.md](PROJECT-CONTEXT.md) before planning or changing anything.
It is the specification: scope, machining decisions and interface rules.
[PROJECT-STATUS.md](PROJECT-STATUS.md) says what has actually been verified; the
specification alone is not proof that something works.

- **Scope:** BeanCAM is a standalone public app: flat STEP plates → nested sheets →
  Fusion add-in → F3D and NC → toolpath viewer. Do not add jobs, bill of materials,
  inventory, ordering, shared login or other BEANParts features, and do not add
  accounts or hosting unless the owner asks.
- **Bundle nothing:** never add a post processor, Fusion template, tool library or
  cutting values to the repository, and never invent cutting values in code.
- **Safety:** any change that affects what the machine does (cutter choice, depths,
  feeds, entry, retracts, pauses, origin, workholding, the posted-NC checks or the
  screw check) needs the owner's approval first. Never weaken or bypass a check to
  make a job pass.
- **Materials and cutters:** do not hard-code a cutter size or a material name.
  Cutters come from the ticks under Material profiles and roles from their size;
  rules come from the material's type. Settings and jobs saved before this
  (no material list, no ticks, the older frozen strings) must keep their meaning.
- **Data:** stored STEP files, outputs, settings and keys are the user's. Do not
  delete, migrate or overwrite them; saved settings win over new defaults.
- **Interface:** follow the beginner-first and no-slogans rules in the specification.
- **Tests:** from `app/`, run `npm run typecheck`, `npm test` and
  `npm run test:runner` before finishing. They do not run Fusion; say so when
  reporting, and do not claim native Fusion or cutting verification that did not
  happen.
- **Docs:** when behaviour changes, update the matching document listed in
  [README.md](README.md) and keep `app/fusion/README.md` accurate for the add-in.
