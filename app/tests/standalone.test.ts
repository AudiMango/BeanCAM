import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'beancam-standalone-'));
process.env.BEANCAM_DATA_DIR = folder;
process.env.BEANCAM_RUNNER_KEY = 'standalone-test';

import { db, insertJob, putSetting, setting } from '../src/lib/store';
import {
  AccessError,
  LOCAL_WORKSPACE,
  requestWorkspace,
  runnerWorkspace,
  workspaceFolder,
} from '../src/lib/workspace';
import {
  DEFAULT_RECIPE_ID,
  ensureDefaultRecipe,
  plateRecipeFor,
  templateRoughingStock,
} from '../src/lib/default-recipe';
import { readProfiles } from '../src/lib/profile-store';
import { approveScrews, jobScrews, storeJobScrews } from '../src/lib/screw-workholding';
import { GET as processing } from '../src/app/api/processing/route';
import { POST as runner } from '../src/app/api/runner/route';

const template = (strategies: string[], roughingStock = '0.02in') =>
  `<template-document>${strategies
    .map(
      (s, i) =>
        `<template description="Operation ${i}" strategy="${s}"><parameter expression="1 mm" name="maximumStepdown"/>${
          s === 'adaptive2d' && roughingStock
            ? `<parameter expression="${roughingStock}" name="stockToLeave"/>`
            : ''
        }</template>`,
    )
    .join('')}</template-document>`;
const full = ['bore', 'adaptive2d', 'contour2d', 'contour2d'];

test('workspace: self-hosted installs use one local workspace in the data folder', () => {
  assert.equal(workspaceFolder(), folder);
  assert.equal(workspaceFolder(LOCAL_WORKSPACE), folder);
  assert.equal(workspaceFolder('team-1833'), path.join(folder, 'workspaces', 'team-1833'));
  for (const bad of ['', '../x', 'A', 'a/b', '-a', 'a'.repeat(64)])
    assert.throws(() => workspaceFolder(bad), AccessError);
  assert.equal(requestWorkspace(new Request('http://localhost/')), LOCAL_WORKSPACE);
  // Each workspace has its own database: nothing stored in one is visible from another.
  const local = db(),
    other = db('team-b');
  try {
    putSetting(local, 'probe', 'local');
    assert.equal(setting(other, 'probe'), undefined);
    assert.equal(setting(local, 'probe'), 'local');
  } finally {
    local.close();
    other.close();
  }
});

test('runner key: missing key is 503, a wrong key is 401, the right key names the workspace', () => {
  const request = (key?: string) =>
    new Request('http://localhost/api/runner', {
      method: 'POST',
      headers: key ? { Authorization: 'Bearer ' + key } : {},
    });
  assert.equal(runnerWorkspace(request('standalone-test')), LOCAL_WORKSPACE);
  for (const key of [undefined, 'wrong', 'standalone-test2'])
    assert.throws(
      () => runnerWorkspace(request(key)),
      (e: AccessError) => e.status === 401,
    );
  const saved = process.env.BEANCAM_RUNNER_KEY;
  delete process.env.BEANCAM_RUNNER_KEY;
  try {
    assert.throws(
      () => runnerWorkspace(request('standalone-test')),
      (e: AccessError) => e.status === 503,
    );
  } finally {
    process.env.BEANCAM_RUNNER_KEY = saved;
  }
});

test('default recipe: a first template gets the plate recipe; existing choices are kept', () => {
  assert.equal(templateRoughingStock(template(full)), 0.508);
  assert.equal(templateRoughingStock(template(full, '0.5 mm')), 0.5);
  assert.equal(templateRoughingStock(template(full, '')), null);
  assert.equal(templateRoughingStock(template(['bore'])), null);
  const source = (strategies: string[]) => ({
    id: 'base',
    name: 'Template',
    operations: strategies.map((strategy, index) => ({
      index,
      name: 'Operation ' + index,
      strategy,
      parameters: ['maximumStepdown'],
    })),
  });
  const recipe = plateRecipeFor(source(full), 0.5)!;
  assert.equal(recipe.pocketFinishing, false);
  assert.deepEqual(
    recipe.operations.map((o) => [o.stage, o.source]),
    [
      ['bores', 0],
      ['pocket-roughing', 1],
      ['pocket-finishing', 2],
      ['outside-contours', 3],
    ],
  );
  // One contour cannot be both wall finishing and the outside profile.
  assert.equal(plateRecipeFor(source(['bore', 'adaptive2d', 'contour2d'])), null);

  const d = db();
  try {
    const asset = (id: string, xml: string) =>
      d
        .prepare('INSERT INTO assets VALUES(?,?,?,?,?)')
        .run(id, id + '.f3dhsm-template', 'template', Buffer.from(xml), id);
    const machine = (templateId: string, profile?: string) =>
      putSetting(
        d,
        'machine',
        JSON.stringify({ machining: { template: templateId, post: 'post', profile } }),
      );
    assert.equal(ensureDefaultRecipe(d), false, 'no saved machine settings');
    asset('bare', template(full, ''));
    machine('bare');
    assert.equal(ensureDefaultRecipe(d), false, 'no allowance in the template to copy');
    asset('good', template(full));
    machine('good');
    assert.equal(ensureDefaultRecipe(d), true);
    const profiles = readProfiles(d);
    assert.equal(profiles.revision, 1);
    assert.equal(profiles.templates[0].id, DEFAULT_RECIPE_ID);
    assert.equal(profiles.templates[0].base, 'good');
    assert.equal(profiles.templates[0].radialStock, 0.508);
    assert.equal(JSON.parse(setting(d, 'machine')!).machining.profile, DEFAULT_RECIPE_ID);
    // A recipe already exists or is chosen: nothing is added or replaced.
    assert.equal(ensureDefaultRecipe(d), false);
    machine('good');
    assert.equal(ensureDefaultRecipe(d), false);
    assert.equal(readProfiles(d).templates.length, 1);
  } finally {
    d.close();
  }
});

test('runner: small-helix jobs wait for a runner that supports them; old jobs stay unchecked', async () => {
  const d = db();
  const older = [
    'cam-profiles-v1',
    'operation-tool-output-v1',
    'feature-fit-v1',
    'plate-recognition-v1',
    'same-tool-pauses-v1',
  ];
  try {
    d.prepare('INSERT INTO parts VALUES(?,?,?,?)').run('part', 'part.step', Buffer.from('x'), '[]');
    d.prepare('INSERT INTO assets VALUES(?,?,?,?,?)').run(
      'post',
      'p.cps',
      'post',
      Buffer.from('x'),
      'h',
    );
    insertJob(
      d,
      'job',
      'Job',
      {
        qty: { part: 1 },
        placed: [],
        parts: [{ id: 'part', name: 'part.step' }],
        machining: { template: 'good', post: 'post' },
        camProfile: { entryFit: 'minimum-helix-v1', entryFallback: '4mm-quarter-helix-v1' },
      },
      new Date().toISOString(),
    );
    assert.equal(jobScrews(d, 'job').status, 'unchecked');
  } finally {
    d.close();
  }
  const claim = async (capabilities: string[]) =>
    (
      await runner(
        new Request('http://localhost/api/runner', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer standalone-test' },
          body: JSON.stringify({ action: 'claim', runner: 'r', capabilities }),
        }),
      )
    ).json();
  assert.equal((await claim(older)).job, null, 'an add-in before 0.8 is not given the job');
  const job = (await claim([...older, '4mm-quarter-helix-v1'])).job;
  assert.equal(job.id, 'job');
  assert.deepEqual(
    job.assets.map((a: { kind: string }) => a.kind),
    ['post', 'template'],
  );
});

test('downloads: NC of a job held for screw review is refused until approved; the viewer still reads it', async () => {
  const d = db();
  try {
    insertJob(d, 'held', 'Held job', { qty: {}, placed: [], parts: [] }, new Date().toISOString());
    d.prepare("UPDATE jobs SET status='complete',stage='Complete' WHERE id='held'").run();
    putSetting(d, 'job-checks:held', '[]');
    d.prepare('INSERT INTO artifacts VALUES(?,?,?,?,?,?)').run(
      'nc',
      'held',
      'sheet-1-01-bores-t1.nc',
      'nc',
      Buffer.from('G0 X0\n'),
      'h',
    );
    storeJobScrews(d, 'held', {
      status: 'checked',
      settings: { headDiameter: 9.398, headHeight: 6.35, clearance: 0 },
      sheets: [],
      parts: [],
      unsafe: ['placement'],
    });
  } finally {
    d.close();
  }
  const get = (query: string) =>
    processing(
      new Request('http://localhost/api/processing?download=nc' + query, {
        headers: { host: 'localhost', origin: 'http://localhost' },
      }),
    );
  const refused = await get('');
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /screws/);
  assert.equal((await get('&view=1')).status, 200);
  const d2 = db();
  try {
    approveScrews(d2, 'held', true);
  } finally {
    d2.close();
  }
  const allowed = await get('');
  assert.equal(allowed.status, 200);
  assert.match(
    allowed.headers.get('content-disposition') || '',
    /filename="Heldjob-sheet1-T1-op1\.nc"/,
  );
});

test('Team 1833 feeds: an optional preset for single-flute 4/5/6 mm tools; nothing else changes', async () => {
  const { withBeanFeeds, beanFeeds } = await import('../src/lib/bean-feeds');
  const { validateProfiles } = await import('../src/lib/cam-profiles');
  const tool = (id: string, diameter: number, flutes = 1) => ({
    id,
    name: id,
    number: Number(id.slice(1)),
    diameter,
    flutes,
    fluteLength: 12,
    overallLength: 50,
    shaftDiameter: diameter,
    bodyLength: 38,
    shoulderLength: 12,
    gaugeLength: 38,
  });
  const finishing = { rpm: 1, feed: 2, plunge: 3, ramp: 4, stepdown: 5, stepover: 6 };
  const profiles = {
    revision: 3,
    tools: [tool('t1', 4), tool('t2', 6), tool('t3', 3.175), tool('t4', 5, 2)],
    materials: [
      {
        id: 'own',
        tool: 't1',
        material: '6061' as const,
        rpm: 10000,
        feed: 100,
        plunge: 50,
        ramp: 50,
        stepdown: 1,
        stepover: 1,
        coolant: 'mist' as const,
        finishing,
      },
      {
        id: 'eighth',
        tool: 't3',
        material: '6061' as const,
        rpm: 9000,
        feed: 90,
        plunge: 40,
        ramp: 40,
        stepdown: 1,
        stepover: 1,
        coolant: 'disabled' as const,
      },
    ],
    templates: [],
  };
  let n = 0;
  const first = withBeanFeeds(profiles, () => 'new' + ++n);
  assert.equal(first.changed, 6, 'three materials for each of the two eligible tools');
  assert.deepEqual(first.skipped, ['t4']);
  const own = first.profiles.materials.find((p) => p.id === 'own')!;
  assert.deepEqual(
    { ...own, id: 0, tool: 0, material: 0, finishing: 0 },
    {
      ...beanFeeds['6061'][4],
      id: 0,
      tool: 0,
      material: 0,
      finishing: 0,
    },
  );
  assert.deepEqual(own.finishing, finishing, 'finishing values are kept');
  assert.deepEqual(
    first.profiles.materials.find((p) => p.id === 'eighth'),
    profiles.materials[1],
    'other diameters are untouched',
  );
  assert.equal(first.profiles.materials.filter((p) => p.tool === 't4').length, 0);
  assert.equal(
    first.profiles.materials.find((p) => p.tool === 't2' && p.material === 'polycarbonate')!.feed,
    2400,
  );
  assert.equal(profiles.materials.length, 2, 'the input is not modified');
  assert.equal(validateProfiles(first.profiles, []).materials.length, 7);
  // Applying it again changes nothing.
  const again = withBeanFeeds(first.profiles, () => 'x');
  assert.equal(again.changed, 0);
  assert.equal(again.profiles, first.profiles);
});

test('jobs without an operation template are refused; an outdated add-in is reported', async () => {
  const { POST: post, GET: get } = await import('../src/app/api/processing/route');
  const send = (body: unknown) =>
    post(
      new Request('http://localhost/api/processing', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          host: 'localhost',
          origin: 'http://localhost',
        },
        body: JSON.stringify(body),
      }),
    );
  const setup = {
    qty: { part: 1 },
    placed: [],
    sheetCount: 1,
    stock: { w: 100, h: 100, t: 3, gap: 6, margin: 5, material: '6061 aluminum' },
    machining: { template: 'good', post: 'post', origin: 'lower-left-top' },
  };
  delete process.env.BEANCAM_ALLOW_UNCHECKED;
  const refused = await send({ action: 'generate', name: 'No recipe', setup });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /cannot be safety-checked/);
  // The small-helix job from the previous test is running; queue state for the notice.
  const d = db();
  try {
    insertJob(
      d,
      'waiting',
      'Waiting',
      {
        qty: {},
        placed: [],
        parts: [],
        machining: { template: 'good', post: 'post' },
        camProfile: { entryFallback: '4mm-quarter-helix-v1' },
      },
      new Date().toISOString(),
    );
  } finally {
    d.close();
  }
  const state = async () =>
    (
      await get(new Request('http://localhost/api/processing', { headers: { host: 'localhost' } }))
    ).json();
  await runner(
    new Request('http://localhost/api/runner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer standalone-test' },
      body: JSON.stringify({
        action: 'claim',
        runner: 'old-addin',
        capabilities: ['cam-profiles-v1'],
      }),
    }),
  );
  const after = await state();
  assert.equal(after.online, true);
  assert.equal(after.runnerOutdated, true);
});
