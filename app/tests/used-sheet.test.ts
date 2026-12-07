// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import { nest } from '../src/lib/nesting';
import { problems } from '../src/lib/domain';
import { findSpace } from '../src/lib/layout';
import { usedSheetConflict, validUsedSheet, usedSheetClearance } from '../src/lib/used-sheet';

// An L-shaped remnant, 400 × 300 mm, with the upper-right 200 × 150 cut away and one old
// 60 mm square cutout near the origin.
const usedSheet = {
  outline: [
    [0, 0],
    [400, 0],
    [400, 150],
    [200, 150],
    [200, 300],
    [0, 300],
  ],
  holes: [
    [
      [40, 40],
      [100, 40],
      [100, 100],
      [40, 100],
    ],
  ],
  allowance: 3,
};
const stock = {
  w: 400,
  h: 300,
  t: 6.35,
  gap: 6,
  margin: 10,
  material: '6061',
  rotations: [0, 90],
  usedSheet,
};
const box = (w, h) => ({ w, h });
/** Smallest distance from a placed rectangle to a segment list, by dense sampling. */
function inside(x, y) {
  const ring = (r) => {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if (
        r[i][1] > y !== r[j][1] > y &&
        x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]
      )
        c = !c;
    return c;
  };
  return ring(usedSheet.outline) && !usedSheet.holes.some(ring);
}
function clearOfEdges(p, shape, clearance) {
  const w = p.rot % 180 ? shape.h : shape.w,
    h = p.rot % 180 ? shape.w : shape.h;
  for (let x = p.x - clearance; x <= p.x + w + clearance + 1e-9; x += 0.5)
    for (let y = p.y - clearance; y <= p.y + h + clearance + 1e-9; y += 0.5) {
      // Corners of the clearance square are further than the clearance; test the rounded region.
      const dx = Math.max(p.x - x, 0, x - (p.x + w)),
        dy = Math.max(p.y - y, 0, y - (p.y + h));
      if (Math.hypot(dx, dy) <= clearance && !inside(x, y)) return false;
    }
  return true;
}

test('used sheet: nesting keeps parts on material and clear of old cutouts', () => {
  const shape = box(80, 50);
  const r = nest({
    parts: [{ id: 'a', shape }],
    qty: { a: 8 },
    stock,
    search: { timeMs: 4000, iterations: 6 },
  });
  assert.equal(r.sheetCount, 1);
  assert.equal(r.unplaced.length, 0);
  assert.equal(r.placed.length, 8);
  for (const p of r.placed) {
    assert.equal(p.sheet, 1);
    assert(!usedSheetConflict(p, shape, stock));
    assert(clearOfEdges(p, shape, usedSheetClearance(stock) - 0.01), JSON.stringify(p));
  }
  const parts = [{ id: 'a', name: 'a', meshes: [] }];
  assert.deepEqual(
    problems({ qty: { a: 8 }, placed: r.placed, stock, sheetCount: 1 }, parts, {
      a: { ...shape, t: 6.35 },
    }),
    [],
  );
});

test('used sheet: copies that do not fit stay unplaced instead of opening a second sheet', () => {
  const shape = box(150, 100);
  const r = nest({
    parts: [{ id: 'a', shape }],
    qty: { a: 6 },
    stock,
    search: { timeMs: 3000, iterations: 4 },
  });
  assert.equal(r.sheetCount, 1);
  assert(r.unplaced.length > 0);
  assert(r.placed.every((p) => p.sheet === 1 && !usedSheetConflict(p, shape, stock)));
});

test('used sheet: the layout check rejects a part on a cutout, off the outline or on sheet 2', () => {
  const shape = box(50, 50),
    geo = { a: { ...shape, t: 6.35 } },
    parts = [{ id: 'a', name: 'a', meshes: [] }];
  const at = (x, y, sheet = 1) =>
    problems(
      {
        qty: { a: 1 },
        placed: [{ id: '1', part: 'a', x, y, rot: 0, sheet }],
        stock,
        sheetCount: sheet,
      },
      parts,
      geo,
    );
  assert.deepEqual(at(130, 20), []);
  assert.match(at(45, 45).join(' '), /old cutout/);
  assert.match(at(95, 60).join(' '), /old cutout/); // inside the clearance, not on the hole
  assert.match(at(300, 200).join(' '), /off the used sheet/); // the cut-away corner
  assert.match(at(130, 20, 2).join(' '), /one sheet/);
  // 13 mm clearance: 113 is just inside it from the hole edge at x = 100, 115 is clear.
  assert(usedSheetConflict({ x: 112, y: 45, rot: 0 }, shape, stock));
  assert(!usedSheetConflict({ x: 115, y: 45, rot: 0 }, shape, stock));
});

test('used sheet: adding a copy by hand finds clear material', () => {
  const shape = box(60, 60);
  const p = findSpace('a', { a: shape }, { stock, placed: [], sheetCount: 1 }, 1);
  assert(p && !usedSheetConflict(p, shape, stock));
});

test('used sheet: stock without one behaves as before, and bad outlines are refused', () => {
  const plain = { ...stock, usedSheet: undefined };
  assert.equal(usedSheetConflict({ x: 45, y: 45, rot: 0 }, box(50, 50), plain), false);
  assert.throws(() => validUsedSheet({ outline: [[0, 0]], holes: [], allowance: 3 }));
  assert.throws(() => validUsedSheet({ ...usedSheet, allowance: -1 }));
  assert.throws(() =>
    validUsedSheet({
      ...usedSheet,
      outline: [
        [0, 0],
        [1, NaN],
        [2, 2],
      ],
    }),
  );
  validUsedSheet(usedSheet);
});
