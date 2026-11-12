// @ts-nocheck -- shared with the BEANParts CAM module's test of the same name.
import test from 'node:test';

test('CAM: posted-NC gouge check against placed part meshes', () => {
  // Posted-NC gouge check against placed 3D part meshes, for every machining stage.
  const fs = require('node:fs'),
    assert = require('node:assert/strict');
  const { heightmap, findGouge } = require('../src/lib/gouge-check'),
    { toolpathIssues } = require('../src/lib/toolpath-check');
  const { parseToolpath } = require('../src/lib/nc-toolpath'),
    { geometry } = require('../src/lib/domain'),
    { workMatrix } = require('../src/lib/placement');
  const { validateArtifacts } = require('../src/lib/job-artifacts');

  // 60 × 40 × 6.35 mm plate: blind pocket X10–30 Y10–20 (3 mm deep), through cutout X40–50 Y10–30.
  const positions = [],
    indices = [];
  const rect = (x0, y0, x1, y1, z) => {
    const i = positions.length / 3;
    positions.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z);
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  };
  for (const r of [
    [0, 0, 60, 10],
    [0, 30, 60, 40],
    [0, 10, 10, 20],
    [30, 10, 40, 20],
    [50, 10, 60, 20],
    [0, 20, 40, 30],
    [50, 20, 60, 30],
  ])
    rect(...r, 6.35); // top
  rect(10, 10, 30, 20, 3.35); // pocket floor
  for (const r of [
    [0, 0, 60, 10],
    [0, 30, 60, 40],
    [0, 10, 40, 30],
    [50, 10, 60, 30],
  ])
    rect(...r, 0); // bottom
  const plate = { id: 'plate', name: 'plate.step', meshes: [{ positions, indices }] },
    g = geometry(plate);
  assert.equal(g.orientation.side, 1, 'pocket faces up: no flip');

  const placedAt = (x, y, rot) => ({ id: 'a', part: 'plate', x, y, rot, sheet: 1 });
  const snapshotFor = (placed) => ({
    stock: { w: 200, h: 150, t: 6.35 },
    placed: [placed],
    parts: [{ id: 'plate', name: plate.name, geometry: g }],
    camProfile: {
      operations: [
        { stage: 'pocket-roughing', candidates: [{ tool: { number: 2, diameter: 4 } }] },
      ],
    },
  });
  // Map a local (STEP) rectangle to work XY for any 90° placement.
  const workRect = (placed, [x0, y0, x1, y1]) => {
    const m = workMatrix(placed, g, 6.35),
      pts = [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ].map(([x, y]) => [m[0] * x + m[1] * y + m[3], m[4] * x + m[5] * y + m[7]]);
    return [
      Math.min(...pts.map((p) => p[0])),
      Math.min(...pts.map((p) => p[1])),
      Math.max(...pts.map((p) => p[0])),
      Math.max(...pts.map((p) => p[1])),
    ];
  };
  const grow = ([x0, y0, x1, y1], d) => [x0 - d, y0 - d, x1 + d, y1 + d];
  const loop = ([x0, y0, x1, y1], z, comment = '') =>
    `${comment}G0 X${x0.toFixed(3)} Y${y0.toFixed(3)} Z5\nG1 Z${z} F300\nX${x1.toFixed(3)} F540\nY${y1.toFixed(3)}\nX${x0.toFixed(3)}\nY${y0.toFixed(3)}\nG0 Z5\n`;
  const nc = (body) =>
    '(T2  D=4 CR=0 - ZMIN=-6.35 - flat end mill)\nG90 G21 G17\nT2 M6\n' + body + 'M30\n';
  const check = (placed, body, name = 'sheet-1-01-pocket-roughing-t2.nc') =>
    toolpathIssues(snapshotFor(placed), [{ name, text: nc(body) }], { plate: plate.meshes });

  for (const rot of [0, 90, 180, 270]) {
    const placed = placedAt(20, 20, rot),
      outline = workRect(placed, [0, 0, 60, 40]),
      pocket = workRect(placed, [10, 10, 30, 20]),
      cutout = workRect(placed, [40, 10, 50, 30]);
    const good =
      loop(grow(outline, 2), -6.35) + loop(grow(pocket, -2), -3) + loop(grow(cutout, -2), -6.35);
    assert.deepEqual(
      check(placed, good),
      [],
      `correct outside contour, pocket and cutout at ${rot}°`,
    );
    const cases = {
      'outside contour on the wrong side': [
        loop(grow(outline, -2), -6.35, '(BeanCAM_outside-contours_f0001)\n'),
        /the outside contours toolpath cuts into the part.*wrong side/,
      ],
      'pocket cleared from outside its opening': [loop(grow(pocket, 2), -3), /cuts into the part/],
      'pocket below its CAD floor': [loop(grow(pocket, -2), -4), /part surface is Z-3\.00/],
      'pocket path 1 mm too close to the wall': [loop(grow(pocket, -1), -3), /cuts into the part/],
      'cutout finishing on the wrong side': [loop(grow(cutout, 2), -6.35), /cuts into the part/],
    };
    for (const [name, [body, pattern]] of Object.entries(cases)) {
      const issues = check(placed, body);
      assert.equal(issues.length, 1, `${name} at ${rot}°`);
      assert.match(issues[0].message, pattern, name);
      assert.equal(issues[0].line, body.startsWith('(') ? 6 : 5, name);
    }
  }
  console.log(
    'PASS: correct outside contours, blind pockets and through cutouts pass at 0/90/180/270°; wrong-side contours, outside-clearing pockets, over-deep pockets, wall gouges and wrong-side cutout finishing are reported with their line.',
  );

  // Resolution, air moves and unknown tools.
  let placed = placedAt(20, 20, 0),
    pocket = workRect(placed, [10, 10, 30, 20]);
  assert.deepEqual(
    check(placed, loop(grow(pocket, -1.95), -3)),
    [],
    '0.05 mm overlap is within the check tolerance',
  );
  assert.equal(check(placed, loop(grow(pocket, -1.7), -3)).length, 1, '0.3 mm overlap is reported');
  assert.deepEqual(
    check(placed, loop(grow(pocket, 2), 2)),
    [],
    'moves above the stock top never count',
  );
  const map = heightmap([{ meshes: plate.meshes, matrix: workMatrix(placed, g, 6.35) }]);
  const unknown = findGouge(
    parseToolpath('G90 G21\nG0 X40 Y40 Z5\nG1 Z-3 F100\nX45'),
    map,
    () => undefined,
  );
  assert.equal(unknown.gouge, null);
  assert.equal(unknown.unchecked, 2, 'moves with no known tool diameter are counted, not guessed');
  // Fail closed: unreadable files, the segment limit and cutting moves with no known tool block publishing.
  const deep = loop(grow(pocket, 2), -3);
  for (const [name, issues, pattern] of [
    [
      'unsupported offset command',
      check(placed, 'G10 L20 P1 X0\n' + deep),
      /sheet-1-01-pocket-roughing-t2\.nc: could not be checked for gouges \(Line 4: NC uses an offset/,
    ],
    [
      'segment limit',
      toolpathIssues(
        snapshotFor(placed),
        [{ name: 'sheet-1-01-pocket-roughing-t2.nc', text: nc(deep) }],
        { plate: plate.meshes },
        3,
      ),
      /could not be checked for gouges \(Toolpath exceeds the viewer limit of 3 segments\)/,
    ],
    [
      'no tool change',
      toolpathIssues(
        snapshotFor(placed),
        [{ name: 'sheet-1-01-pocket-roughing-t2.nc', text: 'G90 G21\n' + deep + 'M30\n' }],
        { plate: plate.meshes },
      ),
      /could not be checked for gouges \(6 moves use a tool that is too small to check or has no known diameter\)/,
    ],
  ]) {
    assert.equal(issues.length, 1, name);
    assert.match(issues[0].message, pattern, name);
  }
  console.log(
    'PASS: sub-resolution overlaps and air moves are ignored; unreadable files, the segment limit and moves without a known tool diameter are reported as unchecked.',
  );

  // Whole-job behaviour: one-path sections, outline fallback, publish rejection, speed.
  const outline = workRect(placed, [0, 0, 60, 40]);
  const onePath =
    loop(grow(pocket, -2), -3, '(BeanCAM_pocket-roughing_f0001)\n') +
    loop(grow(outline, -2), -6.35, '(BeanCAM_outside-contours_f0001)\n');
  let issues = toolpathIssues(
    snapshotFor(placed),
    [{ name: 'sheet-1-one-path-t2.nc', text: nc(onePath) }],
    { plate: plate.meshes },
  );
  assert.equal(issues.length, 1);
  assert.match(issues[0].message, /line 14: the outside contours toolpath cuts into the part/);
  issues = toolpathIssues(
    snapshotFor(placed),
    [
      { name: 'sheet-1-01-pocket-roughing-t2.nc', text: nc(loop(grow(pocket, 2), -3)) },
      { name: 'sheet-1-02-outside-contours-t2.nc', text: nc(loop(grow(outline, -2), -6.35)) },
    ],
    {},
  );
  assert.equal(issues.length, 1, 'without source meshes only the outline side check runs');
  assert.match(issues[0].file, /outside-contours/);
  const stages = ['bores', 'pocket-roughing', 'outside-contours'],
    tool = { number: 2, diameter: 4 };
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
  const snapshot = {
    ...snapshotFor(placed),
    camProfile: { recipe: {}, output: { split: 'operation-and-tool' }, operations },
  };
  const files = (pocketBody) => [
    { name: 'sheet-1.f3d', bytes: 'eA==' },
    ...[nc(''), nc(pocketBody), nc(loop(grow(outline, 2), -6.35))].map((text, i) => ({
      name: groups[i].file,
      bytes: Buffer.from(text).toString('base64'),
    })),
    {
      name: 'sheet-1-run-order.json',
      bytes: Buffer.from(JSON.stringify({ schema: 1, sheet: 1, groups })).toString('base64'),
    },
  ];
  validateArtifacts(snapshot, files(loop(grow(pocket, -2), -3)), { plate: plate.meshes });
  assert.throws(
    () => validateArtifacts(snapshot, files(loop(grow(pocket, 2), -3)), { plate: plate.meshes }),
    /sheet-1-02-pocket-roughing-t2\.nc line 5: the pocket roughing toolpath cuts into the part/,
  );
  assert.throws(
    () =>
      validateArtifacts(snapshot, files('G10 L20 P1 X0\n' + loop(grow(pocket, 2), -3)), {
        plate: plate.meshes,
      }),
    /sheet-1-02-pocket-roughing-t2\.nc: could not be checked for gouges/,
  );
  let big = '';
  const [x0, y0, x1, y1] = grow(pocket, -2);
  for (let k = 0; k < 20000; k++) {
    const y = y0 + ((k % 200) * (y1 - y0)) / 200;
    big += `G1 X${(k % 2 ? x1 : x0).toFixed(3)} Y${y.toFixed(3)} Z-3 F540\n`;
  }
  const started = Date.now();
  assert.deepEqual(check(placed, `G0 X${x0} Y${y0} Z5\n` + big), []);
  const ms = Date.now() - started;
  assert(ms < 20000, `check took ${ms} ms`);
  console.log(
    `PASS: one-path sections located; outline fallback without meshes; completion rejected for a gouging pocket; 20,000-move pocket checked in ${ms} ms.`,
  );

  // Bores: a 4 mm cutter helixing in 5.004 mm and 4.04 mm through holes must pass.
  for (const [hole, pathRadius] of [
    [5.004, 0.502],
    [4.04, 0.02],
  ]) {
    const p = [],
      ix = [],
      n = 96,
      c = [15, 15],
      R = hole / 2;
    for (const z of [0, 6.35]) {
      const base = p.length / 3;
      for (let k = 0; k < n; k++) {
        const a = (2 * Math.PI * k) / n,
          dx = Math.cos(a),
          dy = Math.sin(a),
          s = 15 / Math.max(Math.abs(dx), Math.abs(dy));
        p.push(c[0] + R * dx, c[1] + R * dy, z, c[0] + s * dx, c[1] + s * dy, z);
      }
      for (let k = 0; k < n; k++) {
        const a = base + 2 * k,
          b = base + 2 * ((k + 1) % n);
        ix.push(a, a + 1, b + 1, a, b + 1, b);
      }
    }
    const part = { id: 'hole', name: 'hole.step', meshes: [{ positions: p, indices: ix }] },
      hg = geometry(part),
      placed = { id: 'h', part: 'hole', x: 10, y: 10, rot: 0, sheet: 1 };
    const m = workMatrix(placed, hg, 6.35),
      cx = m[0] * 15 + m[1] * 15 + m[3],
      cy = m[4] * 15 + m[5] * 15 + m[7];
    const helix =
      `G0 X${(cx + pathRadius).toFixed(3)} Y${cy.toFixed(3)} Z2\nG1 Z0 F300\n` +
      [-2, -4, -6.35, -6.35]
        .map(
          (z) =>
            `G3 X${(cx + pathRadius).toFixed(3)} Y${cy.toFixed(3)} Z${z} I${(-pathRadius).toFixed(3)} J0`,
        )
        .join('\n') +
      '\nG0 Z5\n';
    const snap = {
      stock: { w: 60, h: 60, t: 6.35 },
      placed: [placed],
      parts: [{ id: 'hole', name: part.name, geometry: hg }],
      camProfile: { operations: [{ candidates: [{ tool: { number: 2, diameter: 4 } }] }] },
    };
    assert.deepEqual(
      toolpathIssues(snap, [{ name: 'sheet-1-01-bores-t2.nc', text: nc(helix) }], {
        hole: part.meshes,
      }),
      [],
      `bore in ${hole} mm hole`,
    );
    const off = helix.replaceAll(cx.toFixed(3), (cx + 1.5).toFixed(3));
    assert.equal(
      toolpathIssues(snap, [{ name: 'sheet-1-01-bores-t2.nc', text: nc(off) }], {
        hole: part.meshes,
      }).length,
      1,
      `bore 1.5 mm off-centre in ${hole} mm hole`,
    );
  }
  {
    const legacy = { ...snapshotFor(placedAt(20, 20, 0)), camProfile: null };
    assert.deepEqual(
      toolpathIssues(legacy, [{ name: 'sheet-1.nc', text: nc(loop([22, 22, 78, 58], -6.35)) }], {
        plate: plate.meshes,
      }),
      [],
      'template-only jobs (unknown cutter shapes) are not checked',
    );
  }
  console.log(
    'PASS: 4 mm Bore helixes in 5.004 mm and 4.04 mm through holes pass; an off-centre bore is reported.',
  );

  // Review fixes: rapids, moves from unknown positions, G43 lines, thin webs and the detection guarantee.
  {
    const placed = placedAt(20, 20, 0),
      solid = workRect(placed, [2, 32, 8, 38]),
      [sx, sy] = [(solid[0] + solid[2]) / 2, (solid[1] + solid[3]) / 2];
    const rapid = check(placed, `G0 X${sx - 30} Y${sy} Z5\nG1 Z-3 F300\nG0 X${sx + 30}\nG0 Z5\n`);
    assert.equal(rapid.length, 1, 'rapid through the part');
    assert.match(rapid[0].message, /a rapid move cuts into the part/);
    const afterHome = check(placed, `G53 G0 Z0\nG0 X${sx} Y${sy}\nG1 Z-3 F300\nG0 Z5\n`);
    assert.equal(afterHome.length, 1, 'plunge from an unknown height after G53');
    const g43 = check(placed, `G0 X${sx} Y${sy} Z10\nG43 Z-3 H2\nG0 Z10\n`);
    assert.equal(g43.length, 1, 'G43 line with a Z move');
    // Wall gouges ≥0.55 mm are found wherever the wall falls on the raster; ≤0.05 mm never.
    for (let k = 0; k < 12; k++) {
      const shift = k * 0.0417,
        p2 = placedAt(20 + shift, 20 + shift, 0),
        pocket2 = workRect(p2, [10, 10, 30, 20]);
      assert.equal(
        check(p2, loop(grow(pocket2, -2 + 0.55), -3)).length,
        1,
        `0.55 mm wall gouge at offset ${shift}`,
      );
      assert.deepEqual(
        check(p2, loop(grow(pocket2, -2 + 0.05), -3)),
        [],
        `0.05 mm at offset ${shift}`,
      );
    }
  }
  {
    // 0.3 mm web between two through cutouts: a path through the web is a gouge.
    const P = [],
      I = [];
    const rect = (x0, y0, x1, y1, z) => {
      const i = P.length / 3;
      P.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z);
      I.push(i, i + 1, i + 2, i, i + 2, i + 3);
    };
    for (const z of [6.35, 0])
      for (const r of [
        [0, 0, 60, 10],
        [0, 30, 60, 40],
        [0, 10, 10, 30],
        [50, 10, 60, 30],
        [30, 10, 30.3, 30],
      ])
        rect(...r, z);
    const web = { id: 'web', name: 'web.step', meshes: [{ positions: P, indices: I }] },
      gw = geometry(web),
      placed = { id: 'w', part: 'web', x: 20.13, y: 20, rot: 0, sheet: 1 };
    const snap = {
      stock: { w: 200, h: 150, t: 6.35 },
      placed: [placed],
      parts: [{ id: 'web', name: web.name, geometry: gw }],
      camProfile: { operations: [{ candidates: [{ tool: { number: 2, diameter: 4 } }] }] },
    };
    const m = workMatrix(placed, gw, 6.35),
      at = (x, y) => [m[0] * x + m[1] * y + m[3], m[4] * x + m[5] * y + m[7]];
    const box = (x0, y0, x1, y1) => {
      const a = at(x0, y0),
        b = at(x1, y1);
      return [
        Math.min(a[0], b[0]),
        Math.min(a[1], b[1]),
        Math.max(a[0], b[0]),
        Math.max(a[1], b[1]),
      ];
    };
    const run = (body) =>
      toolpathIssues(snap, [{ name: 'sheet-1-01-internal-contours-t2.nc', text: nc(body) }], {
        web: web.meshes,
      });
    assert.deepEqual(
      run(loop(box(12, 12, 28, 28), -6.35) + loop(box(32.3, 12, 48, 28), -6.35)),
      [],
      'separate cutouts keep the web',
    );
    assert.equal(
      run(loop(box(12, 12, 48, 28), -6.35)).length,
      1,
      'a path through the 0.3 mm web is reported',
    );
  }
  console.log(
    'PASS: rapids, plunges after G53, G43 moves and a 0.3 mm web are checked; wall gouges of 0.55 mm are found at every raster offset and 0.05 mm is tolerated.',
  );
});
