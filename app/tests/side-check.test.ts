// @ts-nocheck -- shared with the BEANParts CAM module's test of the same name.
import test from 'node:test';

test('CAM: outside contour side check', () => {
  // Outside-contour side check: wrong-side contours (tool centre over the part) are
  // detected in posted NC and rejected at publish time; correct contours pass.
  const fs = require('node:fs'),
    path = require('node:path'),
    assert = require('node:assert/strict');
  const {
      silhouetteIndex,
      outsideContourIssue,
      describeSideIssue,
    } = require('../src/lib/side-check'),
    { toolpathIssues } = require('../src/lib/toolpath-check');
  const { parseToolpath } = require('../src/lib/nc-toolpath'),
    { geometry } = require('../src/lib/domain'),
    { workMatrix } = require('../src/lib/placement');
  const { validateArtifacts } = require('../src/lib/job-artifacts');

  // A 40 × 30 × 6.35 mm plate with a 10 mm square through hole, as a STEP-like mesh.
  const quad = (a, b, c, d) => [a, b, c, a, c, d];
  const pts = [
      [0, 0],
      [40, 0],
      [40, 30],
      [0, 30],
      [15, 10],
      [25, 10],
      [25, 20],
      [15, 20],
    ],
    positions = [],
    indices = [];
  for (const z of [0, 6.35]) for (const [x, y] of pts) positions.push(x, y, z);
  for (const o of [0, 8])
    indices.push(
      ...quad(o + 0, o + 1, o + 5, o + 4),
      ...quad(o + 1, o + 2, o + 6, o + 5),
      ...quad(o + 2, o + 3, o + 7, o + 6),
      ...quad(o + 3, o + 0, o + 4, o + 7),
    );
  const plate = { id: 'p', name: 'plate.step', meshes: [{ positions, indices }] },
    g = geometry(plate);
  const rect = (x0, y0, x1, y1, z = -6.35) =>
    `G0 X${x0} Y${y0} Z5\nG1 Z${z} F300\nX${x1} F540\nY${y1}\nX${x0}\nY${y0}\nG0 Z5\n`;
  const nc = (body) => 'G90 G21 G17\n' + body + 'M30\n';

  // Placed at (20,20), unrotated: outline X20–60, Y20–50; 4 mm cutter (r = 2).
  let index = silhouetteIndex([{ x: 20, y: 20, rot: 0, geometry: g }]);
  assert(
    index.overMaterial(21, 21) && !index.overMaterial(40, 35),
    'material, not the through hole',
  );
  assert(!index.overMaterial(20.05, 30), 'edge tolerance');
  const good = parseToolpath(nc(rect(18, 18, 62, 52))),
    bad = parseToolpath(nc(rect(22, 22, 58, 48)));
  assert.equal(outsideContourIssue(good, index, 'good.nc', true), null);
  const issue = outsideContourIssue(bad, index, 'bad.nc', true);
  assert(issue && issue.count >= 4 && issue.line === 3, JSON.stringify(issue));
  assert(/wrong side/.test(describeSideIssue(issue)));
  // Above the stock top (approach/lead moves) never counts.
  assert.equal(
    outsideContourIssue(parseToolpath(nc(rect(22, 22, 58, 48, 0.5))), index, 'air.nc', true),
    null,
  );
  console.log(
    'PASS: correct outside contour passes; wrong-side contour (tool centre over the part) is found with its line; through holes and air moves ignored.',
  );

  // Rotated and feature-up placements use the same mapping as the runner.
  for (const rot of [0, 90, 180, 270, 45]) {
    const placed = { x: 100, y: 50, rot },
      m = workMatrix(placed, g, 6.35),
      idx = silhouetteIndex([{ ...placed, geometry: g }]);
    const map = (x, y, z) => [
      m[0] * x + m[1] * y + m[2] * z + m[3],
      m[4] * x + m[5] * y + m[6] * z + m[7],
    ];
    for (const [x, y] of [
      [2, 2],
      [38, 28],
      [5, 25],
    ])
      assert(idx.overMaterial(...map(x, y, 3)), `material at rot ${rot}`);
    assert(!idx.overMaterial(...map(20, 15, 3)), `hole at rot ${rot}`);
  }
  console.log(
    'PASS: silhouette placement matches the runner placement for 0/90/180/270/45° copies.',
  );

  // One-path programs: only the outside-contour section is checked.
  const fixture = fs.readFileSync(
    path.join(__dirname, '../scripts/fixtures/synthetic-one-path-t2.nc'),
    'utf8',
  ); // outside path X8–52, Y8–42
  const snap = (x, y) => ({
    placed: [{ id: 'a', part: 'p', x, y, rot: 0, sheet: 1 }],
    parts: [{ id: 'p', geometry: g }],
  });
  // The publish-time check without source meshes: the outline-only outside-contour fallback.
  const outsideContourIssues = (snapshot, files) =>
    toolpathIssues(
      {
        ...snapshot,
        camProfile: { operations: [{ candidates: [{ tool: { number: 2, diameter: 4 } }] }] },
      },
      files,
      {},
    );
  assert.deepEqual(
    outsideContourIssues(snap(10, 10), [{ name: 'sheet-1-one-path-t2.nc', text: fixture }]),
    [],
    'contour 2 mm outside a part at (10,10)',
  );
  let found = outsideContourIssues(snap(6, 6), [{ name: 'sheet-1-one-path-t2.nc', text: fixture }]);
  assert.equal(found.length, 1);
  assert(found[0].line > 50, 'reported inside the outside-contours section, not bores/pockets');
  assert.deepEqual(
    outsideContourIssues(snap(6, 6), [
      { name: 'sheet-1-02-pocket-roughing-t2.nc', text: fixture },
      { name: 'sheet-1.nc', text: fixture },
    ]),
    [],
    'non-outside and legacy files are not checked',
  );
  assert.deepEqual(
    outsideContourIssues({ placed: [{ sheet: 1, part: 'p', x: 6, y: 6, rot: 0 }], parts: [] }, [
      { name: 'sheet-1-one-path-t2.nc', text: fixture },
    ]),
    [],
    'no frozen geometry: nothing to check',
  );
  console.log(
    'PASS: one-path programs check only their outside-contour section; other stages, legacy names and geometry-less snapshots are skipped.',
  );

  // Publish-time rejection inside validateArtifacts.
  const stages = ['bores', 'outside-contours'],
    tool = { number: 2, diameter: 4, fluteLength: 12 };
  const operations = stages.map((stage, i) => ({
    id: 'op' + i,
    stage,
    overrides: {},
    candidates: [{ tool }],
  }));
  const groups = stages.map((stage, i) => ({
    sequence: i + 1,
    stage,
    tool: 2,
    operations: ['op' + i],
    file: `sheet-1-0${i + 1}-${stage}-t2.nc`,
    installScrewsAfter: stage === 'bores',
  }));
  const run = { schema: 1, sheet: 1, groups },
    snapshot = {
      ...snap(20, 20),
      camProfile: { recipe: {}, output: { split: 'operation-and-tool' }, operations },
    };
  const files = (outside) => [
    { name: 'sheet-1.f3d', bytes: 'eA==' },
    { name: groups[0].file, bytes: Buffer.from(nc('')).toString('base64') },
    { name: groups[1].file, bytes: Buffer.from(outside).toString('base64') },
    { name: 'sheet-1-run-order.json', bytes: Buffer.from(JSON.stringify(run)).toString('base64') },
  ];
  validateArtifacts(snapshot, files(nc(rect(18, 18, 62, 52))));
  assert.throws(
    () => validateArtifacts(snapshot, files(nc(rect(22, 22, 58, 48)))),
    /sheet-1-02-outside-contours-t2\.nc line 3: .*wrong side/,
  );
  console.log(
    'PASS: completion is rejected when a posted outside contour cuts into the part; correct output publishes.',
  );
});
