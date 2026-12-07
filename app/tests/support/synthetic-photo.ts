// @ts-nocheck
/** Renders a made-up photo of a sheet lying on a bench, seen through a tilted camera, so the
 * tracing can be compared with dimensions that are known exactly. All sizes are in mm. */
export const BLOCK = 50;
const inRing = (r, x, y) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (
      r[i][1] > y !== r[j][1] > y &&
      x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]
    )
      c = !c;
  return c;
};
/** scene: { outline, holes, blocks: [[x, y, angleDeg]], sheet: rgb, bench: rgb }.
 * camera: plane mm -> photo px homography (row-major 3×3). */
export function renderPhoto(scene, camera, width, height, noise = 0) {
  const [a, b, c, d, e, f, g, h, i] = camera,
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g),
    inv = [
      e * i - f * h,
      c * h - b * i,
      b * f - c * e,
      f * g - d * i,
      a * i - c * g,
      c * d - a * f,
      d * h - e * g,
      b * g - a * h,
      a * e - b * d,
    ].map((v) => v / det);
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 12345;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 2;
  const colour = (px, py) => {
    const w = inv[6] * px + inv[7] * py + inv[8],
      x = (inv[0] * px + inv[1] * py + inv[2]) / w,
      y = (inv[3] * px + inv[4] * py + inv[5]) / w;
    const [bw, bh] = scene.blockSize || [BLOCK, BLOCK];
    for (const [bx, by, angle] of scene.blocks) {
      const t = (-angle * Math.PI) / 180,
        lx = (x - bx) * Math.cos(t) - (y - by) * Math.sin(t),
        ly = (x - bx) * Math.sin(t) + (y - by) * Math.cos(t);
      if (lx >= 0 && ly >= 0 && lx <= bw && ly <= bh) return [215, 40, 150];
      // White paper left around the printed square.
      if (lx >= -4 && ly >= -4 && lx <= bw + 4 && ly <= bh + 4) return [240, 240, 236];
    }
    if (inRing(scene.outline, x, y) && !scene.holes.some((r) => inRing(r, x, y)))
      return scene.sheet;
    return scene.bench;
  };
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const sum = [0, 0, 0];
      for (const [ox, oy] of [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ]) {
        const v = colour(x + ox, y + oy);
        for (let k = 0; k < 3; k++) sum[k] += v[k] / 4;
      }
      const n = noise * random(),
        o = (y * width + x) * 4;
      for (let k = 0; k < 3; k++) data[o + k] = sum[k] + n;
      data[o + 3] = 255;
    }
  return { width, height, data };
}
/** A camera looking down at the plane point (cx, cy), `scale` px per mm there, rotated and
 * tilted (tiltX/tiltY are the perspective terms, per mm). Photo y runs down; plane y runs up. */
export function cameraOver(cx, cy, scale, width, height, rotationDeg = 0, tiltX = 0, tiltY = 0) {
  const r = (rotationDeg * Math.PI) / 180,
    co = Math.cos(r) * scale,
    si = Math.sin(r) * scale;
  // Affine part (with the y flip), then perspective about the centre.
  const affine = [co, si, -co * cx - si * cy, si, -co, -si * cx + co * cy, 0, 0, 1];
  const persp = [1, 0, 0, 0, 1, 0, tiltX / scale, tiltY / scale, 1];
  const m = (p, q) => {
    const out = new Array(9).fill(0);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++)
        for (let k = 0; k < 3; k++) out[i * 3 + j] += p[i * 3 + k] * q[k * 3 + j];
    return out;
  };
  return m([1, 0, width / 2, 0, 1, height / 2, 0, 0, 1], m(persp, affine));
}
/** An L-shaped remnant with one square and one round old cutout, and three blocks on it. */
export const remnant = {
  outline: [
    [0, 0],
    [500, 0],
    [500, 180],
    [260, 180],
    [260, 380],
    [0, 380],
  ],
  holes: [
    [
      [60, 60],
      [140, 60],
      [140, 130],
      [60, 130],
    ],
    Array.from({ length: 40 }, (_, i) => [
      380 + 30 * Math.cos((i * Math.PI) / 20),
      90 + 30 * Math.sin((i * Math.PI) / 20),
    ]),
  ],
  blocks: [
    [180, 40, 10],
    [60, 280, -20],
    [280, 60, 35],
  ],
  sheet: [168, 172, 178],
  bench: [112, 82, 52],
};

/** A real pinhole camera: `cameraOver` with no perspective, then the camera turned by `a` rad
 * about the photo's horizontal axis and `b` about its vertical one. `f` is the focal length in
 * units of half the photo's longer side. */
export function cameraTilted(cx, cy, scale, width, height, rotationDeg, a, b, f = 1.3) {
  const flat = cameraOver(cx, cy, scale, width, height, rotationDeg, 0, 0),
    u = Math.max(width, height) / 2,
    ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b),
    // K · Rx(a)·Ry(b) · K⁻¹ in centred coordinates scaled by u.
    r = [cb, 0, sb * f, sa * sb, ca, -sa * cb * f, (-ca * sb) / f, sa / f, ca * cb],
    m = (p, q) => {
      const out = new Array(9).fill(0);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) out[i * 3 + j] += p[i * 3 + k] * q[k * 3 + j];
      return out;
    };
  return m([u, 0, width / 2, 0, u, height / 2, 0, 0, 1], m(r, m([1 / u, 0, -width / (2 * u), 0, 1 / u, -height / (2 * u), 0, 0, 1], flat)));
}
