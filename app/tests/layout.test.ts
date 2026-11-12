// @ts-nocheck -- shared with the BEANParts CAM module's test of the same name.
import test from 'node:test';

test('CAM: contour nesting removes grid padding while retaining cutter and saved clearances', () => {
  const assert = require('node:assert/strict');
  const { nest } = require('../src/lib/nesting');
  const { effectiveGap, shapeConflict } = require('../src/lib/shapes');
  const shape = { w: 100, h: 100 };
  const operation = {
    name: 'Contour',
    diameter: 6,
    radialAllowance: 0,
    leadReach: 0,
    external: true,
  };
  const base = {
    w: 1219.2,
    h: 1219.2,
    t: 6.35,
    gap: 6,
    margin: 12.7,
    material: '6061',
    rotations: [0],
    operations: [operation],
  };
  assert.equal(effectiveGap(base), 8);
  assert.equal(effectiveGap({ ...base, operations: [{ ...operation, diameter: 5 }] }), 20 / 3);
  assert.equal(effectiveGap({ ...base, operations: [{ ...operation, external: false }] }), 6);
  assert.equal(effectiveGap({ ...base, minimumWeb: 2 }), 10);
  assert.equal(effectiveGap({ ...base, operations: [{ ...operation, leadReach: 3 }] }), 12);
  for (const size of [609.6, 1219.2])
    for (const gap of [6, 15]) {
      const stock = { ...base, w: size, h: size, gap };
      const before = structuredClone(stock);
      const r = nest({
        parts: [{ id: 'box', shape }],
        qty: { box: 2 },
        stock,
        search: { timeMs: 2000, iterations: 1 },
      });
      assert.equal(r.sheetCount, 1);
      assert.equal(r.placed.length, 2);
      const [a, b] = r.placed;
      const separation = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) - 100;
      const required = Math.max(8, gap);
      assert(
        separation >= required - 1e-6 && separation <= required + 0.02,
        `Expected ${required} mm finished-edge separation on ${size} mm stock; got ${separation}`,
      );
      assert(!shapeConflict(a, shape, b, shape, effectiveGap(stock)));
      assert.equal(Math.min(a.x, b.x), stock.margin);
      assert.equal(Math.min(a.y, b.y), stock.margin);
      assert.deepEqual(stock, before, 'Nesting must not rewrite saved settings');
      const initial = structuredClone(r.placed);
      const retained = nest({
        parts: [{ id: 'box', shape }],
        qty: { box: 2 },
        stock,
        initial,
        search: { timeMs: 0 },
      });
      assert.deepEqual(
        retained.placed,
        r.placed,
        'Expired search keeps the compact reviewed layout',
      );
      assert.deepEqual(initial, r.placed, 'Reviewed placements must not be mutated');
    }
});

test('CAM: nesting, shapes and arrangement editing', () => {
  const fs = require('node:fs'),
    assert = require('node:assert/strict');
  const { nest } = require('../src/lib/nesting'),
    { mask, shapeConflict, rotated, effectiveGap } = require('../src/lib/shapes'),
    { initialHistory, layoutReducer, move } = require('../src/lib/layout');
  const rect = (x, y, w, h) => [
      [x, y, x + w, y, x + w, y + h],
      [x, y, x + w, y + h, x, y + h],
    ],
    L = { w: 60, h: 60, triangles: [...rect(0, 0, 60, 14), ...rect(0, 14, 14, 46)] };
  const stock = {
    w: 85,
    h: 85,
    t: 3,
    gap: 2,
    margin: 2,
    material: 'test',
    rotations: [0, 90, 180, 270],
  };
  // LAN HTTP pages/workers expose getRandomValues but not randomUUID.
  const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  try {
    const webcrypto = require('node:crypto').webcrypto;
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { getRandomValues: (a) => webcrypto.getRandomValues(a) },
    });
    const lan = nest({ parts: [{ id: 'L', shape: L }], qty: { L: 2 }, stock });
    assert.equal(lan.placed.length, 2, 'LAN preview must work without crypto.randomUUID');
    assert.equal(new Set(lan.placed.map((p) => p.id)).size, 2);
    for (const p of lan.placed)
      assert.match(p.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    Object.defineProperty(globalThis, 'crypto', cryptoDescriptor);
  }
  const t = performance.now(),
    result = nest({ parts: [{ id: 'L', shape: L }], qty: { L: 2 }, stock });
  assert.equal(result.unplaced.length, 0);
  assert.equal(
    result.sheetCount,
    1,
    'Concave copies must share a sheet that cannot hold two rectangular envelopes',
  );
  const rotation = nest({
    parts: [{ id: 'long', shape: { w: 100, h: 20 } }],
    qty: { long: 1 },
    stock: { ...stock, w: 60, h: 120 },
  });
  assert.equal(rotation.unplaced.length, 0);
  assert.equal(rotation.placed[0].rot, 90, 'Rotate long part to fit stock');
  assert(!shapeConflict(result.placed[0], L, result.placed[1], L, effectiveGap(stock)));
  const a = result.placed[0],
    b = result.placed[1],
    ar = rotated(L, a.rot),
    br = rotated(L, b.rot);
  assert(
    a.x < b.x + br.w && a.x + ar.w > b.x && a.y < b.y + br.h && a.y + ar.h > b.y,
    'Real shapes should interlock with overlapping bounding rectangles',
  );
  assert(shapeConflict(a, L, { ...a, id: 'collision' }, L, 2));
  assert(!shapeConflict(a, L, { ...a, id: 'other', sheet: 2 }, L, 2));
  assert.equal(
    effectiveGap({
      ...stock,
      gap: 2,
      minimumWeb: 1,
      operations: [
        { name: 'Contour', diameter: 6, radialAllowance: 1, leadReach: 2, external: true },
      ],
    }),
    13,
  );
  assert.equal(
    effectiveGap({
      ...stock,
      operations: [
        {
          name: 'Internal pocket',
          diameter: 20,
          radialAllowance: 0,
          leadReach: 0,
          external: false,
        },
      ],
    }),
    2,
  );
  const ring = {
    w: 50,
    h: 50,
    triangles: [
      ...rect(0, 0, 50, 5),
      ...rect(0, 45, 50, 5),
      ...rect(0, 5, 5, 40),
      ...rect(45, 5, 5, 40),
    ],
  };
  assert(
    shapeConflict(
      { id: 'r', part: 'r', x: 0, y: 0, rot: 0, sheet: 1 },
      ring,
      { id: 'small', part: 's', x: 15, y: 15, rot: 0, sheet: 1 },
      { w: 10, h: 10 },
      0,
    ),
    'Reserve enclosed cutouts',
  );
  const diagonal = rotated({ w: 20, h: 10 }, 45);
  assert(Math.abs(diagonal.w - 30 / Math.sqrt(2)) < 1e-6);
  let h = initialHistory({ stock, placed: result.placed, sheetCount: 1 }),
    before = h.present;
  h = layoutReducer(h, {
    type: 'preview',
    value: { ...before, placed: before.placed.map((p, i) => (i ? p : { ...p, x: p.x + 1 })) },
  });
  h = layoutReducer(h, {
    type: 'preview',
    value: { ...h.present, placed: h.present.placed.map((p, i) => (i ? p : { ...p, x: p.x + 1 })) },
  });
  h = layoutReducer(h, { type: 'finish', before });
  assert.equal(h.past.length, 1, 'Drag is one undo step');
  const moved = h.present;
  h = layoutReducer(h, { type: 'undo' });
  assert.deepEqual(h.present, before);
  h = layoutReducer(h, { type: 'redo' });
  assert.deepEqual(h.present, moved);
  h = layoutReducer(h, { type: 'undo' });
  h = layoutReducer(h, { type: 'commit', value: { ...h.present, sheetCount: 2 } });
  assert.equal(h.future.length, 0, 'Editing after undo clears redo');
  {
    const past = h.past.length,
      wider = { ...h.present.stock, w: h.present.stock.w + 100 };
    h = layoutReducer(h, { type: 'stock', value: wider });
    assert.equal(h.past.length, past, 'stock edits are not undo steps');
    h = layoutReducer(h, { type: 'undo' });
    assert.equal(h.present.stock.w, wider.w, 'undo keeps the current stock');
  }
  {
    const start = initialHistory({ stock, placed: [], sheetCount: 1 }),
      wider = { ...stock, w: stock.w + 50 };
    let n = layoutReducer(start, { type: 'stock', value: wider });
    n = layoutReducer(n, { type: 'arrange', placed: result.placed, sheetCount: 2 });
    assert.equal(n.present.stock.w, wider.w, 'a finished nest keeps the current stock');
    assert.equal(n.present.placed, result.placed, 'the nested placements are kept as given');
    assert.equal(n.past.length, 1, 'a nest is one undo step');
    assert.equal(
      layoutReducer(n, { type: 'arrange', placed: [...result.placed], sheetCount: 2 }).past.length,
      1,
      'an identical nest adds no undo step',
    );
    n = layoutReducer(n, { type: 'clearance', value: { gap: 5, minimumWeb: 1 } });
    assert.deepEqual(
      [n.present.stock.w, n.present.stock.gap, n.present.stock.minimumWeb, n.past.length],
      [wider.w, 5, 1, 1],
      'saved clearance merges into the current stock without an undo step',
    );
  }
  assert.equal(
    move({ ...a, rot: 90 }, { w: 20, h: 10 }, stock, 100, 100, 1).x,
    75,
    'Clamping must use rotated dimensions',
  );
  const impossible = nest({
    parts: [{ id: 'large', shape: { w: 100, h: 100 } }],
    qty: { large: 1 },
    stock,
  });
  assert.equal(impossible.unplaced.length, 1);
  const many = nest({ parts: [{ id: 'box', shape: { w: 50, h: 50 } }], qty: { box: 3 }, stock });
  assert.equal(many.sheetCount, 3);
  assert.equal(
    nest({
      parts: [{ id: 'plate', shape: { w: 200, h: 150 } }],
      qty: { plate: 60 },
      stock: { w: 2438, h: 1219, t: 6.35, gap: 6, margin: 10 },
    }).sheetCount,
    1,
    'large sheets fill before another sheet opens',
  );
  console.log(
    'PASS: concave nesting, auto rotation, real-shape collision, operation clearance, cutout exclusion, angled bounds, drag undo/redo, rotated movement, oversized parts, multiple sheets. ' +
      Math.round(performance.now() - t) +
      ' ms',
  );
  // Deterministic mixed-shape layouts exercise finer rotation and clearance rules.
  for (let seed = 1; seed <= 16; seed++) {
    const mixed = [
      { id: 'L', shape: L },
      { id: 'triangle', shape: { w: 35, h: 25, triangles: [[0, 0, 35, 0, 0, 25]] } },
      { id: 'bar', shape: { w: 42, h: 9 } },
    ];
    const s = {
      ...stock,
      w: 100 + seed * 3,
      h: 110,
      gap: seed % 5,
      rotations: [0, 45, 90, 135, 180, 225, 270, 315],
    };
    const r = nest({ parts: mixed, qty: { L: 2, triangle: 2, bar: 1 }, stock: s });
    assert.equal(r.unplaced.length, 0);
    for (let i = 0; i < r.placed.length; i++) {
      const a = r.placed[i],
        ag = mixed.find((p) => p.id === a.part).shape,
        box = rotated(ag, a.rot);
      assert(
        a.x >= s.margin &&
          a.y >= s.margin &&
          a.x + box.w <= s.w - s.margin + 1e-6 &&
          a.y + box.h <= s.h - s.margin + 1e-6,
      );
      for (const b of r.placed.slice(i + 1))
        assert(
          !shapeConflict(a, ag, b, mixed.find((p) => p.id === b.part).shape, effectiveGap(s)),
          'Mixed-shape layout clearance regression',
        );
    }
  }
  console.log('PASS: 16 mixed-shape layout regressions with 45-degree rotations.');
  // Opposite top/bottom STEP faces must not cancel in the compound SVG fill.
  const { geometry } = require('../src/lib/domain');
  const ringTriangles = ring.triangles,
    positions = [],
    indices = [];
  for (const t of ringTriangles)
    for (const z of [0, 3]) {
      const offset = positions.length / 3;
      positions.push(t[0], t[1], z, t[2], t[3], z, t[4], t[5], z);
      indices.push(
        ...(z === 0 ? [offset + 2, offset + 1, offset] : [offset, offset + 1, offset + 2]),
      );
    }
  const outline = geometry({
    id: 'ring',
    name: 'ring.step',
    meshes: [{ positions, indices }],
  }).path;
  function winding(path, x, y) {
    let result = 0;
    for (const segment of path.match(/M[^Z]+Z/g) || []) {
      const points = segment
        .slice(1, -1)
        .split('L')
        .map((p) => p.split(',').map(Number));
      for (let i = 0; i < points.length; i++) {
        const a = points[i],
          b = points[(i + 1) % points.length],
          side = (b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1]);
        if (a[1] <= y && b[1] > y && side > 0) result++;
        if (a[1] > y && b[1] <= y && side < 0) result--;
      }
    }
    return result;
  }
  assert(winding(outline, 2, 15) > 0, 'Projected top/bottom faces must form a visible part');
  assert.equal(winding(outline, 25, 25), 0, 'Through-hole must remain unpainted');
  assert.equal(winding(outline, 55, 25), 0, 'Outside of part must remain unpainted');
  console.log(
    'PASS: silhouette fill survives opposing STEP faces, preserves internal cutout and excludes bounding-box corners.',
  );
});

test('CAM: iterative search preserves the best complete layout and a reviewed seed', () => {
  const assert = require('node:assert/strict');
  const { nest } = require('../src/lib/nesting');
  const { minimumStock } = require('../src/lib/minimum-stock');
  const { shapeConflict } = require('../src/lib/shapes');
  const parts = [
    { id: 'wide', shape: { w: 74, h: 23 } },
    { id: 'long', shape: { w: 49, h: 17 } },
    { id: 'small', shape: { w: 13, h: 11 } },
  ];
  const stock = {
    w: 160,
    h: 160,
    t: 6.35,
    gap: 6,
    margin: 5,
    material: 'test',
    rotations: [0, 45, 90, 135, 180, 225, 270, 315],
  };
  const qty = { wide: 2, long: 3, small: 4 };
  const geometry = parts.map((p) => ({ id: p.id, geometry: p.shape }));
  // Right-angle rectangle seeds have exact minimum blanks; rotated rectangles
  // can use their analytical bounds here without pretending they are mesh facts.
  const { rotated } = require('../src/lib/shapes');
  const score = (r) => {
    const sheets = Array.from({ length: r.sheetCount }, () => ({ x: 0, y: 0 }));
    for (const p of r.placed) {
      const b = rotated(parts.find((g) => g.id === p.part).shape, p.rot),
        s = sheets[p.sheet - 1];
      s.x = Math.max(s.x, p.x + b.w + stock.margin);
      s.y = Math.max(s.y, p.y + b.h + stock.margin);
    }
    return sheets.reduce((sum, s) => sum + s.x * s.y, 0);
  };
  const updates = [];
  const r = nest({ parts, qty, stock, search: { timeMs: 2000, iterations: 6 } }, (p) =>
    updates.push(p),
  );
  assert.equal(r.placed.length, 9);
  assert.equal(r.unplaced.length, 0);
  assert(r.search.iterations > 1 && r.search.iterations <= 6);
  for (let i = 1; i < updates.length; i++) {
    assert(updates[i].sheetCount <= updates[i - 1].sheetCount);
    if (updates[i].sheetCount === updates[i - 1].sheetCount)
      assert(score(updates[i]) <= score(updates[i - 1]) + 1e-6);
  }
  for (const [i, a] of r.placed.entries())
    for (const b of r.placed.slice(i + 1))
      assert(
        !shapeConflict(
          a,
          parts.find((p) => p.id === a.part).shape,
          b,
          parts.find((p) => p.id === b.part).shape,
          6,
        ),
      );
  assert(minimumStock(stock, updates[0].placed, geometry));
  const stopped = nest({ parts, qty, stock, initial: r.placed, search: { timeMs: 0 } });
  assert.equal(stopped.placed.length, 9);
  assert(
    stopped.sheetCount <= r.sheetCount && score(stopped) <= score(r) + 1e-6,
    'Stopping another search must retain the reviewed best',
  );
  const fallback = nest({ parts, qty, stock, search: { timeMs: 0 } });
  assert.equal(fallback.placed.length, 9, 'Budget expiry must not lose requested copies');
  assert.equal(new Set(fallback.placed.map((p) => p.id)).size, 9);
});

test('CAM: equal-envelope refinement fills an open concavity', () => {
  const assert = require('node:assert/strict');
  const { nestingPass } = require('../src/lib/nesting-pass');
  const { shapeConflict } = require('../src/lib/shapes');
  const rect = (x, y, w, h) => [
    [x, y, x + w, y, x + w, y + h],
    [x, y, x + w, y + h, x, y + h],
  ];
  const C = {
    w: 70,
    h: 60,
    triangles: [...rect(0, 0, 70, 10), ...rect(0, 10, 10, 40), ...rect(0, 50, 70, 10)],
  };
  const copies = [
    { id: 'c', part: 'c', shape: C },
    { id: 'edge', part: 'edge', shape: { w: 10, h: 130 } },
    { id: 's', part: 's', shape: { w: 8, h: 8 } },
  ];
  const fixed = [
    { id: 'c', part: 'c', x: 40, y: 40, rot: 0, sheet: 1 },
    { id: 'edge', part: 'edge', x: 130, y: 10, rot: 0, sheet: 1 },
  ];
  const stock = { w: 155, h: 155, t: 6.35, gap: 6, margin: 2, material: 'test', rotations: [0] };
  const options = { fixed, first: false, deadline: performance.now() + 2000, rotationOffset: 0 };
  const before = nestingPass(copies, stock, { ...options, contact: false });
  const after = nestingPass(copies, stock, { ...options, contact: true });
  const p = after.placed.find((p) => p.id === 's');
  assert.deepEqual(after.placed.slice(0, 2), fixed);
  assert.equal(after.sheetCount, before.sheetCount);
  assert(
    p.x > 40 && p.x < 110 && p.y > 40 && p.y < 100,
    'Small copy should occupy the open C, even though the outer envelope is unchanged',
  );
  assert(!shapeConflict(p, copies[2].shape, fixed[0], C, 6));
});
