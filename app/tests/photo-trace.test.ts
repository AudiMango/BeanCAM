// @ts-nocheck
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findBlocks,
  calibrate,
  topView,
  findSheet,
  traceOutline,
  frameSheet,
} from '../src/lib/photo-trace';
import { validUsedSheet } from '../src/lib/used-sheet';
import { renderPhoto, cameraOver, remnant, BLOCK } from './support/synthetic-photo';

const area = (r) =>
  Math.abs(
    r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0),
  ) / 2;
/** Area centroid (vertices are unevenly spaced after simplification). */
const centre = (r) => {
  let a = 0,
    x = 0,
    y = 0;
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length],
      c = p[0] * q[1] - q[0] * p[1];
    a += c;
    x += (p[0] + q[0]) * c;
    y += (p[1] + q[1]) * c;
  });
  return [x / (3 * a), y / (3 * a)];
};

function trace(camera, width = 1600, height = 1200, noise = 4, scene = remnant) {
  const photo = renderPhoto(scene, camera, width, height, noise);
  const blocks = findBlocks(photo);
  const calibration = calibrate(photo, blocks, BLOCK);
  const view = topView(photo, calibration);
  const sheet = findSheet(view, calibration.blocks);
  const outline = traceOutline(sheet, view);
  return { photo, blocks, calibration, view, sheet, outline };
}
/** The traced sheet in machine coordinates, using its long bottom edge and its left edge. */
function framed(outline) {
  const bottom = outline.edges[0];
  const first = frameSheet(outline, bottom, null);
  // The left edge is the long edge most nearly square to the bottom one, furthest left.
  const candidates = outline.edges
    .filter((e) => e !== bottom)
    .map((e) => ({ e, f: frameSheet(outline, bottom, e) }));
  const left = candidates
    .filter((c) => Math.abs(c.f.corner - 90) < 3)
    .sort((a, b) => b.f.w - a.f.w)[0];
  return left ? left.f : first;
}

test('photo trace: a tilted, rotated photo gives the sheet and its old cutouts within 1.5 mm', () => {
  const camera = cameraOver(250, 190, 2.15, 1600, 1200, 17, 0.00012, -0.00018);
  const { blocks, calibration, sheet, outline } = trace(camera);
  assert.equal(blocks.length, 3);
  assert(calibration.fitError < 0.3, `blocks disagree by ${calibration.fitError} mm`);
  assert.equal(outline.holes.length, 2);
  // The 500 mm bottom edge is the longest straight edge. Corners are traced up to 7 mm round, so
  // the straight part is a little shorter than the side.
  assert(Math.abs(outline.edges[0].length - 500) < 20, `bottom edge ${outline.edges[0].length}`);
  const f = framed(outline);
  assert(Math.abs(f.corner - 90) < 0.4, `corner ${f.corner}`);
  assert(Math.abs(f.w - 500) < 1.5, `width ${f.w}`);
  assert(Math.abs(f.h - 380) < 1.5, `height ${f.h}`);
  assert(Math.abs(area(f.outline) - area(remnant.outline)) / area(remnant.outline) < 0.01);
  // Old cutouts land where they are, at their size.
  const square = f.holes.find((r) => Math.abs(area(r) - 80 * 70) < 300),
    round = f.holes.find((r) => Math.abs(area(r) - Math.PI * 900) < 200);
  assert(square && round, JSON.stringify(f.holes.map(area)));
  assert(Math.hypot(centre(round)[0] - 380, centre(round)[1] - 90) < 1.5, String(centre(round)));
  const xs = square.map((p) => p[0]),
    ys = square.map((p) => p[1]);
  for (const [got, want] of [
    [Math.min(...xs), 60],
    [Math.max(...xs), 140],
    [Math.min(...ys), 60],
    [Math.max(...ys), 130],
  ])
    assert(Math.abs(got - want) < 1.5, `square cutout edge ${got} vs ${want}`);
  // The result is storable as a used sheet.
  validUsedSheet({ outline: f.outline, holes: f.holes, allowance: 3 });
  // The inner corner of the L is where it should be.
  assert(
    f.outline.some((p) => Math.hypot(p[0] - 260, p[1] - 180) < 2),
    JSON.stringify(f.outline),
  );
});

test('photo trace: one block alone still sets the scale', () => {
  const scene = { ...remnant, blocks: [remnant.blocks[0]] };
  const camera = cameraOver(250, 190, 2.3, 1600, 1200, -8, 0, 0);
  const { blocks, outline } = trace(camera, 1600, 1200, 3, scene);
  assert.equal(blocks.length, 1);
  const f = framed(outline);
  assert(Math.abs(f.w - 500) < 3 && Math.abs(f.h - 380) < 3, `${f.w} × ${f.h}`);
});

test('photo trace: the photo is never mirrored', () => {
  // The L's missing corner is at the upper right in machine coordinates, whatever the camera angle.
  for (const rotation of [0, 90, 200]) {
    const { outline } = trace(
      cameraOver(250, 190, 1.4, 1000, 1000, rotation, 0.0001, 0.0001),
      1000,
      1000,
      2,
    );
    const f = framed(outline);
    // Rotations other than the bottom edge's are excluded by the frame; a mirror would move the notch.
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

test('photo trace: painted corrections override the colour guess', () => {
  const camera = cameraOver(250, 190, 1.4, 1000, 800, 0, 0, 0);
  const photo = renderPhoto(remnant, camera, 1000, 800, 2);
  const calibration = calibrate(photo, findBlocks(photo), BLOCK);
  const view = topView(photo, calibration);
  const before = traceOutline(findSheet(view, calibration.blocks), view);
  // Paint the whole round cutout as sheet.
  const paint = new Uint8Array(view.width * view.height);
  const hole = before.holes.find((r) => Math.abs(area(r) - Math.PI * 900) < 250);
  const [hx, hy] = centre(hole);
  for (let j = 0; j < view.height; j++)
    for (let i = 0; i < view.width; i++) {
      const x = view.x0 + (i + 0.5) / view.pxPerMm,
        y = -(view.y0 + (j + 0.5) / view.pxPerMm);
      if (Math.hypot(x - hx, y - hy) < 36) paint[j * view.width + i] = 1;
    }
  const after = traceOutline(findSheet(view, calibration.blocks, { paint }), view);
  assert.equal(before.holes.length, 2);
  assert.equal(after.holes.length, 1);
});

test('photo trace: a photo without blocks is refused with a reason', () => {
  const scene = { ...remnant, blocks: [] };
  const photo = renderPhoto(scene, cameraOver(250, 190, 1.2, 800, 600), 800, 600, 2);
  assert.equal(findBlocks(photo).length, 0);
  assert.throws(() => calibrate(photo, [], BLOCK), /No reference block/);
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
  const photo = renderPhoto(
    scene,
    cameraOver(250, 190, 2.15, 1600, 1200, 17, 0.00012, -0.00018),
    1600,
    1200,
    4,
  );
  const blocks = findBlocks(photo);
  assert.equal(blocks.length, 2);
  const calibration = calibrate(photo, blocks, 54, 85.6);
  assert(calibration.fitError < 0.3, `fit ${calibration.fitError}`);
  const view = topView(photo, calibration);
  const outline = traceOutline(findSheet(view, calibration.blocks), view);
  const f = framed(outline);
  assert(Math.abs(f.w - 500) < 1.5 && Math.abs(f.h - 380) < 1.5, `${f.w} × ${f.h}`);
});
