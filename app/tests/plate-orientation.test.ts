// @ts-nocheck -- shared with the BEANParts CAM module's test of the same name.
import test from 'node:test';

test('CAM: feature-up plate orientation', () => {
  const fs = require('node:fs'),
    assert = require('node:assert/strict');
  const { geometry, problems } = require('../src/lib/domain'),
    { placementMatrix } = require('../src/lib/placement'),
    { camReadiness } = require('../src/lib/cam-readiness');
  // Outward-facing cap, blind-floor/annular-counterbore and tapered-countersink
  // triangles. Move each fixture through every thickness axis and feature side.
  function fixture(axes, side, kind, both = false) {
    const mesh = { positions: [], normals: [], indices: [] };
    const point = ([x, y, z]) => {
      const p = [0, 0, 0];
      p[axes[0]] = x;
      p[axes[1]] = y;
      p[axes[2]] = z;
      return p;
    };
    const triangle = (pts, normal) => {
      for (const p of pts) {
        mesh.indices.push(mesh.positions.length / 3);
        mesh.positions.push(...point(p));
        const n = [0, 0, 0];
        n[axes[2]] = normal;
        mesh.normals.push(...n);
      }
    };
    triangle(
      [
        [0, 0, 0],
        [60, 0, 0],
        [0, 30, 0],
      ],
      -1,
    );
    triangle(
      [
        [0, 0, 3],
        [0, 30, 3],
        [60, 0, 3],
      ],
      1,
    );
    if (kind !== 'through')
      for (const s of both ? [1, -1] : [side]) {
        if (kind === 'countersink')
          triangle(
            [
              [10, 10, s > 0 ? 3 : 0],
              [14, 10, 1.5],
              [10, 14, 1.5],
            ],
            s * 0.7,
          );
        else
          triangle(
            [
              [10, 10, 1.5],
              [14, 10, 1.5],
              [10, 14, 1.5],
            ],
            s,
          );
      }
    return { id: 'plate', name: kind + '.step', meshes: [mesh] };
  }
  for (const axes of [
    [0, 1, 2],
    [1, 0, 2],
    [0, 2, 1],
    [2, 0, 1],
    [1, 2, 0],
    [2, 1, 0],
  ])
    for (const side of [-1, 1])
      for (const kind of ['blind-pocket', 'counterbore', 'countersink']) {
        const p = fixture(axes, side, kind),
          g = geometry(p);
        assert.equal(g.sign, side);
        assert.equal(g.orientation.issue, null);
        for (const rot of [0, 45, 90, 180, 270]) {
          const m = placementMatrix({ x: 12, y: 20, rot }, g),
            det =
              m[0] * (m[5] * m[10] - m[6] * m[9]) -
              m[1] * (m[4] * m[10] - m[6] * m[8]) +
              m[2] * (m[4] * m[9] - m[5] * m[8]);
          assert(Math.abs(det - 1) < 1e-8, 'must not mirror');
          assert(m[8 + axes[2]] * side > 0, 'feature normal must face +Z');
        }
      }
  const both = fixture([0, 1, 2], 1, 'blind-pocket', true),
    g = geometry(both);
  assert.match(g.orientation.issue, /both sides/);
  const stock = { w: 200, h: 200, t: 3, gap: 8, margin: 12, material: '6061 aluminum' },
    setup = {
      stock,
      qty: { plate: 1 },
      placed: [{ id: 'copy', part: 'plate', x: 20, y: 20, rot: 0, sheet: 1 }],
    };
  assert(camReadiness(setup, [both], [], false).some((i) => /both sides/.test(i.message)));
  assert(problems(setup, [both]).some((i) => /both sides/.test(i)));
  const through = fixture([0, 1, 2], 1, 'through');
  assert.equal(geometry(through).orientation.side, 0);
  assert.equal(geometry(through).sign, 1);
  console.log(
    'PASS: 36 feature-side/axis fixtures and 180 rotations preserve upward blind/counterbore/countersink features without mirroring; two-sided features blocked by client and server; through plates unchanged.',
  );
});
