import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db, insertJob } from '../src/lib/store';
import { parseToolpath } from '../src/lib/nc-toolpath';
import { buildTimeline, screwInstallTime } from '../src/lib/toolpath-timeline';
import { defaultScrewSettings, screwCheck, validScrewSettings } from '../src/lib/screw-check';
import { selectScrews, screwSelected } from '../src/lib/screw-selection';
import { contourSupportRatio, type ContourSupport } from '../src/lib/contour-support';
import { contourColor } from '../src/lib/toolpath-scene';
import {
  approveScrews,
  computeJobScrews,
  cancelScrews,
  readScrewSettings,
  jobScrewsHeld,
  screwSummary,
  storeJobScrews,
  writeScrewSettings,
} from '../src/lib/screw-workholding';

// Synthetic sheet: two copies of one plate, a 6 mm outside-contour cutter (T2) and a 4 mm bore
// cutter (T1). Default screws: 0.370 in head (radius 4.699 mm), 0.25 in (6.35 mm) tall.
const snapshot = {
  parts: [
    {
      id: 'plate',
      name: 'Side plate',
      geometry: {
        w: 250,
        h: 250,
        t: 12.7,
        triangles: [
          [0, 0, 250, 0, 250, 250],
          [0, 0, 250, 250, 0, 250],
        ],
      },
    },
  ],
  stock: { material: '6061 aluminum', t: 12.7 },
  placed: [
    { id: 'a', part: 'plate', sheet: 1, x: 0, y: 0, rot: 0 },
    { id: 'b', part: 'plate', sheet: 1, x: 0, y: 0, rot: 0 },
  ],
  camProfile: {
    operations: [
      { id: 'bore', stage: 'bores', tool: { number: 1, diameter: 4 } },
      { id: 'out', stage: 'outside-contours', tool: { number: 2, diameter: 6 } },
    ],
  },
};
const holes = [
  { placement: 'a', x: 20, y: 20, diameter: 4.2 }, // 6 mm from the contour: no-go
  { placement: 'a', x: 100, y: 100, diameter: 4.2 }, // a rapid at Z5 crosses its head: no-go
  { placement: 'b', x: 200, y: 200, diameter: 5 }, // only a Z10 rapid passes over: safe
  { placement: 'b', x: 20, y: 40, diameter: 5 }, // 14 mm from the contour: safe
];
const runOrder = (screwHoles: unknown = holes) =>
  JSON.stringify({
    schema: 1,
    sheet: 1,
    groups: [
      {
        sequence: 1,
        stage: 'bores',
        tool: 1,
        file: 'sheet-1-01-bores-t1.nc',
        installScrewsAfter: true,
      },
      {
        sequence: 2,
        stage: 'outside-contours',
        tool: 2,
        file: 'sheet-1-02-outside-contours-t2.nc',
      },
    ],
    ...(screwHoles ? { screwHoles } : {}),
  });
// Bore moves run before the screws go in, so cutting inside a screw hole there is fine.
const bores = 'G90 G21\nT1 M6\nG0 X20 Y20 Z5\nG1 Z-6.5 F300\nG0 Z5\nM30\n';
const outside = [
  'G90 G21',
  'T2 M6',
  'G0 X0 Y26 Z10',
  'G1 Z-6.35 F300',
  'G1 X60 F600',
  'G0 Z5',
  'G0 Y100',
  'G0 X150', // retract-height rapid across the (100,100) head
  'G0 Z10',
  'G0 X200 Y200', // clearance-height rapid over the (200,200) head
  'G0 X250 Y250',
  'M30',
  '',
].join('\n');
const files = (order = runOrder(), extra: { name: string; text: string }[] = []) => [
  { name: 'sheet-1-run-order.json', text: order },
  { name: 'sheet-1-01-bores-t1.nc', text: bores },
  { name: 'sheet-1-02-outside-contours-t2.nc', text: outside },
  ...extra,
];

test('counterbored holes are no-go even without a path conflict and never selected as fallback', () => {
  const flagged = holes.map((h) => ({ ...h, counterbored: true }));
  const result = screwCheck(snapshot, files(runOrder(flagged)), defaultScrewSettings);
  assert.equal(result.status, 'checked');
  if (result.status !== 'checked') return;
  assert.ok(result.sheets[0].holes.every((h) => h.counterbored && !h.safe && !h.selected));
  assert.equal(result.sheets[0].holes[2].conflict, undefined);
  assert.ok(result.parts.every((p) => p.plan?.selected === 0 && p.plan.fallback === 0));
  assert.deepEqual(result.unsafe, ['a', 'b']);
  assert.equal(screwSelected({ counterbored: true, safe: true, selected: true }), false);
  const mixed = screwCheck(
    snapshot,
    files(runOrder(holes.map((h, i) => ({ ...h, counterbored: i === 2 })))),
    defaultScrewSettings,
  );
  assert.equal(mixed.status, 'checked');
  if (mixed.status === 'checked') {
    assert.equal(mixed.sheets[0].holes[2].selected, false);
    assert.equal(mixed.sheets[0].holes[3].selected, true);
  }
  assert.equal(
    screwCheck(
      snapshot,
      files(runOrder([{ ...holes[0], counterbored: 'false' }])),
      defaultScrewSettings,
    ).status,
    'unchecked',
  );
});

test('screw check: later cuts and low rapids make holes no-go; clear holes stay safe', () => {
  const result = screwCheck(snapshot, files(), defaultScrewSettings);
  assert.equal(result.status, 'checked');
  if (result.status !== 'checked') return;
  const safe = result.sheets[0].holes.map((h) => h.safe);
  assert.deepEqual(safe, [false, false, true, true]);
  const [cut, rapid] = result.sheets[0].holes;
  assert.deepEqual(cut.conflict, {
    file: 'sheet-1-02-outside-contours-t2.nc',
    line: 5,
    stage: 'outside-contours',
    tool: 2,
    rapid: false,
  });
  assert.equal(rapid.conflict?.rapid, true);
  // Part a has no safe hole; part b keeps two. Collisions never become a failure here.
  assert.deepEqual(result.unsafe, ['a']);
  assert.deepEqual(
    result.parts.map((p) => [p.placement, p.holes, p.safe]),
    [
      ['a', 2, 0],
      ['b', 2, 2],
    ],
  );
});

test('screw check: clearance and head size settings change the result', () => {
  assert.equal(defaultScrewSettings.headDiameter, 0.37 * 25.4);
  const marginal = files().map((f) =>
    f.name.includes('outside-contours')
      ? { ...f, text: 'G90 G21\nT2 M6\nG0 X0 Y27.73 Z10\nG1 Z-1 F300\nG1 X40\nM30\n' }
      : f,
  );
  const smallerHead = screwCheck(snapshot, marginal, defaultScrewSettings);
  const previousHead = screwCheck(snapshot, marginal, {
    ...defaultScrewSettings,
    headDiameter: 0.375 * 25.4,
  });
  assert.equal(smallerHead.status === 'checked' && smallerHead.sheets[0].holes[0].safe, true);
  assert.equal(previousHead.status === 'checked' && previousHead.sheets[0].holes[0].safe, false);
  // 14 mm from the contour centre: 4.699 + 3 = 7.699 clears; with 7 mm clearance it does not.
  const wide = screwCheck(snapshot, files(), { ...defaultScrewSettings, clearance: 7 });
  assert.equal(wide.status === 'checked' && wide.sheets[0].holes[3].safe, false);
  // A 5 mm head taller than nothing: the Z5 rapid now clears it.
  const small = screwCheck(snapshot, files(), {
    headDiameter: 5,
    headHeight: 4,
    clearance: 0,
  });
  assert.equal(small.status === 'checked' && small.sheets[0].holes[1].safe, true);
  assert.throws(() => validScrewSettings({ headDiameter: 0, headHeight: 6, clearance: 0 }));
  assert.throws(() => validScrewSettings({ headDiameter: 9, headHeight: 6, clearance: -1 }));
});

test('screw interference ranks the worst low approach across all moves, not the first hit', () => {
  const path =
    'G90 G21\nT2 M6\nG0 X0 Y26 Z10\nG1 Z-1 F300\nG1 X40\nG0 Z10\nG0 X0 Y22\nG1 Z5\nG1 X40\nG0 Z10\nG0 X20 Y20\nM30\n';
  const result = screwCheck(
    snapshot,
    files().map((f) => (f.name.includes('outside-contours') ? { ...f, text: path } : f)),
    defaultScrewSettings,
  );
  assert.equal(result.status, 'checked');
  if (result.status !== 'checked') return;
  const hole = result.sheets[0].holes[0];
  assert.equal(hole.safe, false);
  assert.ok(Math.abs(hole.interferenceMm! - ((0.37 * 25.4) / 2 + 3 - 2)) < 1e-6);
  assert.equal(
    hole.conflict?.line,
    9,
    'link to the worst interference, not the first smaller overlap',
  );
  assert.equal(result.sheets[0].holes[2].interferenceMm, 0);
});

test('screw check: the one-path file is checked after its bores; unknown tools are no-go', () => {
  const onePath = [
    '(T2 D=6)',
    'G90 G21',
    'T2 M6',
    '(BeanCAM_bores)',
    'G0 X200 Y200 Z5',
    'G1 Z-6 F300',
    'G0 Z10',
    '(BeanCAM_outside-contours)',
    'G0 X0 Y80',
    'G1 Z-6.35 F300',
    'G1 X60 F600',
    'M30',
    '',
  ].join('\n');
  const result = screwCheck(
    snapshot,
    files(runOrder(), [{ name: 'sheet-1-one-path-t2.nc', text: onePath }]),
    defaultScrewSettings,
  );
  assert.equal(result.status === 'checked' && result.sheets[0].holes[2].safe, true);
  // Fusion names sections after the recipe operation id; its bore moves are still skipped.
  const named = onePath
    .replace('(BeanCAM_bores)', '(BeanCAM_bean-plate-recipe-bores)')
    .replace('(BeanCAM_outside-contours)', '(BeanCAM_bean-plate-recipe-outside-contours_f0001)');
  const fusionNamed = screwCheck(
    snapshot,
    files(runOrder(), [{ name: 'sheet-1-one-path-t2.nc', text: named }]),
    defaultScrewSettings,
  );
  assert.equal(fusionNamed.status === 'checked' && fusionNamed.sheets[0].holes[2].safe, true);
  const unknown = screwCheck(
    { ...snapshot, camProfile: { operations: [] } },
    files(),
    defaultScrewSettings,
  );
  assert.equal(unknown.status, 'checked');
  if (unknown.status !== 'checked') return;
  assert.match(unknown.sheets[0].unchecked || '', /T2 has no known diameter/);
  assert.deepEqual(unknown.unsafe, ['a', 'b']);
  // Older runners report no holes: the run is unchecked, not held.
  assert.equal(
    screwCheck(snapshot, files(runOrder(null)), defaultScrewSettings).status,
    'unchecked',
  );
});

test('screw hold: a part without a safe hole holds the job until approved or cancelled', () => {
  process.env.BEANCAM_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'beancam-screws-'));
  const d = db();
  try {
    assert.deepEqual(readScrewSettings(d), { ...defaultScrewSettings, enabled: true });
    writeScrewSettings(d, { headDiameter: 9.525, headHeight: 6.35, clearance: 1 });
    assert.equal(readScrewSettings(d).clearance, 1);
    assert.throws(() => writeScrewSettings(d, { headDiameter: 9, headHeight: 'x', clearance: 0 }));
    const status = (id: string) =>
      d.prepare('SELECT status,error FROM jobs WHERE id=?').get(id) as {
        status: string;
        error: string | null;
      };
    const add = (id: string, created: string) => {
      insertJob(d, id, 'Job', { ...snapshot, qty: { plate: 2 } }, created);
      d.prepare("UPDATE jobs SET status='complete',stage='Complete' WHERE id=?").run(id);
      storeJobScrews(d, id, screwCheck(snapshot, files(), defaultScrewSettings));
    };
    add('job-1', '2026-11-05T10:00:00.000Z');
    assert.equal(jobScrewsHeld(d, 'job-1'), true);
    assert.equal(screwSummary(d, 'job-1').held, true);
    assert.throws(() => approveScrews(d, 'job-1', false), /Acknowledge/);
    approveScrews(d, 'job-1', true);
    assert.equal(jobScrewsHeld(d, 'job-1'), false);
    assert.equal(screwSummary(d, 'job-1').approved, true);
    assert.throws(() => approveScrews(d, 'job-1', true), /not waiting/);
    // A held job can be cancelled instead: its record stays and it is no longer complete.
    add('job-2', '2026-11-05T11:00:00.000Z');
    cancelScrews(d, 'job-2');
    assert.equal(status('job-2').status, 'cancelled');
    assert.match(status('job-2').error || '', /screw workholding risk/);
    assert.equal(screwSummary(d, 'job-2').held, false);
    assert.throws(() => cancelScrews(d, 'job-2'), /Completed job not found/);
    // A shop that holds parts another way turns the check off: nothing is checked or held.
    assert.equal(
      computeJobScrews(
        d,
        snapshot,
        files().map((f) => ({ name: f.name, bytes: Buffer.from(f.text) })),
      ).status,
      'checked',
    );
    writeScrewSettings(d, { ...defaultScrewSettings, enabled: false });
    assert.equal(readScrewSettings(d).enabled, false);
    const off = computeJobScrews(
      d,
      snapshot,
      files().map((f) => ({ name: f.name, bytes: Buffer.from(f.text) })),
    );
    assert.equal(off.status, 'unchecked');
    assert.match((off as { reason: string }).reason, /turned off/);
    assert.throws(() => writeScrewSettings(d, { ...defaultScrewSettings, enabled: 'no' }));
    // Jobs from before Fusion reported bored holes are unchecked and never held.
    assert.equal(screwSummary(d, 'older').status, 'unchecked');
  } finally {
    d.close();
  }
});

test('screw preview: screws appear after the last bore file or the one-path bores', () => {
  const file = (name: string, stage: string | null) => ({
    id: name,
    name,
    stage,
    tool: 1,
    sequence: 1,
    installScrewsAfter: stage === 'bores',
  });
  const individual = buildTimeline([
    { file: file('sheet-1-01-bores-t1.nc', 'bores'), path: parseToolpath(bores) },
    {
      file: file('sheet-1-02-outside-contours-t2.nc', 'outside-contours'),
      path: parseToolpath(outside),
    },
  ]);
  assert.equal(screwInstallTime(individual.programs), individual.programs[1].offset);
  const onePath = parseToolpath(
    '(BeanCAM_bores)\nG90 G21\nG0 X0 Y0 Z5\nG1 Z-1 F100\n(BeanCAM_outside-contours)\nG1 X10 F100\nM30\n',
  );
  const one = buildTimeline([{ file: file('sheet-1-one-path-t1.nc', null), path: onePath }]);
  assert.equal(screwInstallTime(one.programs), onePath.sectionList[1].time);
  const noBores = buildTimeline([
    {
      file: file('sheet-1-01-outside-contours-t2.nc', 'outside-contours'),
      path: parseToolpath(outside),
    },
  ]);
  assert.equal(screwInstallTime(noBores.programs), null);
});

const rectangle = (w: number, h: number, t = 6.35) => ({
  w,
  h,
  t,
  triangles: [
    [0, 0, w, 0, w, h],
    [0, 0, w, h, 0, h],
  ],
});
const candidate = (x: number, y: number, interferenceMm = 0) => ({
  placement: 'a',
  x,
  y,
  diameter: 4,
  safe: interferenceMm === 0,
  interferenceMm,
  selected: false,
});
const choose = (
  holes: ReturnType<typeof candidate>[],
  g = rectangle(80, 40),
  material = '6061 aluminum',
) => selectScrews(holes, { x: 0, y: 0, rot: 0 }, g, material, g.t, defaultScrewSettings);

test('contour severity uses the selected plan material/thickness scale, with fixed mild and extreme colors', () => {
  const g = { w: 508, h: 60, t: 6.35, triangles: [[0, 0, 508, 30, 0, 60]] };
  const support = (material: string, t = g.t) => {
    const holes = [candidate(10, 15), candidate(10, 45)];
    const plan = choose(holes, { ...g, t }, material);
    return {
      placement: 'a',
      triangles: g.triangles,
      radius: plan.supportRadius,
      screws: holes.filter(screwSelected),
    };
  };
  const aluminum = support('6061 aluminum'),
    poly = support('Polycarbonate'),
    thin = support('6061', 3.175);
  const at = (p: ContourSupport, x: number) => contourSupportRatio(p, x, 30);
  assert(at(poly, 100) > at(aluminum, 100), 'the same region needs more support in polycarbonate');
  assert(at(thin, 100) > at(aluminum, 100), 'thinner parts retain the planner scale');
  const sixteenthPoly = support('Polycarbonate', 25.4 / 16);
  assert.equal(
    sixteenthPoly.radius,
    poly.radius! / 2,
    'quarter thickness halves the frozen support radius',
  );
  assert.equal(contourColor(at(sixteenthPoly, 75)).getHexString(), 'f06458');
  assert.notEqual(
    contourColor(at(poly, 75)).getHexString(),
    'f06458',
    'the same region becomes severe at 1/16-inch polycarbonate, without changing its screw positions',
  );
  assert.equal(contourColor(at(aluminum, 10)).getHexString(), '40c878');
  assert.equal(
    contourColor(1.25).getHexString(),
    'f2d34f',
    'a modest deficit is yellow, not scaled to red',
  );
  assert.equal(
    contourColor(at(aluminum, 508)).getHexString(),
    'f06458',
    '20-inch tip with base screws is severe even in aluminum',
  );
  assert.equal(contourColor(at(poly, 508)).getHexString(), 'f06458');
  const supported = { ...aluminum, screws: [...aluminum.screws, { x: 500, y: 30 }] };
  assert.equal(
    contourColor(at(supported, 508)).getHexString(),
    '40c878',
    'a selected tip screw supplies local support',
  );
  const tight = {
      ...aluminum,
      screws: [
        { x: 0, y: -5 },
        { x: 0, y: 5 },
      ],
    },
    spread = {
      ...aluminum,
      screws: [
        { x: 0, y: -40 },
        { x: 0, y: 40 },
      ],
    };
  assert(
    contourSupportRatio(tight, 100, 0) > contourSupportRatio(spread, 100, 0),
    'clustered screws give lateral loads greater leverage even at similar nearest-screw distance',
  );
});

test('screw selection uses a sparse balanced pair, independent of hole order or mesh duplication', () => {
  const holes = [
    candidate(10, 10),
    candidate(10, 30),
    candidate(40, 20),
    candidate(70, 10),
    candidate(70, 30),
  ];
  const plan = choose(holes);
  assert.equal(plan.selected, 2);
  assert.deepEqual(plan.issues, []);
  const selected = holes.filter((h) => h.selected);
  assert.ok(
    Math.abs(selected[0].x - selected[1].x) >= 60,
    'support both ends, not the centre and one end',
  );
  const reversed = holes.toReversed().map((h) => ({ ...h }));
  const g = rectangle(80, 40);
  choose(reversed, { ...g, triangles: [...g.triangles, ...g.triangles] });
  assert.deepEqual(reversed.filter((h) => h.selected).toReversed(), selected);
});

test('long parts use distributed support beyond three screws; flexible and thinner stock get more support', () => {
  const holes = Array.from({ length: 9 }, (_, i) => candidate(10 + i * 47.5, 10));
  const g = rectangle(400, 20);
  const aluminum = choose(holes, g);
  const selected = holes.filter((h) => h.selected);
  assert.ok(aluminum.selected > 3 && aluminum.selected < holes.length);
  assert.ok(selected.some((h) => h.x < 60) && selected.some((h) => h.x > 340));
  assert.ok(selected.some((h) => h.x > 140 && h.x < 260));
  assert.deepEqual(aluminum.issues, []);
  const plastic = choose(holes, g, 'Polycarbonate');
  assert.ok(plastic.selected > aluminum.selected);
  assert.ok(choose(holes, { ...g, t: 3.175 }).selected > aluminum.selected);
  const dense = Array.from({ length: 17 }, (_, i) => candidate(10 + i * 23.75, 10));
  const quarterPoly = choose(dense, g, 'Polycarbonate'),
    sixteenthPoly = choose(dense, { ...g, t: 25.4 / 16 }, 'Polycarbonate');
  assert(
    sixteenthPoly.selected > quarterPoly.selected,
    '1/16-inch polycarbonate selects more distributed support where holes permit',
  );
});

test('small-area extensions influence support even when most material is in the body', () => {
  const body = rectangle(80, 80),
    arm = [
      [80, 35, 300, 35, 300, 45],
      [80, 35, 300, 45, 80, 45],
    ];
  const holes = [
    candidate(15, 15),
    candidate(15, 65),
    candidate(65, 15),
    candidate(65, 65),
    candidate(160, 40),
    candidate(285, 40),
  ];
  choose(holes, { w: 300, h: 80, t: 6.35, triangles: [...body.triangles, ...arm] });
  assert.ok(holes.at(-1)!.selected, 'the remote tip must not be outvoted by body area');
  assert.ok(holes.slice(0, 4).some((h) => h.selected));
  const noTip = holes.slice(0, 4).map((h) => ({ ...h }));
  const unavailable = choose(noTip, {
    w: 300,
    h: 80,
    t: 6.35,
    triangles: [...body.triangles, ...arm],
  });
  assert.ok(
    unavailable.selected < noTip.length,
    'do not fill the body with screws to chase an unreachable extension',
  );
  assert.ok(unavailable.issues.some((x) => /extension/.test(x)));
});

test('one clear hole gets the least-interfering fallback, with its no-go status intact', () => {
  const holes = [candidate(10, 20), candidate(55, 10, 0.8), candidate(60, 30, 0.15)];
  const plan = choose(holes);
  assert.deepEqual(
    holes.map((h) => h.selected),
    [true, false, true],
  );
  assert.equal(plan.selected, 2);
  assert.equal(plan.fallback, 1);
  assert.equal(holes[2].safe, false);
  assert.ok(plan.issues.some((x) => /no-go/.test(x)));
  assert.equal(
    choose([candidate(10, 10), candidate(10, 10)]).selected,
    1,
    'duplicate centres cannot satisfy the minimum',
  );
  assert.equal(
    choose([candidate(10, 10), candidate(15, 10)]).selected,
    1,
    'overlapping heads are not installable as a pair',
  );
  const tight = [candidate(34, 20), candidate(40, 20), candidate(46, 20)];
  assert.equal(choose(tight).selected, 2);
  assert.deepEqual(
    tight.map((h) => h.selected),
    [true, false, true],
  );
});

test('selected positions follow rotated copies and historical runs preserve every-clear-hole semantics', () => {
  assert.equal(screwSelected({ safe: true }), true);
  assert.equal(screwSelected({ safe: false }), false);
  assert.equal(screwSelected({ safe: true, selected: false }), false);
  assert.equal(screwSelected({ safe: false, selected: true }), true);
  const g = rectangle(80, 40);
  const local = [candidate(10, 10), candidate(40, 20), candidate(70, 30)];
  choose(local, g);
  const moved = local.map((h) => ({ ...h, x: 100 + 40 - h.y, y: 200 + h.x, selected: false }));
  selectScrews(moved, { x: 100, y: 200, rot: 90 }, g, '6061 aluminum', 6.35, defaultScrewSettings);
  assert.deepEqual(
    moved.map((h) => h.selected),
    local.map((h) => h.selected),
  );
});
