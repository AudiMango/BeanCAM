// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  refineQuad,
  calibrate,
  topView,
  applyH,
  drawnOutline,
  frameSheet,
} from '../src/lib/photo-trace';
import { validUsedSheet } from '../src/lib/used-sheet';
import { renderPhoto, cameraOver, cameraTilted, remnant, BLOCK } from './support/synthetic-photo';

/** Where a point on the sheet (mm, y up) appears in the photo. */
const project = (camera, [x, y]) => {
  const w = camera[6] * x + camera[7] * y + camera[8];
  return [
    (camera[0] * x + camera[1] * y + camera[2]) / w,
    (camera[3] * x + camera[4] * y + camera[5]) / w,
  ];
};
/** The corners a person would click for one reference: a few pixels off the true ones. */
function clicked(camera, [bx, by, angle], [w, h] = [BLOCK, BLOCK], miss = 3) {
  const t = (angle * Math.PI) / 180;
  return [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ].map(([lx, ly], i) => {
    const p = project(camera, [
      bx + lx * Math.cos(t) - ly * Math.sin(t),
      by + lx * Math.sin(t) + ly * Math.cos(t),
    ]);
    return [Math.round(p[0]) + (i % 2 ? miss : -miss), Math.round(p[1]) + (i < 2 ? -miss : miss)];
  });
}
/** Reference corners in click order (sorted round their centre, as the screen does). */
const sorted = (q) => {
  const cx = q.reduce((s, p) => s + p[0], 0) / 4,
    cy = q.reduce((s, p) => s + p[1], 0) / 4;
  return [...q].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
};
/** Clicks exactly on the sheet's true corners, turned into top-view mm (y up). */
const drawn = (camera, calibration, ring) =>
  ring.map((p) => {
    const m = applyH(calibration.homography, project(camera, p));
    return [m[0], -m[1]];
  });
const area = (r) =>
  Math.abs(
    r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0),
  ) / 2;

function measure(camera, scene = remnant, size = [BLOCK, BLOCK], width = 1600, height = 1200) {
  const photo = renderPhoto(scene, camera, width, height, 4);
  const references = scene.blocks.map((b) =>
    refineQuad(photo, sorted(clicked(camera, b, size)), true),
  );
  const calibration = calibrate(photo, references, size[0], size[1]);
  const outline = drawnOutline(
    drawn(camera, calibration, scene.outline),
    scene.holes.slice(0, 1).map((h) => drawn(camera, calibration, h)),
  );
  // Bottom: the 500 mm side. Left: the 380 mm side.
  const bottom = outline.edges.find((e) => Math.abs(e.length - 500) < 15),
    left = outline.edges.find((e) => Math.abs(e.length - 380) < 15);
  return {
    photo,
    calibration,
    outline,
    framed: bottom && frameSheet(outline, bottom, left || null),
  };
}

test('photo trace: several references correct a tilted photo; a drawn area measures within 1.5 mm', () => {
  const camera = cameraOver(250, 190, 2.15, 1600, 1200, 17, 0.00012, -0.00018);
  const { calibration, framed: f } = measure(camera);
  assert.equal(calibration.flat, false);
  assert(calibration.fitError < 0.3, `references disagree by ${calibration.fitError} mm`);
  assert(Math.abs(f.w - 500) < 1.5 && Math.abs(f.h - 380) < 1.5, `${f.w} × ${f.h}`);
  assert(Math.abs(f.corner - 90) < 0.3, `corner ${f.corner}`);
  assert(Math.abs(area(f.outline) - area(remnant.outline)) / area(remnant.outline) < 0.005);
  // The inner corner of the L and the drawn cutout are where they should be.
  assert(
    f.outline.some((p) => Math.hypot(p[0] - 260, p[1] - 180) < 1.5),
    JSON.stringify(f.outline),
  );
  for (const [x, y] of remnant.holes[0])
    assert(f.holes[0].some((p) => Math.hypot(p[0] - x, p[1] - y) < 1.5));
  validUsedSheet({ outline: f.outline, holes: f.holes, allowance: 3 });
});

test('photo trace: one small reference sets the scale only and says tilt was not corrected', () => {
  const scene = { ...remnant, blocks: [remnant.blocks[0]] };
  const { calibration, framed: f } = measure(
    cameraOver(250, 190, 2.3, 1600, 1200, -8, 0, 0),
    scene,
  );
  assert.equal(calibration.flat, true);
  assert(Math.abs(f.w - 500) < 3 && Math.abs(f.h - 380) < 3, `${f.w} × ${f.h}`);
});

test('photo trace: clicked reference corners are moved onto the real edges', () => {
  const camera = cameraOver(250, 190, 2.3, 1600, 1200, 0, 0, 0);
  const photo = renderPhoto({ ...remnant, blocks: [remnant.blocks[0]] }, camera, 1600, 1200, 4);
  const truth = sorted(clicked(camera, remnant.blocks[0], [BLOCK, BLOCK], 0));
  const refined = refineQuad(
    photo,
    sorted(clicked(camera, remnant.blocks[0], [BLOCK, BLOCK], 5)),
    true,
  );
  refined.forEach((p, i) =>
    assert(Math.hypot(p[0] - truth[i][0], p[1] - truth[i][1]) < 1.2, `${p} vs ${truth[i]}`),
  );
});

test('photo trace: the photo is never mirrored', () => {
  // The L's missing corner stays at the upper right in machine coordinates, whatever the camera angle.
  for (const rotation of [0, 90, 200]) {
    const { framed: f } = measure(
      cameraOver(250, 190, 1.4, 1000, 1000, rotation, 0.0001, 0.0001),
      remnant,
      [BLOCK, BLOCK],
      1000,
      1000,
    );
    const inside = (x, y) => {
      let c = false;
      const r = f.outline;
      for (let i = 0, j = r.length - 1; i < r.length; j = i++)
        if (
          r[i][1] > y !== r[j][1] > y &&
          x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]
        )
          c = !c;
      return c;
    };
    assert(inside(100, 300) && !inside(400, 300) && inside(400, 100), `rotation ${rotation}`);
  }
});

test('photo trace: a rectangular reference of known size works, whichever way it lies', () => {
  // Two card-sized rectangles (85.6 × 54 mm), one turned a quarter turn from the other.
  const scene = {
    ...remnant,
    blockSize: [85.6, 54],
    blocks: [
      [160, 20, 5],
      [120, 220, 95],
    ],
  };
  const { calibration, framed: f } = measure(
    cameraOver(250, 190, 2.15, 1600, 1200, 17, 0.00012, -0.00018),
    scene,
    [85.6, 54],
  );
  assert(calibration.fitError < 0.3, `fit ${calibration.fitError}`);
  assert(Math.abs(f.w - 500) < 1.5 && Math.abs(f.h - 380) < 1.5, `${f.w} × ${f.h}`);
});

test('photo trace: the top view is the photo seen from straight above at a known scale', () => {
  const camera = cameraOver(250, 190, 2.15, 1600, 1200, 17, 0.00012, -0.00018);
  const { photo, calibration } = measure(camera);
  const view = topView(photo, calibration);
  // A sheet corner lands on sheet-coloured pixels just inside it and bench-coloured just outside.
  const at = (p) => {
    const m = applyH(calibration.homography, project(camera, p)),
      i = Math.floor((m[0] - view.x0) * view.pxPerMm),
      j = Math.floor((m[1] - view.y0) * view.pxPerMm);
    return view.data[(j * view.width + i) * 4];
  };
  assert(Math.abs(at([200, 150]) - remnant.sheet[0]) < 12);
  assert(Math.abs(at([400, 300]) - remnant.bench[0]) < 12);
  assert(Math.abs(at([100, 100]) - remnant.bench[0]) < 12); // inside the square cutout
});

test('photo trace: without a reference, or with too few corners, there is a plain reason', () => {
  assert.throws(() => calibrate({ width: 800, height: 600 }, [], BLOCK), /No reference/);
  assert.throws(
    () =>
      drawnOutline([
        [0, 0],
        [1, 1],
      ]),
    /three corners/,
  );
});

test('photo trace: an area drawn by hand becomes the sheet, with its sides as pickable edges', () => {
  // The area in top-view mm (y up), turned 20 degrees; one drawn cutout.
  const turn = (p) => [
    p[0] * Math.cos(0.35) - p[1] * Math.sin(0.35) + 40,
    p[0] * Math.sin(0.35) + p[1] * Math.cos(0.35) - 900,
  ];
  const shape = [
    [0, 0],
    [0, 300],
    [200, 300],
    [200, 420],
    [320, 420],
    [320, 0],
  ].map(turn);
  const cutout = [
    [50, 50],
    [50, 90],
    [120, 90],
    [120, 50],
  ].map(turn);
  const o = drawnOutline(shape, [cutout]);
  assert.equal(o.edges.length, 6);
  assert(Math.abs(o.edges[0].length - 420) < 1e-9);
  const bottom = o.edges.find((e) => Math.abs(e.length - 320) < 1e-9),
    left = o.edges.find((e) => Math.abs(e.length - 300) < 1e-9);
  const f = frameSheet(o, bottom, left);
  assert(Math.abs(f.w - 320) < 0.02 && Math.abs(f.h - 420) < 0.02, `${f.w} × ${f.h}`);
  assert(Math.abs(f.corner - 90) < 1e-6);
  assert(f.outline.some((p) => Math.hypot(p[0], p[1]) < 0.02));
  assert(f.holes[0].some((p) => Math.hypot(p[0] - 50, p[1] - 50) < 0.02));
  validUsedSheet({ outline: f.outline, holes: f.holes, allowance: 3 });
});

test('photo trace: marking square corners corrects the tilt that one small reference cannot', () => {
  // Camera tilted about 9° and 6°; one 50 mm reference on a 500 × 380 mm sheet.
  const camera = cameraTilted(250, 190, 2.0, 1600, 1200, 12, 0.16, -0.1);
  const scene = { ...remnant, blocks: [remnant.blocks[0]] };
  const photo = renderPhoto(scene, camera, 1600, 1200, 4);
  const reference = refineQuad(photo, sorted(clicked(camera, scene.blocks[0])), true);
  const corner = (i) => {
    const n = remnant.outline.length;
    return [remnant.outline[i], remnant.outline[(i + n - 1) % n], remnant.outline[(i + 1) % n]].map(
      (p) => project(camera, p),
    );
  };
  const measureWith = (squares) => {
    const calibration = calibrate(photo, [reference], BLOCK, BLOCK, squares);
    const o = drawnOutline(drawn(camera, calibration, remnant.outline));
    const longest = [...o.edges].sort((a, b) => b.length - a.length);
    return {
      calibration,
      lengths: longest.map((e) => e.length),
      f: frameSheet(o, longest[0], longest[1]),
    };
  };
  const before = measureWith([]);
  assert.equal(before.calibration.flat, true);
  // Uncorrected, the sheet is visibly out of square and out of size.
  assert(
    Math.abs(before.f.corner - 90) > 1.5 || Math.abs(before.lengths[0] - 500) > 8,
    JSON.stringify(before.lengths),
  );
  // The two bottom corners (0,0) and (500,0) are square.
  const after = measureWith([corner(0), corner(1)]);
  assert.equal(after.calibration.flat, false);
  assert.equal(after.calibration.squared, 2);
  assert(Math.abs(after.f.corner - 90) < 0.3, `corner ${after.f.corner}`);
  // The inner corner of the L was not marked, so it checks the correction independently.
  const o = drawn(camera, after.calibration, remnant.outline),
    angleAt = (i) => {
      const a = o[i],
        p = o[i - 1],
        q = o[i + 1];
      return (
        (Math.acos(
          ((p[0] - a[0]) * (q[0] - a[0]) + (p[1] - a[1]) * (q[1] - a[1])) /
            (Math.hypot(p[0] - a[0], p[1] - a[1]) * Math.hypot(q[0] - a[0], q[1] - a[1])),
        ) *
          180) /
        Math.PI
      );
    };
  assert(Math.abs(angleAt(3) - 90) < 1, `inner corner ${angleAt(3)}`);
  assert(
    Math.abs(after.lengths[0] - 500) < 6 && Math.abs(after.lengths[1] - 380) < 6,
    JSON.stringify(after.lengths),
  );
  // One marked corner alone still helps and never makes the fit fail.
  const one = measureWith([corner(0)]);
  assert(Math.abs(one.f.corner - 90) < Math.abs(before.f.corner - 90) + 0.01);
});
