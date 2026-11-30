// @ts-nocheck
import test from 'node:test';

test('CAM: plate recipe resolution and output contracts', () => {
  const fs = require('node:fs'),
    assert = require('node:assert/strict');
  const { validateProfiles, resolveProfile, profileClearance } = require('../src/lib/cam-profiles'),
    {
      plateStages,
      currentPlateStages,
      stageStrategies,
      plateRecipe,
    } = require('../src/lib/plate-recipe'),
    { validateArtifacts } = require('../src/lib/job-artifacts');
  function resolveMaximum(config, id, material, sources) {
    return resolveProfile(config, id, material, sources, 'maximum-diameter');
  }
  const geometry = {
    flutes: 1,
    fluteLength: 12,
    overallLength: 50,
    shaftDiameter: 6,
    bodyLength: 38,
    shoulderLength: 12,
    gaugeLength: 38,
  };
  const cutting = { rpm: 10000, feed: 500, plunge: 100, ramp: 100, stepdown: 1, stepover: 1 };
  const tools = [4, 5, 6].map((diameter, i) => ({
    id: 'tool' + diameter,
    name: diameter + ' mm',
    number: i + 1,
    diameter,
    ...geometry,
    shaftDiameter: diameter,
  }));
  const sources = [
    {
      id: 'base',
      name: 'Synthetic recipe source',
      operations: plateStages.map((stage, index) => ({
        index,
        name: stage,
        strategy: stageStrategies[stage],
        parameters: ['stockToLeave', 'verticalStockToLeave', 'maximumStepdown', 'maximumStepover'],
      })),
    },
  ];
  const template = {
    id: 'recipe',
    name: 'BEAN plates',
    base: 'base',
    usePlateRules: true,
    radialStock: 0.2,
    operations: plateStages
      .map((stage, i) => ({ id: stage, source: i, tool: '', stage, overrides: {} }))
      .reverse(),
  };
  const config = {
    revision: 0,
    tools,
    materials: tools.flatMap((t) =>
      ['6061', '7075', 'polycarbonate'].map((material) => ({
        id: t.id + material,
        tool: t.id,
        material,
        ...cutting,
        coolant: 'disabled',
        finishing: { ...cutting, feed: 300 },
      })),
    ),
    templates: [template],
  };
  const clean = validateProfiles(config, sources);
  const alloy = resolveMaximum(clean, 'recipe', '6061 aluminum', sources),
    pc = resolveMaximum(clean, 'recipe', 'Polycarbonate', sources);
  assert.deepEqual(
    alloy.operations.map((o) => o.stage),
    currentPlateStages,
  );
  assert.deepEqual(
    alloy.operations[0].candidates.map((c) => c.tool.diameter),
    [4],
  );
  assert.deepEqual(
    alloy.operations[1].candidates.map((c) => c.tool.diameter),
    [6, 5, 4],
  );
  assert.equal(alloy.featureFit, 'fusion-planar-offset-v1');
  assert.equal(alloy.entryFit, 'minimum-helix-v1');
  assert.equal(alloy.entryFallback, 'quarter-helix-v1');
  assert.equal(alloy.geometrySelection, 'plate-brep-v1');
  assert.equal(alloy.boreMaxDiameter, 7.5);
  assert.equal(alloy.operations[1].overrides.verticalStockToLeave, 0);
  assert.equal(pc.singleTool, 'single-cutter-v1');
  for (const op of pc.operations)
    assert.deepEqual(
      op.candidates.map((c) => c.tool.diameter),
      [5, 4],
    );
  const withoutFive = structuredClone(clean);
  withoutFive.materials = withoutFive.materials.filter(
    (p) =>
      p.material !== 'polycarbonate' ||
      !withoutFive.tools.some((t) => t.id === p.tool && t.diameter === 5),
  );
  const fourOnly = resolveProfile(withoutFive, 'recipe', 'Polycarbonate', sources);
  assert(fourOnly.operations.every((o) => o.candidates.length === 1 && o.tool.diameter === 4));
  const fourClearance = profileClearance(
    { material: 'Polycarbonate', gap: 15, operations: [] },
    withoutFive,
    'recipe',
    fourOnly,
  );
  assert(fourClearance.operations.every((o) => o.diameter === 4));
  assert.equal(fourClearance.gap, 15, 'larger explicit edge gaps remain authoritative');
  assert.equal(alloy.operations[1].overrides.stockToLeave, 0.2);
  assert.equal(alloy.operations[2].overrides.stockToLeave, 0);
  assert.equal(alloy.operations[0].stage, 'bores');
  assert.equal(alloy.operations[0].overrides.stockToLeave, 0, 'bored holes are cut to size');
  assert.equal(alloy.operations[2].profile.feed, 300);
  assert.equal(alloy.operations[1].profile.feed, 500);
  assert.equal(alloy.recipe.workholding.extraClampClearance, 0);
  assert.equal(alloy.recipe.workholding.tabs, false);
  // New/unset jobs use fitting 6/5 mm cutters; one 4 mm tool remains an explicit choice.
  const defaultTools = resolveProfile(clean, 'recipe', '6061 aluminum', sources);
  assert.deepEqual(defaultTools, alloy);
  const singleTool = resolveProfile(
    clean,
    'recipe',
    '6061 aluminum',
    sources,
    'minimise-tool-changes',
  );
  assert.equal(singleTool.cutterStrategy, 'minimise-tool-changes');
  assert(singleTool.operations.every((o) => o.candidates.length === 1 && o.tool.diameter === 4));
  assert.equal(alloy.cutterStrategy, 'maximum-diameter');
  assert.throws(
    () => resolveProfile(clean, 'recipe', '6061', sources, 'unknown'),
    /cutter strategy/,
  );
  const defaultClearance = profileClearance({ material: '6061', operations: [] }, clean, 'recipe');
  assert(defaultClearance.operations.some((o) => o.diameter === 6));
  const minClearance = profileClearance(
    { material: '6061', cutterStrategy: 'minimise-tool-changes', operations: [] },
    clean,
    'recipe',
  );
  assert(minClearance.operations.every((o) => o.diameter === 4));
  const maxClearance = profileClearance(
    { material: '6061', cutterStrategy: 'maximum-diameter', operations: [] },
    clean,
    'recipe',
  );
  assert(maxClearance.operations.some((o) => o.diameter === 6));
  assert(
    singleTool.operations.every((o) => o.tool.diameter === 4),
    'Changing strategy does not mutate prior resolved jobs',
  );
  const onlyFour = structuredClone(clean);
  onlyFour.tools = onlyFour.tools.filter((t) => t.diameter === 4);
  onlyFour.materials = onlyFour.materials.filter((p) => p.tool === 'tool4');
  assert(
    resolveProfile(onlyFour, 'recipe', '6061', sources, 'minimise-tool-changes').operations.every(
      (o) => o.tool.diameter === 4,
    ),
  );
  // One enabled cutter is a complete set: it bores and cuts everything.
  assert(
    resolveMaximum(onlyFour, 'recipe', '6061', sources).operations.every(
      (o) => o.candidates.length === 1 && o.tool.diameter === 4,
    ),
  );
  const draft = structuredClone(config);
  draft.templates[0].base = '';
  draft.templates[0].radialStock = null;
  draft.templates[0].operations.forEach((o) => (o.source = -1));
  assert.equal(validateProfiles(draft, []).templates[0].radialStock, null);
  assert.throws(() => resolveMaximum(draft, 'recipe', '6061', []), /base Fusion template/);
  const unfinished = structuredClone(config);
  delete unfinished.materials.find((p) => p.tool === 'tool6' && p.material === '6061').finishing;
  assert.throws(() => resolveMaximum(unfinished, 'recipe', '6061', sources), /finishing/);
  const unset = structuredClone(config);
  unset.templates[0].radialStock = null;
  assert.throws(() => resolveMaximum(unset, 'recipe', '6061', sources), /radial stock/);
  // Finishing is enabled for older templates; disabling it preserves mappings but
  // removes pocket/cutout finishing from frozen jobs and leaves no radial stock.
  assert.equal(clean.templates[0].pocketFinishing, true);
  assert.equal(alloy.pocketFinishing, true);
  const noFinish = structuredClone(config);
  noFinish.templates[0].pocketFinishing = false;
  noFinish.templates[0].radialStock = null;
  noFinish.templates[0].operations.find((o) => o.stage === 'pocket-finishing').source = -1;
  noFinish.materials.forEach((p) => delete p.finishing);
  const noFinishClean = validateProfiles(noFinish, sources);
  assert.equal(noFinishClean.templates[0].pocketFinishing, false);
  assert.equal(noFinishClean.templates[0].operations.length, 5, 'Preserve disabled stage mappings');
  const roughOnly = resolveMaximum(noFinishClean, 'recipe', '6061', sources);
  assert.equal(roughOnly.pocketFinishing, false);
  assert.deepEqual(
    roughOnly.operations.map((o) => o.stage),
    ['bores', 'pocket-roughing', 'outside-contours'],
  );
  assert.equal(
    roughOnly.operations.find((o) => o.stage === 'pocket-roughing').overrides.stockToLeave,
    0,
  );
  assert.equal(roughOnly.operations.at(-1).stage, 'outside-contours');
  const noFinishClearance = profileClearance(
    {
      material: '6061',
      operations: [{ name: 'App operation: pocket-roughing', radialAllowance: 2, leadReach: 1 }],
    },
    noFinishClean,
    'recipe',
  );
  assert(!noFinishClearance.operations.some((o) => /finishing|internal-contours/.test(o.name)));
  assert.equal(
    noFinishClearance.operations.find((o) => o.name === 'App operation: pocket-roughing')
      .radialAllowance,
    0,
  );
  assert.equal(
    noFinishClearance.operations.find((o) => o.name === 'App operation: pocket-roughing').leadReach,
    1,
  );
  const badToggle = structuredClone(config);
  badToggle.templates[0].pocketFinishing = 'false';
  assert.throws(() => validateProfiles(badToggle, sources), /finishing must/);
  noFinishClean.templates[0].pocketFinishing = true;
  assert.equal(roughOnly.operations.length, 3, 'Queued profile stays frozen after a toggle edit');
  assert.throws(
    () => resolveMaximum(noFinishClean, 'recipe', '6061', sources),
    /radial stock|matching base|finishing/,
  );
  const duplicateStage = structuredClone(config);
  duplicateStage.templates[0].operations.push({
    ...duplicateStage.templates[0].operations.find((o) => o.stage === 'pocket-roughing'),
    id: 'duplicate-stage',
  });
  assert.throws(
    () => resolveMaximum(duplicateStage, 'recipe', '6061', sources),
    /one source operation/,
  );
  const missingStage = structuredClone(config);
  missingStage.templates[0].operations = missingStage.templates[0].operations.filter(
    (o) => o.stage !== 'pocket-finishing',
  );
  assert.throws(
    () => resolveMaximum(missingStage, 'recipe', '6061', sources),
    /Add a pocket finishing stage/,
  );
  const optionalStock = structuredClone(config);
  optionalStock.templates[0].pocketFinishing = false;
  optionalStock.templates[0].radialStock = 2;
  optionalStock.templates[0].operations.find(
    (o) => o.stage === 'pocket-roughing',
  ).overrides.stockToLeave = 3;
  assert.equal(
    resolveMaximum(optionalStock, 'recipe', 'Polycarbonate', sources).operations.find(
      (o) => o.stage === 'pocket-roughing',
    ).overrides.stockToLeave,
    0,
  );
  assert.equal(
    optionalStock.templates[0].radialStock,
    2,
    'Retain saved allowance for re-enabling finishing',
  );
  const wrong = structuredClone(sources);
  wrong[0].operations[1].strategy = 'pocket_new';
  assert.throws(() => validateProfiles(config, wrong), /strategy/);
  const clearance = profileClearance(
    { material: 'Polycarbonate', operations: [] },
    config,
    'recipe',
  );
  assert(
    clearance.operations.every((o) => o.diameter === 5),
    'Reserve clearance for the largest offered single cutter',
  );
  function filesFor(snapshot) {
    const groups = snapshot.camProfile.operations.map((o, i) => ({
      sequence: i + 1,
      stage: o.stage,
      tool: o.tool.number,
      operations: [o.id],
      file: `sheet-1-${String(i + 1).padStart(2, '0')}-${o.stage}-t${o.tool.number}.nc`,
      installScrewsAfter: i === 0,
    }));
    const run = { schema: 1, sheet: 1, groups };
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
  const optionalSnapshot = { placed: [{ sheet: 1 }], camProfile: { ...roughOnly } };
  delete optionalSnapshot.camProfile.featureFit;
  validateArtifacts(optionalSnapshot, filesFor(optionalSnapshot).files);
  const legacyProfile = { ...alloy };
  delete legacyProfile.featureFit;
  const snapshot = { placed: [{ sheet: 1 }], camProfile: legacyProfile };
  let { run, files } = filesFor(snapshot);
  validateArtifacts(snapshot, files);
  assert.throws(() => validateArtifacts(snapshot, files.slice(0, -1)), /instructions/);
  for (const alter of [
    (r) => (r.groups[0].installScrewsAfter = false),
    (r) => (r.groups[1].operations = ['not-in-job']),
    (r) => (r.groups[1].tool = 1),
    (r) => r.groups.reverse(),
  ]) {
    const copy = structuredClone(run);
    alter(copy);
    const tampered = files.map((f) =>
      f.name.endsWith('.json')
        ? { ...f, bytes: Buffer.from(JSON.stringify(copy)).toString('base64') }
        : f,
    );
    assert.throws(() => validateArtifacts(snapshot, tampered));
  }
  assert.throws(
    () => validateArtifacts(snapshot, [{ name: 'sheet-1.f3d' }, { name: 'sheet-1.nc' }]),
    /instructions/,
  );
  console.log(
    'PASS: BEAN material/tool rules, stage order, Bore/Adaptive/Contour mapping, optional finishing on/off, zero-stock roughing without finishing, saved mappings, separate finishing, radial allowance, unset draft persistence, no 2D Pocket, clamp settings, split output completeness/order/tool coverage and screw stop.',
  );
  const pocketDepth = structuredClone(noFinishClean);
  pocketDepth.templates[0].pocketFinishing = false;
  pocketDepth.templates[0].operations.find(
    (o) => o.stage === 'pocket-roughing',
  ).overrides.maximumStepdown = 2.032;
  const depthJob = resolveProfile(
    validateProfiles(pocketDepth, sources),
    'recipe',
    '6061',
    sources,
  );
  assert.equal(
    depthJob.operations.find((o) => o.stage === 'pocket-roughing').overrides.maximumStepdown,
    2.032,
  );
  assert.equal(
    depthJob.operations.find((o) => o.stage === 'pocket-roughing').strategy,
    'adaptive2d',
  );
  assert.equal(
    depthJob.operations.find((o) => o.stage === 'pocket-roughing').overrides.stockToLeave,
    0,
  );
  assert.equal(
    depthJob.operations.find((o) => o.stage === 'pocket-roughing').overrides.verticalStockToLeave,
    0,
  );
  assert.equal(
    depthJob.operations.find((o) => o.stage === 'bores').overrides.maximumStepdown,
    undefined,
  );
  assert.equal(
    depthJob.operations.find((o) => o.stage === 'outside-contours').overrides.maximumStepdown,
    undefined,
  );
  assert.equal(
    roughOnly.operations.find((o) => o.stage === 'pocket-roughing').overrides.maximumStepdown,
    undefined,
    'Existing resolved jobs remain unchanged',
  );
  console.log(
    'PASS: 0.08 inch pocket-only maximum stepdown, Adaptive strategy, zero stock and immutable older resolution.',
  );
  const perMaterial = structuredClone(pocketDepth);
  const pocketOp = perMaterial.templates[0].operations.find((o) => o.stage === 'pocket-roughing');
  pocketOp.materialStepdowns = { polycarbonate: 7.62 };
  const perMaterialClean = validateProfiles(perMaterial, sources);
  assert.equal(
    perMaterialClean.templates[0].operations.find((o) => o.stage === 'pocket-roughing')
      .materialStepdowns.polycarbonate,
    7.62,
  );
  for (const [material, expected] of [
    ['Polycarbonate', 7.62],
    ['6061', 2.032],
    ['7075', 2.032],
  ]) {
    const r = resolveProfile(perMaterialClean, 'recipe', material, sources);
    assert.equal(
      r.operations.find((o) => o.stage === 'pocket-roughing').overrides.maximumStepdown,
      expected,
    );
    assert.equal(
      r.operations.find((o) => o.stage === 'bores').overrides.maximumStepdown,
      undefined,
    );
    assert.equal(
      r.operations.find((o) => o.stage === 'outside-contours').overrides.maximumStepdown,
      undefined,
    );
    assert.equal(r.operations.find((o) => o.stage === 'pocket-roughing').overrides.stockToLeave, 0);
  }
  assert.equal(
    depthJob.operations.find((o) => o.stage === 'pocket-roughing').overrides.maximumStepdown,
    2.032,
  );
  for (const bad of [
    { polycarbonate: 0 },
    { polycarbonate: -1 },
    { polycarbonate: null },
    { wood: 7.62 },
  ]) {
    const c = structuredClone(perMaterial);
    c.templates[0].operations.find((o) => o.stage === 'pocket-roughing').materialStepdowns = bad;
    assert.throws(() => validateProfiles(c, sources));
  }
  console.log(
    'PASS: polycarbonate-only 0.30 inch pocket depth, aluminum fallback, retained overrides, validation and immutable jobs.',
  );
  const onePath = resolveProfile(
    perMaterialClean,
    'recipe',
    '6061',
    sources,
    'minimise-tool-changes',
    true,
  );
  assert.equal(onePath.output.combined, 'same-tool-pauses-v1');
  assert.equal(
    resolveProfile(perMaterialClean, 'recipe', 'Polycarbonate', sources, 'maximum-diameter', true)
      .output.combined,
    'same-tool-pauses-v1',
  );
  assert.throws(
    () => resolveProfile(perMaterialClean, 'recipe', '6061', sources, 'maximum-diameter', true),
    /one cutter/,
  );
  assert.equal(depthJob.output.combined, undefined);
  console.log(
    'PASS: optional one-path default off, single-tool eligibility and mixed-tool rejection.',
  );
});
