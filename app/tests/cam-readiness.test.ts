// @ts-nocheck -- shared with the BEANParts CAM module's test of the same name.
import test from 'node:test';

test('CAM: CAM setup readiness', () => {
  const fs = require('node:fs'),
    assert = require('node:assert/strict');
  const { camReadiness } = require('../src/lib/cam-readiness');
  const part = (id, t) => ({
    id,
    name: id + '.step',
    meshes: [{ positions: [0, 0, 0, 20, 0, 0, 20, 10, t, 0, 10, t], indices: [0, 1, 2, 0, 2, 3] }],
  });
  const parts = [part('plate', 3), part('thicker', 6)];
  const stock = { w: 610, h: 610, t: 3, gap: 8, margin: 12, material: 'test' },
    setup = {
      stock,
      qty: { plate: 2 },
      placed: [],
      machining: { origin: 'lower-left-top', template: 't', post: 'p' },
    },
    assets = [
      { id: 't', kind: 'template' },
      { id: 'p', kind: 'post' },
    ];
  assert.deepEqual(camReadiness(setup, parts, assets), []);
  assert.equal(camReadiness(setup, parts, []).length, 2);
  assert.deepEqual(camReadiness(setup, parts, [], false), []);
  assert(
    camReadiness({ ...setup, stock: { ...stock, t: 20 } }, parts, assets).some(
      (i) => i.area === 'stock',
    ),
  );
  assert(
    camReadiness({ ...setup, qty: { plate: 1, thicker: 1 } }, parts, assets).some((i) =>
      i.message.includes('different thicknesses'),
    ),
  );
  assert(camReadiness({ ...setup, qty: {} }, parts, assets).some((i) => i.area === 'parts'));
  assert(
    camReadiness({ ...setup, stock: { ...stock, margin: 310 } }, parts, assets).some((i) =>
      i.message.includes('usable stock'),
    ),
  );
  console.log(
    'PASS: Create CAM readiness, layout-only preparation, configuration checks, thickness compatibility, selection, stock margins.',
  );
});
