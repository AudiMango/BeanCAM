import assert from 'node:assert/strict';
import test from 'node:test';
import { minimumStock } from '../src/lib/minimum-stock';

const stock = { w: 600, h: 400, t: 6.35, margin: 5 };
const parts = [{ id: 'plate', geometry: { w: 16, h: 9 } }];
const first = { part: 'plate', sheet: 1, x: 5, y: 5, rot: 0 };

test('minimum blanks keep the pinned origin, spacing, sheet and edge margin', () => {
  const placed = [
    { ...first, sheet: 2, x: 12.12345, y: 14 },
    first,
    { ...first, x: 36, y: 10, rot: 90 },
  ];
  assert.deepEqual(minimumStock(stock, placed, parts), [
    { sheet: 1, widthMm: 50, heightMm: 31, thicknessMm: 6.35 },
    { sheet: 2, widthMm: 33.12345, heightMm: 28, thicknessMm: 6.35 },
  ]);
});

test('minimum stock follows the actual rotated silhouette at non-cardinal angles', () => {
  const triangle = { w: 40, h: 40, triangles: [[0, 0, 40, 0, 0, 40]] };
  const result = minimumStock(
    stock,
    [{ ...first, rot: 45 }],
    [{ id: 'plate', geometry: triangle }],
  );
  assert.ok(result);
  assert.ok(Math.abs(result[0].widthMm - (10 + 40 * Math.SQRT2)) < 1e-10);
  assert.ok(Math.abs(result[0].heightMm - (10 + 20 * Math.SQRT2)) < 1e-10);
});

test('a missing footprint or margin violation cannot produce a plausible smaller blank', () => {
  assert.equal(minimumStock(stock, [{ ...first, rot: 45 }], parts), null);
  assert.equal(minimumStock(stock, [first], []), null);
  assert.equal(minimumStock(stock, [{ ...first, x: 0 }], parts), null);
  assert.equal(minimumStock(stock, [{ ...first, y: stock.h - 8 }], parts), null);
  assert.equal(minimumStock({ ...stock, margin: NaN }, [first], parts), null);
});
