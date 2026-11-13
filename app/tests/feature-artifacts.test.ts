// @ts-nocheck
import test from 'node:test';

test('CAM: feature-fit run-order evidence', () => {
  const fs = require('node:fs'),
    assert = require('node:assert/strict');
  const { validateArtifacts } = require('../src/lib/job-artifacts');
  const stages = [
    'bores',
    'pocket-roughing',
    'pocket-finishing',
    'internal-contours',
    'outside-contours',
  ];
  const candidates = [
    { tool: { number: 3, diameter: 6, fluteLength: 12 } },
    { tool: { number: 2, diameter: 5, fluteLength: 12 } },
  ];
  const operations = stages.map((stage, index) => ({
    id: 'parent' + index,
    stage,
    overrides: { stockToLeave: index === 1 ? 0.2 : 0 },
    candidates: index === 0 ? [{ tool: { number: 1, diameter: 4, fluteLength: 12 } }] : candidates,
  }));
  const profile = {
    featureFit: 'fusion-planar-offset-v1',
    recipe: {},
    output: { split: 'operation-and-tool' },
    operations,
  };
  const snapshot = { placed: [{ sheet: 1 }], camProfile: profile };
  const records = operations.flatMap((op, index) => {
    if (index === 0)
      return [
        { id: op.id, parent: op.id, tool: 1, fit: { method: 'fixed-bore-tool-v1', depth: 3 } },
      ];
    return (index === 1 ? [3, 2] : [3]).map((tool, n) => ({
      id: op.id + '~f' + String(n + 1).padStart(4, '0'),
      parent: op.id,
      tool,
      geometryDigest: 'a'.repeat(64),
      fit: {
        method: 'fusion-planar-offset-v1',
        depth: 3,
        area: 100,
        outside: index === 4,
        allowance: op.overrides.stockToLeave,
        tests: candidates.slice(0, tool === 3 ? 1 : 2).map((c) => ({
          tool: c.tool.number,
          diameter: c.tool.diameter,
          fits: c.tool.number === tool,
          residualArea: c.tool.number === tool ? 0 : 1,
          tolerance: 0.00001,
        })),
      },
    }));
  });
  function artifactSet(features, skipped = []) {
    const groups = [];
    for (const stage of stages) {
      for (const tool of [1, 2, 3]) {
        const included = features.filter(
          (f) => operations.find((o) => o.id === f.parent).stage === stage && f.tool === tool,
        );
        if (included.length) {
          const i = groups.length + 1;
          groups.push({
            sequence: i,
            stage,
            tool,
            operations: included.map((f) => f.id),
            file: `sheet-1-${String(i).padStart(2, '0')}-${stage}-t${tool}.nc`,
            installScrewsAfter: stage === 'bores',
          });
        }
      }
    }
    const run = { schema: 2, sheet: 1, features, skipped, groups };
    return {
      run,
      files: [
        { name: 'sheet-1.f3d', bytes: 'eA==' },
        ...groups.map((g) => ({ name: g.file, bytes: 'eA==' })),
        {
          name: 'sheet-1-run-order.json',
          bytes: Buffer.from(JSON.stringify(run)).toString('base64'),
        },
      ],
    };
  }
  let { run, files } = artifactSet(records);
  validateArtifacts(snapshot, files);
  const edit = (alter) => {
    const next = structuredClone(run);
    alter(next);
    return files.map((f) =>
      f.name.endsWith('.json')
        ? { ...f, bytes: Buffer.from(JSON.stringify(next)).toString('base64') }
        : f,
    );
  };
  for (const alter of [
    (r) => (r.features[1].parent = 'unknown'),
    (r) => (r.features[1].id = 'unrelated'),
    (r) => (r.features[2].fit.tests[0].fits = true),
    (r) => (r.features[2].fit.tests[0].residualArea = 0),
    (r) => (r.features[1].fit.depth = 99),
    (r) => (r.features[1].fit.allowance = 0),
    (r) => (r.features[1].fit.tests = []),
    (r) => (r.features[1].geometryDigest = 'bad'),
    (r) => (r.schema = 1),
    (r) => r.features.pop(),
  ])
    assert.throws(() => validateArtifacts(snapshot, edit(alter)));
  const missing = records.filter((f) => f.parent !== 'parent3');
  // New preparations require entry evidence. A geometrically fitting preferred
  // cutter may be rejected only with consistent minimum-helix evidence.
  const entrySnapshot = { ...snapshot, camProfile: { ...profile, entryFit: 'minimum-helix-v1' } };
  assert.throws(() => validateArtifacts(entrySnapshot, files), /Missing helical-entry evidence/);
  const entryRecords = structuredClone(records);
  for (const feature of entryRecords.filter((f) => f.parent === 'parent1')) {
    for (const t of feature.fit.tests) {
      t.residualArea = 0;
      t.entry = {
        minimumDiameter: t.diameter / 2,
        taper: 0,
        sweptDiameter: t.diameter * 1.5,
        centerArea: t.fits ? 10 : 0,
      };
      if (!t.fits) t.reason = 'helical-entry-clearance';
    }
  }
  validateArtifacts(entrySnapshot, artifactSet(entryRecords).files);
  const nativeRecords = structuredClone(entryRecords);
  const nativeFit = nativeRecords[2].fit;
  nativeFit.nativeToolpath = 'counterbore-v1';
  nativeFit.tests[0].entry.centerArea = 10;
  nativeFit.tests[0].reason = 'native-toolpath-empty';
  nativeFit.tests[0].nativeToolpath = 'empty';
  nativeFit.tests[1].nativeToolpath = 'valid';
  validateArtifacts(entrySnapshot, artifactSet(nativeRecords).files);
  for (const change of [
    (f) => delete f.nativeToolpath,
    (f) => (f.nativeToolpath = 'unknown'),
    (f) => delete f.tests[0].nativeToolpath,
    (f) => (f.tests[0].nativeToolpath = 'valid'),
    (f) => (f.tests[0].reason = 'unknown'),
    (f) => (f.tests[0].fits = true),
    (f) => (f.tests[0].residualArea = 1),
    (f) => (f.tests[0].entry.centerArea = 0),
    (f) => delete f.tests[1].nativeToolpath,
    (f) => (f.tests[1].nativeToolpath = 'empty'),
    (f) => (f.tests[1].nativeToolpath = 'unknown'),
    (f) => (f.tests[1].reason = 'native-toolpath-empty'),
  ]) {
    const corrupt = structuredClone(nativeRecords);
    change(corrupt[2].fit);
    assert.throws(() => validateArtifacts(entrySnapshot, artifactSet(corrupt).files));
  }
  const unresolved = structuredClone(entryRecords);
  const rejected = unresolved[2].fit.tests[0];
  rejected.reason = 'helical-entry-unresolved';
  rejected.entry.result = 'offset-failed';
  delete rejected.entry.centerArea;
  validateArtifacts(entrySnapshot, artifactSet(unresolved).files);
  for (const change of [
    (t) => (t.fits = true),
    (t) => (t.entry.centerArea = 0),
    (t) => (t.entry.result = 'unknown'),
    (t) => (t.reason = 'helical-entry-clearance'),
    (t) => delete t.entry,
  ]) {
    const corrupt = structuredClone(unresolved);
    change(corrupt[2].fit.tests[0]);
    assert.throws(() => validateArtifacts(entrySnapshot, artifactSet(corrupt).files));
  }
  const unverifiedChoice = structuredClone(entryRecords);
  Object.assign(unverifiedChoice[1].fit.tests[0], structuredClone(rejected));
  assert.throws(() => validateArtifacts(entrySnapshot, artifactSet(unverifiedChoice).files));
  // Native clearing offsets can fail before (or during) restoration. No area
  // was measured for that candidate; only an independently verified one wins.
  for (const phase of ['tool-center', 'restoration']) {
    const clearing = structuredClone(entryRecords);
    clearing[2].fit.tests[0] = {
      tool: 3,
      diameter: 6,
      fits: false,
      reason: 'clearing-offset-unresolved',
      offset: { result: 'offset-failed', phase },
    };
    validateArtifacts(entrySnapshot, artifactSet(clearing).files);
    for (const change of [
      (t) => (t.fits = true),
      (t) => (t.residualArea = 0),
      (t) => (t.tolerance = 0.00001),
      (t) => (t.entry = {}),
      (t) => delete t.offset,
      (t) => (t.offset.result = 'empty'),
      (t) => (t.offset.phase = 'allowance'),
      (t) => (t.reason = 'flute-length'),
      (t) => delete t.reason,
    ]) {
      const corrupt = structuredClone(clearing);
      change(corrupt[2].fit.tests[0]);
      assert.throws(() => validateArtifacts(entrySnapshot, artifactSet(corrupt).files));
    }
    const unverified = structuredClone(clearing);
    unverified[1].fit.tests[0] = structuredClone(clearing[2].fit.tests[0]);
    assert.throws(() => validateArtifacts(entrySnapshot, artifactSet(unverified).files));
    const noEntry = structuredClone(clearing);
    delete noEntry[2].fit.tests[1].entry;
    assert.throws(() => validateArtifacts(entrySnapshot, artifactSet(noEntry).files));
  }
  const retrySnapshot = structuredClone(entrySnapshot);
  retrySnapshot.camProfile.entryFallback = '4mm-quarter-helix-v1';
  retrySnapshot.camProfile.operations[1].candidates.push({
    tool: { number: 1, diameter: 4, fluteLength: 12 },
  });
  const retryRecords = structuredClone(entryRecords);
  const retryFeature = retryRecords[2];
  retryFeature.tool = 1;
  const normalFour = {
    tool: 1,
    diameter: 4,
    fits: false,
    residualArea: 0,
    tolerance: 0.00001,
    reason: 'helical-entry-clearance',
    entry: { minimumDiameter: 2, taper: 0, sweptDiameter: 6, centerArea: 0 },
  };
  retryFeature.fit.tests[1].fits = false;
  retryFeature.fit.tests[1].reason = 'helical-entry-clearance';
  retryFeature.fit.tests[1].entry.centerArea = 0;
  retryFeature.fit.tests.push(normalFour, {
    tool: 1,
    diameter: 4,
    fits: true,
    residualArea: 0,
    tolerance: 0.00001,
    entry: {
      minimumDiameter: 1,
      taper: 0,
      sweptDiameter: 5,
      centerArea: 3,
      fallback: '4mm-quarter-helix-v1',
    },
  });
  validateArtifacts(retrySnapshot, artifactSet(retryRecords).files);
  const oldSnapshot = structuredClone(retrySnapshot);
  delete oldSnapshot.camProfile.entryFallback;
  assert.throws(() => validateArtifacts(oldSnapshot, artifactSet(retryRecords).files));
  for (const change of [
    (ts) => (ts[3].entry.minimumDiameter = 0.5),
    (ts) => (ts[3].entry.taper = 0.1),
    (ts) => (ts[3].entry.centerArea = 0),
    (ts) => (ts[3].entry.fallback = 'unknown'),
    (ts) => delete ts[3].entry.fallback,
    (ts) => (ts[3].tool = 2),
    (ts) => (ts[2].reason = 'clearing-offset-unresolved'),
    (ts) => (ts[2].entry.minimumDiameter = 1),
    (ts) => (ts[1].fits = true),
    (ts) => ts.splice(2, 1),
  ]) {
    const corrupt = structuredClone(retryRecords);
    change(corrupt[2].fit.tests);
    assert.throws(() => validateArtifacts(retrySnapshot, artifactSet(corrupt).files));
  }
  // Jobs made with cutter sets: the operation's smallest cutter retries with a helix a quarter
  // of its diameter (1 mm for 4 mm, as before).
  const bySize = structuredClone(retrySnapshot);
  bySize.camProfile.entryFallback = 'quarter-helix-v1';
  const bySizeRecords = structuredClone(retryRecords);
  bySizeRecords[2].fit.tests[3].entry.fallback = 'quarter-helix-v1';
  validateArtifacts(bySize, artifactSet(bySizeRecords).files);
  assert.throws(() => validateArtifacts(bySize, artifactSet(retryRecords).files));
  assert.throws(() => validateArtifacts(retrySnapshot, artifactSet(bySizeRecords).files));
  const unknownMode = structuredClone(bySize);
  unknownMode.camProfile.entryFallback = 'half-helix-v9';
  assert.throws(() => validateArtifacts(unknownMode, artifactSet(bySizeRecords).files));
  // Without the 4 mm cutter the smallest is 5 mm: its retry helix is 1.25 mm, never 1 mm.
  const fiveSmallest = structuredClone(bySize);
  fiveSmallest.camProfile.operations[1].candidates.pop();
  const fiveRecords = structuredClone(bySizeRecords);
  fiveRecords[2].tool = 2;
  fiveRecords[2].fit.tests.splice(2, 2, {
    tool: 2,
    diameter: 5,
    fits: true,
    residualArea: 0,
    tolerance: 0.00001,
    entry: {
      minimumDiameter: 1.25,
      taper: 0,
      sweptDiameter: 6.25,
      centerArea: 3,
      fallback: 'quarter-helix-v1',
    },
  });
  validateArtifacts(fiveSmallest, artifactSet(fiveRecords).files);
  for (const change of [
    (ts) => ((ts[2].entry.minimumDiameter = 1), (ts[2].entry.sweptDiameter = 6)),
    (ts) => ((ts[2].tool = 3), (ts[2].diameter = 6)),
    (ts) => (ts[2].entry.fallback = '4mm-quarter-helix-v1'),
  ]) {
    const corrupt = structuredClone(fiveRecords);
    change(corrupt[2].fit.tests);
    assert.throws(() => validateArtifacts(fiveSmallest, artifactSet(corrupt).files));
  }
  // Parts held without screws: no screw stop, no screw holes, and the older rules still apply
  // to jobs that never named a workholding.
  const selfHeld = structuredClone(entrySnapshot);
  selfHeld.camProfile.recipe = { version: 2 };
  selfHeld.camProfile.workholding = 'none';
  const screwHeld = structuredClone(selfHeld);
  screwHeld.camProfile.workholding = 'screws';
  const stopped = artifactSet(entryRecords).files;
  const manifestOf = (files) => files.find((f) => f.name.endsWith('-run-order.json'));
  const editRun = (files, change) => {
    const copy = structuredClone(files),
      m = manifestOf(copy),
      run = JSON.parse(Buffer.from(m.bytes, 'base64').toString());
    change(run);
    m.bytes = Buffer.from(JSON.stringify(run)).toString('base64');
    return copy;
  };
  const withStop = editRun(stopped, (run) => {
      const bores = run.groups.filter((g) => g.stage === 'bores');
      bores[bores.length - 1].installScrewsAfter = true;
    }),
    withoutStop = editRun(stopped, (run) => run.groups.forEach((g) => delete g.installScrewsAfter));
  validateArtifacts(screwHeld, withStop);
  assert.throws(() => validateArtifacts(screwHeld, withoutStop), /Screw-installation stop/);
  validateArtifacts(selfHeld, withoutStop);
  assert.throws(() => validateArtifacts(selfHeld, withStop), /Screw-installation stop/);
  assert.throws(
    () =>
      validateArtifacts(
        selfHeld,
        editRun(withoutStop, (run) => (run.screwHoles = [])),
      ),
    /held without screws/,
  );
  // A self-held sheet with no bored holes: the bore stage is reported as empty and its
  // program is absent. The same sheet is refused when parts are held by screws.
  const noBores = (() => {
    const copy = structuredClone(withoutStop),
      m = manifestOf(copy),
      run = JSON.parse(Buffer.from(m.bytes, 'base64').toString());
    const bore = run.groups.find((g) => g.stage === 'bores');
    run.features = run.features.filter((f) => f.parent !== 'parent0');
    run.skipped.push({ parent: 'parent0', reason: 'no-selected-features' });
    run.groups = run.groups.filter((g) => g !== bore);
    const renamed = new Map([[bore.file, null]]);
    run.groups.forEach((g, i) => {
      const file = `sheet-1-${String(i + 1).padStart(2, '0')}-${g.stage}-t${g.tool}.nc`;
      renamed.set(g.file, file);
      g.sequence = i + 1;
      g.file = file;
    });
    m.bytes = Buffer.from(JSON.stringify(run)).toString('base64');
    return copy
      .filter((f) => renamed.get(f.name) !== null)
      .map((f) => (renamed.has(f.name) ? { ...f, name: renamed.get(f.name) } : f));
  })();
  validateArtifacts(selfHeld, noBores);
  assert.throws(() => validateArtifacts(screwHeld, noBores), /Bore stage required/);
  // A custom (non-recipe) template with a bore operation has always reported its holes.
  const custom = structuredClone(entrySnapshot);
  delete custom.camProfile.recipe;
  validateArtifacts(
    custom,
    editRun(withoutStop, (run) => (run.screwHoles = [])),
  );
  const odd = structuredClone(selfHeld);
  odd.camProfile.workholding = 'tabs';
  assert.throws(() => validateArtifacts(odd, withoutStop), /Unknown workholding/);
  const singleSnapshot = {
    ...entrySnapshot,
    camProfile: {
      ...entrySnapshot.camProfile,
      material: 'polycarbonate',
      geometrySelection: 'plate-brep-v1',
      singleTool: 'polycarbonate-5-or-4-v1',
      operations: operations.map((op) => ({
        ...op,
        candidates: [5, 4].map((diameter) => ({
          tool: { number: diameter - 3, diameter, fluteLength: 12 },
        })),
      })),
    },
  };
  function singleFiles(tool, sheet = 1) {
    const features = operations.map((op) => {
      const f = structuredClone(entryRecords.find((r) => r.parent === op.id));
      f.tool = tool;
      if (op.stage === 'bores') f.fit.smallestDiameter = 6;
      else {
        f.fit.tests = [
          { tool, diameter: tool + 3, fits: true, residualArea: 0, tolerance: 0.00001 },
        ];
        if (op.stage === 'pocket-roughing')
          f.fit.tests[0].entry = {
            minimumDiameter: 2,
            taper: 0,
            sweptDiameter: tool + 5,
            centerArea: 10,
          };
      }
      return f;
    });
    const set = artifactSet(features);
    set.run.singleTool = tool;
    set.run.sheet = sheet;
    for (const g of set.run.groups) g.file = g.file.replace('sheet-1-', `sheet-${sheet}-`);
    return set.files.map((f) => ({
      ...f,
      name: f.name.replace('sheet-1', `sheet-${sheet}`),
      ...(f.name.endsWith('.json')
        ? { bytes: Buffer.from(JSON.stringify(set.run)).toString('base64') }
        : {}),
    }));
  }
  validateArtifacts(singleSnapshot, singleFiles(2));
  validateArtifacts(singleSnapshot, singleFiles(1));
  const twoSheets = { ...singleSnapshot, placed: [{ sheet: 1 }, { sheet: 2 }] };
  validateArtifacts(twoSheets, [...singleFiles(1), ...singleFiles(1, 2)]);
  assert.throws(
    () => validateArtifacts(twoSheets, [...singleFiles(2), ...singleFiles(1, 2)]),
    /every sheet/,
  );
  for (const mutate of [
    (r) => delete r.singleTool,
    (r) => (r.singleTool = 3),
    (r) => (r.features[0].fit.smallestDiameter = 5),
    (r) => delete r.features[0].fit.smallestDiameter,
    (r) => (r.features[1].tool = 1),
  ]) {
    const corrupt = singleFiles(2).map((f) => {
      if (!f.name.endsWith('.json')) return f;
      const r = JSON.parse(Buffer.from(f.bytes, 'base64').toString());
      mutate(r);
      return { ...f, bytes: Buffer.from(JSON.stringify(r)).toString('base64') };
    });
    assert.throws(() => validateArtifacts(singleSnapshot, corrupt));
  }
  for (const change of [
    (t) => (t.entry.sweptDiameter = 1),
    (t) => (t.entry.minimumDiameter = -1),
    (t) => (t.entry.centerArea = 1000),
    (t) => (t.entry.centerArea = 0),
  ]) {
    const corrupt = structuredClone(entryRecords);
    change(corrupt[1].fit.tests[0]);
    assert.throws(() => validateArtifacts(entrySnapshot, artifactSet(corrupt).files));
  }
  assert.throws(() => validateArtifacts(snapshot, artifactSet(missing).files), /coverage/);
  validateArtifacts(
    snapshot,
    artifactSet(missing, [{ parent: 'parent3', reason: 'no-selected-features' }]).files,
  );
  // Older recipe snapshots (no split output) still get the posted-NC gouge check; template-only jobs are not checked.
  {
    const { geometry } = require('../src/lib/domain'),
      plate = {
        id: 'plate',
        name: 'plate.step',
        meshes: [
          {
            positions: [
              0, 0, 0, 60, 0, 0, 60, 40, 0, 0, 40, 0, 0, 0, 6.35, 60, 0, 6.35, 60, 40, 6.35, 0, 40,
              6.35,
            ],
            indices: [
              0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7,
              6, 3, 0, 4, 3, 4, 7,
            ],
          },
        ],
      };
    const old = {
      stock: { w: 200, h: 150, t: 6.35 },
      placed: [{ id: 'a', part: 'plate', x: 20, y: 20, rot: 0, sheet: 1 }],
      parts: [{ id: 'plate', name: plate.name, geometry: geometry(plate) }],
      camProfile: {
        operations: [
          { stage: 'outside-contours', candidates: [{ tool: { number: 2, diameter: 4 } }] },
        ],
      },
    };
    const outputs = (y) => [
      { name: 'sheet-1.f3d', bytes: 'eA==' },
      {
        name: 'sheet-1.nc',
        bytes: Buffer.from(
          `(T2 D=4)\nG90 G21 G17\nT2 M6\nG0 X30 Y${y} Z5\nG1 Z-6.35 F300\nX60 F540\nG0 Z5\nM30\n`,
        ).toString('base64'),
      },
    ];
    let meshesRead = 0;
    const meshes = () => (meshesRead++, { plate: plate.meshes });
    assert.throws(() => validateArtifacts(old, outputs(30), meshes), /cuts into the part/);
    validateArtifacts(old, outputs(10), meshes);
    validateArtifacts({ ...old, camProfile: null }, outputs(30), meshes);
    assert.throws(() => validateArtifacts(old, outputs(30).slice(1), meshes), /Invalid artifacts/);
    assert.equal(meshesRead, 3, 'part meshes are read only after the cheap checks pass');
  }
  console.log(
    'PASS: mixed 6/5 mm features in one stage, parent coverage, fit evidence, preferred-tool enforcement, depth/allowance checks, skipped empty stages, old/malformed manifest rejection, gouge check for older recipe snapshots.',
  );
});
