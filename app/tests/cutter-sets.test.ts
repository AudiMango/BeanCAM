import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cutterEnabled,
  defaultMaterials,
  enabledCutters,
  materialOf,
  profileClearance,
  resolveProfile,
  validateProfiles,
  type CamProfiles,
} from '../src/lib/cam-profiles';
import { plateStages, stageCutters, stageStrategies } from '../src/lib/plate-recipe';
import { withBeanFeeds } from '../src/lib/bean-feeds';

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
  name: 'Plates',
  base: 'base',
  usePlateRules: true,
  pocketFinishing: false,
  radialStock: 0.2,
  operations: plateStages.map((stage, i) => ({
    id: stage,
    source: i,
    tool: '',
    stage,
    overrides: {},
  })),
};
const tool = (id: string, diameter: number, number: number) => ({
  id,
  name: id,
  number,
  diameter,
  flutes: 1,
  fluteLength: 12,
  overallLength: 50,
  shaftDiameter: diameter,
  bodyLength: 38,
  shoulderLength: 12,
  gaugeLength: 38,
});
const cutting = {
  rpm: 10000,
  feed: 500,
  plunge: 100,
  ramp: 100,
  stepdown: 1,
  stepover: 1,
  coolant: 'disabled' as const,
};
const profile = (toolId: string, material: string, enabled?: boolean) => ({
  id: toolId + ':' + material,
  tool: toolId,
  material,
  ...cutting,
  ...(enabled === undefined ? {} : { enabled }),
});
const diameters = (p: ReturnType<typeof resolveProfile>) =>
  Object.fromEntries(
    p.operations.map((o) => [o.stage, (o.candidates || [o]).map((c) => c.tool.diameter)]),
  );
const resolve = (config: CamProfiles, material: string, ...rest: any[]) =>
  resolveProfile(config, 'recipe', material, sources, ...rest);

test('cutter roles follow size: the smallest bores, the largest that fits does the rest', () => {
  const all = ['a', 'b', 'c'];
  assert.deepEqual(stageCutters('metal', 'bores', 'maximum-diameter', all), ['c']);
  assert.deepEqual(stageCutters('metal', 'pocket-roughing', 'maximum-diameter', all), all);
  assert.deepEqual(stageCutters('metal', 'outside-contours', 'maximum-diameter', all), ['a', 'b']);
  assert.deepEqual(stageCutters('metal', 'outside-contours', 'maximum-diameter', ['a']), ['a']);
  for (const kind of ['plastic', 'wood'] as const)
    for (const stage of plateStages)
      assert.deepEqual(stageCutters(kind, stage, 'maximum-diameter', all), all);
  for (const kind of ['metal', 'plastic', 'wood'] as const)
    assert.deepEqual(stageCutters(kind, 'pocket-roughing', 'minimise-tool-changes', all), ['c']);
  assert.deepEqual(stageCutters('metal', 'bores', 'maximum-diameter', []), []);
});

test('inch cutters and custom materials resolve without any fixed size or name', () => {
  const config = validateProfiles(
    {
      revision: 0,
      tools: [tool('quarter', 6.35, 1), tool('eighth', 3.175, 2), tool('spare', 9.525, 3)],
      materialList: [
        { id: '5052', name: '5052 aluminum', kind: 'metal' },
        { id: 'ply', name: 'Birch plywood', kind: 'wood' },
        { id: 'hdpe', name: 'HDPE', kind: 'plastic' },
      ],
      materials: [
        profile('quarter', '5052', true),
        profile('eighth', '5052', true),
        profile('spare', '5052', false),
        profile('quarter', 'ply', true),
        profile('eighth', 'ply', true),
        profile('quarter', 'hdpe', true),
      ],
      templates: [template],
    },
    sources,
  );
  assert.equal(materialOf('  birch   PLYWOOD ', config)?.id, 'ply');
  assert.equal(materialOf('6061 aluminum', config), null, 'a removed default is not found');
  const metal = resolve(config, '5052 aluminum');
  assert.deepEqual(diameters(metal), {
    bores: [3.175],
    'pocket-roughing': [6.35, 3.175],
    'outside-contours': [6.35],
  });
  assert.equal(metal.boreMaxDiameter, 5.9531, 'bores run to 1.875 x the bore cutter');
  assert.equal(metal.singleTool, undefined);
  assert.equal(metal.entryFallback, 'quarter-helix-v1');
  assert.deepEqual(
    [metal.material, metal.materialName, metal.materialKind],
    ['5052', '5052 aluminum', 'metal'],
  );
  assert.equal(metal.recipe!.cutters, 'by-size-v1');
  // Wood and plastics: one cutter for the whole job, each ticked cutter offered largest first.
  const wood = resolve(config, 'Birch plywood');
  assert.equal(wood.singleTool, 'single-cutter-v1');
  assert.equal(wood.materialKind, 'wood');
  for (const list of Object.values(diameters(wood))) assert.deepEqual(list, [6.35, 3.175]);
  assert.equal(wood.boreMaxDiameter, 5.9531);
  // ...and each attempt bores up to its own cutter's range, not the smallest cutter's.
  assert.equal(wood.boreRange, 1.875);
  assert.equal(metal.boreRange, undefined);
  const plastic = resolve(config, 'HDPE');
  for (const list of Object.values(diameters(plastic))) assert.deepEqual(list, [6.35]);
  assert.equal(plastic.boreMaxDiameter, 11.9063);
  // "Smallest cutter only" is never a single-cutter retry job.
  const smallest = resolve(config, 'Birch plywood', 'minimise-tool-changes');
  assert.equal(smallest.singleTool, undefined);
  for (const list of Object.values(diameters(smallest))) assert.deepEqual(list, [3.175]);
  // The nesting envelope allows for the largest cutter that may cut the outside.
  const stock = profileClearance(
    { material: '5052 aluminum', gap: 6, operations: [] } as any,
    config,
    'recipe',
  );
  assert.equal(stock.operations!.find((o) => o.name.endsWith('outside-contours'))!.diameter, 6.35);
  assert.throws(() => resolve(config, 'Titanium'), /material list/);
  const none = structuredClone(config);
  none.materials.forEach((p) => (p.enabled = false));
  assert.throws(() => resolve(none, 'HDPE'), /Turn on at least one cutter for HDPE/);
});

test('a larger single cutter is offered only when its values are complete', () => {
  const config = validateProfiles(
    {
      revision: 0,
      tools: [tool('big', 6, 1), tool('small', 3, 2)],
      materialList: [{ id: 'acrylic', name: 'Acrylic', kind: 'plastic' }],
      materials: [
        { ...profile('big', 'acrylic', true), feed: null },
        profile('small', 'acrylic', true),
      ],
      templates: [template],
    },
    sources,
  );
  for (const list of Object.values(diameters(resolve(config, 'Acrylic'))))
    assert.deepEqual(list, [3]);
  config.materials.find((p) => p.tool === 'small')!.feed = null;
  assert.throws(() => resolve(config, 'Acrylic'), /Complete cutting values/);
});

test('settings saved before cutters were chosen per material keep their fixed sizes', () => {
  const legacy: CamProfiles = {
    revision: 4,
    tools: [tool('t4', 4, 1), tool('t5', 5, 2), tool('t6', 6, 3), tool('t3', 3.175, 4)],
    materials: ['t4', 't5', 't6', 't3'].flatMap((t) =>
      ['6061', '7075', 'polycarbonate'].map((m) => profile(t, m)),
    ),
    templates: [template],
  };
  // No material list and no ticks were ever saved: the three original materials, 4/5/6 mm for
  // metals and 4/5 mm for polycarbonate; any other size was never chosen automatically.
  assert.deepEqual(diameters(resolve(legacy, '6061 aluminum')), {
    bores: [4],
    'pocket-roughing': [6, 5, 4],
    'outside-contours': [6, 5],
  });
  assert.equal(resolve(legacy, '7075 aluminum').boreMaxDiameter, 7.5);
  for (const list of Object.values(diameters(resolve(legacy, 'Polycarbonate'))))
    assert.deepEqual(list, [5, 4]);
  assert.deepEqual(
    enabledCutters(legacy, 'polycarbonate').map((t) => t.diameter),
    [5, 4],
  );
  // Saving makes the same choice explicit and adds the material list.
  const saved = validateProfiles(legacy, sources);
  assert.deepEqual(saved.materialList, defaultMaterials);
  const ticked = (m: string) =>
    saved.materials.filter((p) => p.material === m && p.enabled).map((p) => p.tool);
  assert.deepEqual(ticked('6061'), ['t4', 't5', 't6']);
  assert.deepEqual(ticked('polycarbonate'), ['t4', 't5']);
  assert.equal(cutterEnabled({ ...profile('t3', '6061'), enabled: true }, legacy.tools[3]), true);
  assert.deepEqual(
    diameters(resolve(saved, '6061 aluminum')),
    diameters(resolve(legacy, '6061 aluminum')),
  );
});

test('older settings: two tools of one size use the first; a renamed default is a new material', () => {
  const legacy: CamProfiles = {
    revision: 1,
    tools: [tool('first4', 4, 1), tool('second4', 4, 2), tool('t6', 6, 3), tool('t5', 5, 4)],
    materials: ['first4', 'second4', 't6', 't5'].map((t) => profile(t, '6061')),
    templates: [template],
  };
  const resolved = resolve(legacy, '6061 aluminum');
  assert.equal(resolved.operations[0].tool.id, 'first4', 'the first 4 mm tool, as before');
  assert.deepEqual(diameters(resolved)['pocket-roughing'], [6, 5, 4]);
  const saved = validateProfiles(legacy, sources);
  assert.deepEqual(
    saved.materials.map((p) => [p.tool, p.enabled]),
    [
      ['first4', true],
      ['second4', false],
      ['t6', true],
      ['t5', true],
    ],
  );
  // Ticking both by hand is still refused: only an unsaved choice falls back to the first.
  saved.materials[1].enabled = true;
  assert.throws(() => validateProfiles(saved, sources), /one cutter of each diameter/);
  // A setup that says "6061 aluminum" must not become plywood because the entry was renamed.
  const renamed = {
    ...validateProfiles(legacy, sources),
    materialList: [{ id: '6061', name: 'Birch plywood', kind: 'wood' as const }],
  };
  assert.equal(materialOf('6061 aluminum', renamed), null);
  assert.throws(() => resolve(renamed, '6061 aluminum'), /material list/);
  assert.equal(materialOf('Birch plywood', renamed)?.kind, 'wood');
  const retyped = {
    ...renamed,
    materialList: [{ id: '6061', name: '6061 aluminum', kind: 'plastic' as const }],
  };
  assert.equal(
    materialOf('6061 Aluminum', retyped)?.kind,
    'plastic',
    'an exact name still matches',
  );
  assert.equal(materialOf('6061-T6 sheet', retyped), null);
  assert.equal(
    materialOf('6061-T6 sheet', legacy)?.id,
    '6061',
    'unchanged defaults keep the old matching',
  );
});

test('profile checks: materials, cutter limits and removed materials', () => {
  const base: CamProfiles = {
    revision: 0,
    tools: Array.from({ length: 8 }, (_, i) => tool('t' + i, 2 + i, i + 1)),
    materialList: [{ id: 'm', name: 'Brass', kind: 'metal' }],
    materials: [],
    templates: [],
  };
  const withTicks = (n: number) => ({
    ...base,
    materials: base.tools.slice(0, n).map((t) => profile(t.id, 'm', true)),
  });
  assert.equal(validateProfiles(withTicks(6), sources).materials.length, 6);
  assert.throws(() => validateProfiles(withTicks(7), sources), /at most 6 cutters for Brass/);
  const twin = withTicks(2);
  twin.tools = [tool('t0', 6, 1), tool('t1', 6, 2), ...base.tools.slice(2)];
  assert.throws(() => validateProfiles(twin, sources), /one cutter of each diameter for Brass/);
  twin.materials[1].enabled = false;
  validateProfiles(twin, sources);
  for (const list of [
    [],
    [{ id: 'm', name: 'Brass', kind: 'stone' }],
    [
      { id: 'm', name: 'Brass', kind: 'metal' },
      { id: 'n', name: ' brass ', kind: 'metal' },
    ],
    [
      { id: 'm', name: 'Brass', kind: 'metal' },
      { id: 'm', name: 'Bronze', kind: 'metal' },
    ],
  ])
    assert.throws(() => validateProfiles({ ...base, materialList: list as any }, sources));
  // Cutting values of a material that no longer exists are refused, not silently kept.
  assert.throws(
    () =>
      validateProfiles(
        { ...withTicks(1), materialList: [{ id: 'x', name: 'Other', kind: 'wood' }] },
        sources,
      ),
    /Select a tool and material/,
  );
});

test('holding parts without screws is frozen into the job; one-path needs screws', () => {
  const config = validateProfiles(
    {
      revision: 0,
      tools: [tool('t4', 4, 1)],
      materials: [profile('t4', '6061', true)],
      templates: [template],
    },
    sources,
  );
  const screws = resolve(config, '6061 aluminum');
  assert.equal(screws.workholding, 'screws');
  assert.equal(screws.recipe!.workholding.parts, 'screws-through-part-holes');
  const none = resolve(config, '6061 aluminum', 'maximum-diameter', false, 'none');
  assert.equal(none.workholding, 'none');
  assert.equal(none.recipe!.workholding.parts, 'none');
  resolve(config, '6061 aluminum', 'maximum-diameter', true, 'screws');
  assert.throws(
    () => resolve(config, '6061 aluminum', 'maximum-diameter', true, 'none'),
    /One path/,
  );
  assert.throws(() => resolve(config, '6061 aluminum', 'maximum-diameter', false, 'tabs'), /held/);
});

test('Team 1833 values keep polycarbonate off the 6 mm cutter, as before', () => {
  const config: CamProfiles = {
    revision: 0,
    tools: [tool('t4', 4, 1), tool('t5', 5, 2), tool('t6', 6, 3)],
    materials: [],
    templates: [template],
  };
  let n = 0;
  const preset = validateProfiles(withBeanFeeds(config, () => 'p' + ++n).profiles, sources);
  for (const list of Object.values(diameters(resolve(preset, 'Polycarbonate'))))
    assert.deepEqual(list, [5, 4]);
  assert.deepEqual(diameters(resolve(preset, '6061 aluminum'))['pocket-roughing'], [6, 5, 4]);
  // A shop that removed polycarbonate from its materials gets no polycarbonate values.
  const metalsOnly = {
    ...config,
    materialList: defaultMaterials.filter((m) => m.kind === 'metal'),
  };
  assert.equal(withBeanFeeds(metalsOnly, () => 'q' + ++n).changed, 6);
});
