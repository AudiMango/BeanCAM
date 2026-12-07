/** Traces a partly used sheet from one photo. Printed square blocks of a known size, lying on
 * the sheet, give the scale and correct the camera tilt; the sheet is then separated from the
 * background by colour and its outline and old cutouts are traced in mm.
 *
 * Everything here is plain arithmetic on pixel arrays so it runs in the browser and in tests.
 * It does not correct lens distortion, and it measures the plane the blocks lie on. */

export type Photo = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };
export type Pt = [number, number];
export type Quad = [Pt, Pt, Pt, Pt];
/** Row-major 3×3 mapping photo pixels to the sheet plane in mm (y down, like the photo). */
export type Homography = number[];

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---------------------------------------------------------------------------------------------
// Reference blocks

/** How strongly a pixel looks like the printed magenta: high red and blue, low green. */
function magenta(d: Photo['data'], i: number) {
  return Math.min(d[i], d[i + 2]) - d[i + 1];
}
function sampleMagenta(p: Photo, x: number, y: number) {
  const x0 = Math.max(0, Math.min(p.width - 2, Math.floor(x))),
    y0 = Math.max(0, Math.min(p.height - 2, Math.floor(y))),
    fx = Math.max(0, Math.min(1, x - x0)),
    fy = Math.max(0, Math.min(1, y - y0)),
    i = (y0 * p.width + x0) * 4,
    row = p.width * 4;
  return (
    magenta(p.data, i) * (1 - fx) * (1 - fy) +
    magenta(p.data, i + 4) * fx * (1 - fy) +
    magenta(p.data, i + row) * (1 - fx) * fy +
    magenta(p.data, i + row + 4) * fx * fy
  );
}
/** Total-least-squares line through points: a point on it and its unit direction. */
function fitLine(points: Pt[]): { p: Pt; d: Pt } {
  let cx = 0,
    cy = 0;
  for (const [x, y] of points) {
    cx += x;
    cy += y;
  }
  cx /= points.length;
  cy /= points.length;
  let sxx = 0,
    sxy = 0,
    syy = 0;
  for (const [x, y] of points) {
    sxx += (x - cx) * (x - cx);
    sxy += (x - cx) * (y - cy);
    syy += (y - cy) * (y - cy);
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: [cx, cy], d: [Math.cos(angle), Math.sin(angle)] };
}
function intersect(a: { p: Pt; d: Pt }, b: { p: Pt; d: Pt }): Pt | null {
  const det = a.d[0] * b.d[1] - a.d[1] * b.d[0];
  if (Math.abs(det) < 1e-9) return null;
  const t = ((b.p[0] - a.p[0]) * b.d[1] - (b.p[1] - a.p[1]) * b.d[0]) / det;
  return [a.p[0] + a.d[0] * t, a.p[1] + a.d[1] * t];
}
const quadArea = (q: Pt[]) =>
  Math.abs(
    q.reduce((s, p, i) => s + p[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * p[1], 0),
  ) / 2;

/** Moves a quad's sides onto the block's real edge (half-way between the block's colour and its
 * surroundings), to a fraction of a pixel, and returns the new corners. */
export function refineQuad(photo: Photo, quad: Quad): Quad {
  const cx = (quad[0][0] + quad[1][0] + quad[2][0] + quad[3][0]) / 4,
    cy = (quad[0][1] + quad[1][1] + quad[2][1] + quad[3][1]) / 4;
  const lines: ({ p: Pt; d: Pt } | null)[] = [];
  for (let s = 0; s < 4; s++) {
    const a = quad[s],
      b = quad[(s + 1) % 4],
      len = dist(a, b);
    if (len < 8) return quad;
    let nx = (b[1] - a[1]) / len,
      ny = -(b[0] - a[0]) / len;
    if ((a[0] - cx) * nx + (a[1] - cy) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const reach = Math.max(2, Math.min(5, len / 5)),
      count = Math.max(8, Math.round(len / 2)),
      found: Pt[] = [];
    for (let k = 0; k < count; k++) {
      const f = 0.12 + (0.76 * (k + 0.5)) / count,
        px = a[0] + (b[0] - a[0]) * f,
        py = a[1] + (b[1] - a[1]) * f;
      const inside = sampleMagenta(photo, px - nx * reach, py - ny * reach),
        outside = sampleMagenta(photo, px + nx * reach, py + ny * reach);
      if (inside - outside < 15) continue;
      const half = (inside + outside) / 2;
      let before = inside;
      for (let d = -reach + 0.5; d <= reach; d += 0.5) {
        const value = sampleMagenta(photo, px + nx * d, py + ny * d);
        if (value <= half) {
          const t = d - 0.5 + (0.5 * (before - half)) / Math.max(1e-6, before - value);
          found.push([px + nx * t, py + ny * t]);
          break;
        }
        before = value;
      }
    }
    if (found.length < 4) {
      lines.push(null);
      continue;
    }
    let line = fitLine(found);
    const off = (p: Pt) =>
      Math.abs((p[0] - line.p[0]) * line.d[1] - (p[1] - line.p[1]) * line.d[0]);
    const kept = found.filter((p) => off(p) < 1.5);
    if (kept.length >= 4) line = fitLine(kept);
    lines.push(line);
  }
  return quad.map((corner, i) => {
    const a = lines[(i + 3) % 4],
      b = lines[i];
    const p = a && b ? intersect(a, b) : null;
    return p && dist(p, corner) < 6 ? p : corner;
  }) as Quad;
}

/** Finds the printed blocks in a photo. Corners are returned clockwise as seen in the photo. */
export function findBlocks(photo: Photo): Quad[] {
  const { width: w, height: h, data } = photo,
    histogram = new Uint32Array(256);
  for (let i = 0; i < w * h; i++) {
    const m = magenta(data, i * 4);
    if (m > 0) histogram[m]++;
  }
  let peak = 0;
  for (let v = 255; v > 0; v--)
    if (histogram[v] >= 40) {
      peak = v;
      break;
    }
  const threshold = Math.max(25, peak * 0.4);
  const seen = new Uint8Array(w * h),
    stack = new Int32Array(w * h),
    is = (i: number) => magenta(data, i * 4) > threshold;
  const quads: Quad[] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !is(start)) continue;
    let top = 0,
      area = 0,
      sx = 0,
      sy = 0;
    const edge: Pt[] = [];
    stack[top++] = start;
    seen[start] = 1;
    while (top) {
      const i = stack[--top],
        x = i % w,
        y = (i - x) / w;
      area++;
      sx += x;
      sy += y;
      let border = false;
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) {
          border = true;
          continue;
        }
        const n = ny * w + nx;
        if (!is(n)) border = true;
        else if (!seen[n]) {
          seen[n] = 1;
          stack[top++] = n;
        }
      }
      if (border) edge.push([x, y]);
    }
    if (area < 120 || edge.length < 16) continue;
    const centre: Pt = [sx / area, sy / area];
    const farthest = (from: Pt) =>
      edge.reduce((best, p) => (dist(p, from) > dist(best, from) ? p : best));
    const c1 = farthest(centre),
      c2 = farthest(c1),
      span = dist(c1, c2);
    const side = (p: Pt) =>
      ((c2[0] - c1[0]) * (p[1] - c1[1]) - (c2[1] - c1[1]) * (p[0] - c1[0])) / span;
    let c3 = edge[0],
      c4 = edge[0];
    for (const p of edge) {
      if (side(p) > side(c3)) c3 = p;
      if (side(p) < side(c4)) c4 = p;
    }
    if (side(c3) < span * 0.15 || side(c4) > -span * 0.15) continue;
    const corners = [c1, c2, c3, c4].sort(
      (a, b) =>
        Math.atan2(a[1] - centre[1], a[0] - centre[0]) -
        Math.atan2(b[1] - centre[1], b[0] - centre[0]),
    ) as Quad;
    const sides = corners.map((c, i) => dist(c, corners[(i + 1) % 4]));
    if (Math.min(...sides) < 10 || Math.max(...sides) > 3 * Math.min(...sides)) continue;
    const fill = area / quadArea(corners);
    if (fill < 0.8 || fill > 1.2) continue;
    quads.push(refineQuad(photo, corners));
  }
  return quads;
}

// ---------------------------------------------------------------------------------------------
// Camera tilt and scale

function solve(a: number[][], b: number[]): number[] | null {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r;
    if (Math.abs(a[pivot][c]) < 1e-12) return null;
    [a[c], a[pivot]] = [a[pivot], a[c]];
    [b[c], b[pivot]] = [b[pivot], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = a[r][c] / a[c][c];
      for (let k = c; k < n; k++) a[r][k] -= f * a[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= a[r][k] * x[k];
    x[r] = s / a[r][r];
  }
  return x;
}
export function applyH(h: Homography, p: Pt): Pt {
  const d = h[6] * p[0] + h[7] * p[1] + h[8];
  return [(h[0] * p[0] + h[1] * p[1] + h[2]) / d, (h[3] * p[0] + h[4] * p[1] + h[5]) / d];
}
function multiply(a: number[], b: number[]) {
  const r = new Array(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
}
export function invertH(m: Homography): Homography {
  const [a, b, c, d, e, f, g, h, i] = m,
    det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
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
}
function fourPoint(from: Pt[], to: Pt[]): Homography | null {
  const a: number[][] = [],
    b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i],
      [u, v] = to[i];
    a.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    a.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  const s = solve(a, b);
  return s && [...s, 1];
}

export type Calibration = {
  homography: Homography;
  /** The blocks in plane mm, same corner order as given. */
  blocks: Quad[];
  /** How far the blocks' sides and diagonals are from a true square, RMS in mm. */
  fitError: number;
};

/** Finds the mapping from photo pixels to mm on the sheet from one or more flat rectangles of
 * the same known size (`size` × `other`; square when `other` is left out). The largest fixes the
 * scale and tilt; with more, every side and diagonal is fitted together, which steadies the tilt
 * correction across the whole sheet. Each rectangle's longer side in the photo is taken as its
 * longer real side. */
export function calibrate(
  photo: { width: number; height: number },
  blocks: Quad[],
  size: number,
  other = size,
): Calibration {
  if (!blocks.length) throw Error('No reference block was found in the photo.');
  if (!(size > 0 && other > 0)) throw Error('Enter the size of the reference block.');
  const long = Math.max(size, other),
    short = Math.min(size, other);
  /** Real lengths of a quad's first and second sides. */
  const sides = (q: Quad): [number, number] =>
    dist(q[0], q[1]) + dist(q[2], q[3]) >= dist(q[1], q[2]) + dist(q[3], q[0])
      ? [long, short]
      : [short, long];
  // Work in centred, scaled photo coordinates so the fit is well conditioned.
  const cx = photo.width / 2,
    cy = photo.height / 2,
    unit = Math.max(photo.width, photo.height) / 2,
    norm = (p: Pt): Pt => [(p[0] - cx) / unit, (p[1] - cy) / unit],
    quads = blocks.map((q) => q.map(norm) as Quad);
  const largest = quads.reduce((a, b) => (quadArea(b) > quadArea(a) ? b : a));
  const [a0, b0] = sides(largest);
  const first = fourPoint(largest, [
    [0, 0],
    [a0, 0],
    [a0, b0],
    [0, b0],
  ]);
  if (!first) throw Error('A reference block could not be measured. Retake the photo.');
  const residuals = (h: number[]) => {
    const r: number[] = [];
    for (const q of quads) {
      const p = q.map((c) => applyH([...h, 1], c));
      const [a, b] = sides(q),
        diagonal = Math.hypot(a, b);
      for (let i = 0; i < 4; i++) r.push(dist(p[i], p[(i + 1) % 4]) - (i % 2 ? b : a));
      r.push(dist(p[0], p[2]) - diagonal, dist(p[1], p[3]) - diagonal);
    }
    return r;
  };
  const cost = (r: number[]) => r.reduce((s, v) => s + v * v, 0);
  let h = first.slice(0, 8),
    r = residuals(h),
    lambda = 1e-3;
  for (let iteration = 0; iteration < 80 && quads.length > 1; iteration++) {
    const jac: number[][] = [];
    for (let k = 0; k < 8; k++) {
      const step = 1e-6 * (Math.abs(h[k]) + 1e-3),
        moved = [...h];
      moved[k] += step;
      const rr = residuals(moved);
      jac.push(rr.map((v, i) => (v - r[i]) / step));
    }
    const jtj = jac.map((a) => jac.map((b) => a.reduce((s, v, i) => s + v * b[i], 0))),
      jtr = jac.map((a) => -a.reduce((s, v, i) => s + v * r[i], 0));
    let gain = 0;
    for (let attempt = 0; attempt < 8 && !gain; attempt++) {
      const delta = solve(
        jtj.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lambda) + 1e-12 : v))),
        [...jtr],
      );
      if (!delta) break;
      const next = h.map((v, i) => v + delta[i]),
        nr = residuals(next);
      if (cost(nr) < cost(r)) {
        gain = cost(r) - cost(nr);
        h = next;
        r = nr;
        lambda = Math.max(1e-9, lambda / 4);
      } else lambda *= 8;
    }
    if (gain < 1e-10) break;
  }
  // Back to photo pixels; then turn the plane so "right" in the photo stays right, and check the
  // result is not a mirror image.
  let full = multiply([...h, 1], [1 / unit, 0, -cx / unit, 0, 1 / unit, -cy / unit, 0, 0, 1]);
  if (full[6] * cx + full[7] * cy + full[8] < 0) full = full.map((v) => -v);
  const o = applyH(full, [cx, cy]),
    px = applyH(full, [cx + 1, cy]),
    py = applyH(full, [cx, cy + 1]);
  if ((px[0] - o[0]) * (py[1] - o[1]) - (px[1] - o[1]) * (py[0] - o[0]) <= 0)
    throw Error('The reference blocks could not be measured. Retake the photo.');
  const angle = -Math.atan2(px[1] - o[1], px[0] - o[0]),
    c = Math.cos(angle),
    s = Math.sin(angle);
  full = multiply([c, -s, 0, s, c, 0, 0, 0, 1], full);
  return {
    homography: full,
    blocks: blocks.map((q) => q.map((p) => applyH(full, p)) as Quad),
    fitError: Math.sqrt(cost(r) / r.length),
  };
}

// ---------------------------------------------------------------------------------------------
// Top-down view

export type TopView = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  /** 0 outside the photo, 2 near the photo's border (assumed background), 1 elsewhere. */
  valid: Uint8Array;
  pxPerMm: number;
  /** Plane mm (y down) of the top-left corner of pixel (0, 0). */
  x0: number;
  y0: number;
};

/** Redraws the photo as if taken from straight above, at a known scale. */
export function topView(photo: Photo, calibration: Calibration, maxSide = 1600): TopView {
  const h = calibration.homography,
    corners: Pt[] = [
      [0, 0],
      [photo.width, 0],
      [photo.width, photo.height],
      [0, photo.height],
    ];
  if (corners.some((p) => h[6] * p[0] + h[7] * p[1] + h[8] <= 1e-9))
    throw Error('The photo is too slanted. Take it from more directly above the sheet.');
  const mapped = corners.map((p) => applyH(h, p)),
    centre = calibration.blocks
      .flat()
      .reduce((s, p) => [s[0] + p[0], s[1] + p[1]] as Pt, [0, 0] as Pt),
    n = calibration.blocks.length * 4,
    limit = 3000;
  const x0 = Math.max(Math.min(...mapped.map((p) => p[0])), centre[0] / n - limit),
    y0 = Math.max(Math.min(...mapped.map((p) => p[1])), centre[1] / n - limit),
    x1 = Math.min(Math.max(...mapped.map((p) => p[0])), centre[0] / n + limit),
    y1 = Math.min(Math.max(...mapped.map((p) => p[1])), centre[1] / n + limit);
  if (!(x1 > x0 && y1 > y0)) throw Error('The photo could not be measured. Retake it.');
  // No finer than the photo itself resolves at the blocks.
  const detail = Math.sqrt(
      quadArea(calibration.blocks[0].map((p) => applyH(invertH(h), p))) /
        quadArea(calibration.blocks[0]),
    ),
    pxPerMm = Math.min(4, detail * 1.2, maxSide / Math.max(x1 - x0, y1 - y0)),
    width = Math.max(1, Math.round((x1 - x0) * pxPerMm)),
    height = Math.max(1, Math.round((y1 - y0) * pxPerMm));
  const inverse = invertH(h),
    data = new Uint8ClampedArray(width * height * 4),
    valid = new Uint8Array(width * height),
    band = 0.04 * Math.min(photo.width, photo.height),
    src = photo.data,
    row = photo.width * 4;
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const [sx, sy] = applyH(inverse, [x0 + (i + 0.5) / pxPerMm, y0 + (j + 0.5) / pxPerMm]),
        fx0 = Math.floor(sx - 0.5),
        fy0 = Math.floor(sy - 0.5);
      if (fx0 < 0 || fy0 < 0 || fx0 >= photo.width - 1 || fy0 >= photo.height - 1) continue;
      const fx = sx - 0.5 - fx0,
        fy = sy - 0.5 - fy0,
        s = (fy0 * photo.width + fx0) * 4,
        o = (j * width + i) * 4;
      for (let k = 0; k < 3; k++)
        data[o + k] =
          src[s + k] * (1 - fx) * (1 - fy) +
          src[s + 4 + k] * fx * (1 - fy) +
          src[s + row + k] * (1 - fx) * fy +
          src[s + row + 4 + k] * fx * fy;
      data[o + 3] = 255;
      valid[j * width + i] =
        sx < band || sy < band || sx > photo.width - band || sy > photo.height - band ? 2 : 1;
    }
  return { width, height, data, valid, pxPerMm, x0, y0 };
}

// ---------------------------------------------------------------------------------------------
// Sheet against background

function distanceToQuad(q: Quad, x: number, y: number) {
  let inside = true,
    best = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = q[i],
      b = q[(i + 1) % 4],
      dx = b[0] - a[0],
      dy = b[1] - a[1];
    if (dx * (y - a[1]) - dy * (x - a[0]) < 0) inside = false;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy));
  }
  return inside ? 0 : best;
}
type Cluster = { centre: number[]; share: number };
/** k-means on 3-value samples, started from spread-out samples; small clusters are dropped. */
function clusters(samples: number[], k: number): Cluster[] {
  const n = samples.length / 3;
  if (!n) return [];
  const at = (i: number) => [samples[i * 3], samples[i * 3 + 1], samples[i * 3 + 2]];
  const d2 = (a: number[], i: number) =>
    (a[0] - samples[i * 3]) ** 2 +
    (a[1] - samples[i * 3 + 1]) ** 2 +
    (a[2] - samples[i * 3 + 2]) ** 2;
  const centres = [at(Math.floor(n / 2))];
  while (centres.length < Math.min(k, n)) {
    let far = 0,
      farD = -1;
    for (let i = 0; i < n; i++) {
      const d = Math.min(...centres.map((c) => d2(c, i)));
      if (d > farD) {
        farD = d;
        far = i;
      }
    }
    centres.push(at(far));
  }
  let counts = centres.map(() => 0);
  for (let iteration = 0; iteration < 10; iteration++) {
    const sums = centres.map(() => [0, 0, 0]);
    counts = centres.map(() => 0);
    for (let i = 0; i < n; i++) {
      let best = 0;
      for (let c = 1; c < centres.length; c++)
        if (d2(centres[c], i) < d2(centres[best], i)) best = c;
      counts[best]++;
      for (let j = 0; j < 3; j++) sums[best][j] += samples[i * 3 + j];
    }
    centres.forEach((c, i) => {
      if (counts[i]) for (let j = 0; j < 3; j++) c[j] = sums[i][j] / counts[i];
    });
  }
  const all = centres.map((centre, i) => ({ centre, share: counts[i] / n })),
    kept = all.filter((c) => c.share >= 0.08);
  return kept.length ? kept : all;
}
/** Grows (any = true) or shrinks a 0/1 mask by a square of the given radius. */
function morph(mask: Uint8Array, w: number, h: number, radius: number, grow: boolean) {
  const pass = (
    src: Uint8Array,
    count: number,
    stride: number,
    lines: number,
    lineStride: number,
  ) => {
    const out = new Uint8Array(src.length),
      prefix = new Int32Array(count + 1);
    for (let l = 0; l < lines; l++) {
      const base = l * lineStride;
      for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + src[base + i * stride];
      for (let i = 0; i < count; i++) {
        const a = Math.max(0, i - radius),
          b = Math.min(count, i + radius + 1),
          sum = prefix[b] - prefix[a];
        out[base + i * stride] = grow ? (sum > 0 ? 1 : 0) : sum === b - a ? 1 : 0;
      }
    }
    return out;
  };
  return pass(pass(mask, w, 1, h, w), h, w, w, 1);
}

export type SheetMask = {
  /** 1 where the kept piece of sheet is. */
  mask: Uint8Array;
  /** A block lies on a different piece from the largest one: the sheet came out in parts. */
  split: boolean;
  /** The background near the photo's border looks like the sheet itself. */
  weak: boolean;
};

/** Separates the sheet from the background by colour. Sheet colours are learned from a band
 * around each block, background colours from the border of the photo. `balance` (-1 to 1)
 * shifts doubtful pixels towards background (negative) or sheet (positive). `paint` holds the
 * user's corrections per pixel: 1 sheet, 2 not sheet. */
export function findSheet(
  view: TopView,
  blocks: Quad[],
  options: { balance?: number; paint?: Uint8Array | null } = {},
): SheetMask {
  const { width: w, height: h, data, valid, pxPerMm, x0, y0 } = view,
    count = w * h,
    feature = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = data[i * 4],
      g = data[i * 4 + 1],
      b = data[i * 4 + 2];
    feature[i * 3] = 0.6 * (0.299 * r + 0.587 * g + 0.114 * b);
    feature[i * 3 + 1] = -0.169 * r - 0.331 * g + 0.5 * b;
    feature[i * 3 + 2] = 0.5 * r - 0.419 * g - 0.081 * b;
  }
  // Pixels close to a block (the block and its paper) count as sheet; the band beyond teaches
  // the sheet's colours.
  const near = new Uint8Array(count),
    sheetSamples: number[] = [],
    backgroundSamples: number[] = [];
  for (const q of blocks) {
    const reach = 24,
      i0 = Math.max(0, Math.floor((Math.min(...q.map((p) => p[0])) - reach - x0) * pxPerMm)),
      i1 = Math.min(w - 1, Math.ceil((Math.max(...q.map((p) => p[0])) + reach - x0) * pxPerMm)),
      j0 = Math.max(0, Math.floor((Math.min(...q.map((p) => p[1])) - reach - y0) * pxPerMm)),
      j1 = Math.min(h - 1, Math.ceil((Math.max(...q.map((p) => p[1])) + reach - y0) * pxPerMm));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const d = distanceToQuad(q, x0 + (i + 0.5) / pxPerMm, y0 + (j + 0.5) / pxPerMm);
        if (d < 8) near[j * w + i] = 1;
        else if (d >= 11 && d <= 22 && near[j * w + i] !== 1) near[j * w + i] = 2;
      }
  }
  const stride = Math.max(1, Math.floor(Math.sqrt(count / 60000)));
  for (let j = 0; j < h; j += 1)
    for (let i = 0; i < w; i += 1) {
      const p = j * w + i;
      if (!valid[p]) continue;
      if (near[p] === 2) sheetSamples.push(feature[p * 3], feature[p * 3 + 1], feature[p * 3 + 2]);
      else if (valid[p] === 2 && !near[p] && i % stride === 0 && j % stride === 0)
        backgroundSamples.push(feature[p * 3], feature[p * 3 + 1], feature[p * 3 + 2]);
    }
  if (sheetSamples.length < 30)
    throw Error('Lay each block flat on the sheet, away from its edges, and retake the photo.');
  const thin = (s: number[]) => {
    const step = Math.max(1, Math.floor(s.length / 3 / 4000));
    return step === 1 ? s : s.filter((_, i) => Math.floor(i / 3) % step === 0);
  };
  // A colour seen both around the blocks and at the photo's border is either bench showing
  // beside a block or sheet running out of the photo. It goes to whichever side it is the
  // larger share of; the sheet's main colour always stays.
  const gap = (a: Cluster, b: Cluster) =>
    Math.hypot(a.centre[0] - b.centre[0], a.centre[1] - b.centre[1], a.centre[2] - b.centre[2]);
  const sheetAll = clusters(thin(sheetSamples), 3).sort((a, b) => b.share - a.share),
    backgroundAll = clusters(thin(backgroundSamples), 3);
  const sheetKept = sheetAll.filter(
      (s, i) => !i || !backgroundAll.some((b) => gap(s, b) <= 14 && b.share > s.share),
    ),
    backgroundKept = backgroundAll.filter((b) => sheetKept.every((s) => gap(s, b) > 14)),
    weak = !backgroundKept.length,
    sheet = sheetKept.map((c) => c.centre),
    background = backgroundKept.map((c) => c.centre);
  const shift = (options.balance || 0) * 30,
    paint = options.paint;
  let mask = new Uint8Array(count);
  const nearest = (centres: number[][], p: number) => {
    let best = Infinity;
    for (const c of centres)
      best = Math.min(
        best,
        Math.hypot(c[0] - feature[p * 3], c[1] - feature[p * 3 + 1], c[2] - feature[p * 3 + 2]),
      );
    return best;
  };
  for (let p = 0; p < count; p++) {
    if (!valid[p]) continue;
    if (near[p] === 1) mask[p] = 1;
    else {
      const s = nearest(sheet, p);
      // With no usable background colours, keep only what is close to the sheet's own.
      mask[p] = (weak ? 22 - s : nearest(background, p) - s) + shift > 0 ? 1 : 0;
    }
  }
  const corrected = (m: Uint8Array) => {
    if (paint)
      for (let p = 0; p < count; p++) if (paint[p]) m[p] = paint[p] === 1 && valid[p] ? 1 : 0;
    return m;
  };
  const radius = Math.max(1, Math.round(0.6 * pxPerMm));
  corrected(mask);
  mask = morph(morph(mask, w, h, radius, true), w, h, radius, false);
  mask = morph(morph(mask, w, h, radius, false), w, h, radius, true);
  corrected(mask);
  // Keep the largest piece a block lies on.
  const label = new Int32Array(count),
    stack = new Int32Array(count),
    filled = new Int32Array(count);
  /** Labels one connected area and lists its pixels in `filled`; returns its size. */
  const flood = (start: number, id: number, value: number) => {
    let top = 0,
      area = 0;
    stack[top++] = start;
    label[start] = id;
    while (top) {
      const p = stack[--top],
        x = p % w;
      filled[area++] = p;
      if (x > 0 && !label[p - 1] && mask[p - 1] === value)
        ((label[p - 1] = id), (stack[top++] = p - 1));
      if (x < w - 1 && !label[p + 1] && mask[p + 1] === value)
        ((label[p + 1] = id), (stack[top++] = p + 1));
      if (p >= w && !label[p - w] && mask[p - w] === value)
        ((label[p - w] = id), (stack[top++] = p - w));
      if (p < count - w && !label[p + w] && mask[p + w] === value)
        ((label[p + w] = id), (stack[top++] = p + w));
    }
    return area;
  };
  const pieces = new Map<number, number>();
  let next = 1;
  const blockLabels = blocks.map((q) => {
    const i = Math.floor(((q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4 - x0) * pxPerMm),
      j = Math.floor(((q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4 - y0) * pxPerMm),
      p = j * w + i;
    if (i < 0 || j < 0 || i >= w || j >= h || !mask[p]) return 0;
    if (!label[p]) pieces.set(next, flood(p, next++, 1));
    return label[p];
  });
  const kept = [...pieces].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!kept) throw Error('The sheet could not be found around the blocks. Retake the photo.');
  for (let p = 0; p < count; p++) mask[p] = label[p] === kept ? 1 : 0;
  // Everything not reachable from the border is an old cutout; specks under 3 mm² are filled.
  label.fill(0);
  const outside = -1;
  for (let i = 0; i < w; i++)
    for (const p of [i, (h - 1) * w + i]) if (!mask[p] && !label[p]) flood(p, outside, 0);
  for (let j = 0; j < h; j++)
    for (const p of [j * w, j * w + w - 1]) if (!mask[p] && !label[p]) flood(p, outside, 0);
  next = 1;
  for (let p = 0; p < count; p++) {
    if (mask[p] || label[p]) continue;
    const area = flood(p, next++, 0);
    if (area < 3 * pxPerMm * pxPerMm) for (let q = 0; q < area; q++) mask[filled[q]] = 1;
  }
  return { mask, split: blockLabels.some((l) => l !== kept), weak };
}

// ---------------------------------------------------------------------------------------------
// Outline

/** Douglas–Peucker on a closed ring; returns the indices kept, in order. */
function simplifyRing(ring: Pt[], tolerance: number): number[] {
  const n = ring.length;
  if (n <= 4) return ring.map((_, i) => i);
  let far = 0;
  for (let i = 1; i < n; i++) if (dist(ring[i], ring[0]) > dist(ring[far], ring[0])) far = i;
  const keep = new Uint8Array(n);
  keep[0] = keep[far] = 1;
  const stack: [number, number][] = [
    [0, far],
    [far, n],
  ];
  while (stack.length) {
    const [a, b] = stack.pop()!,
      pa = ring[a],
      pb = ring[b % n],
      dx = pb[0] - pa[0],
      dy = pb[1] - pa[1],
      len = Math.hypot(dx, dy);
    let worst = -1,
      worstD = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = len
        ? Math.abs(dx * (ring[i][1] - pa[1]) - dy * (ring[i][0] - pa[0])) / len
        : dist(ring[i], pa);
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return ring.map((_, i) => i).filter((i) => keep[i]);
}

export type StraightEdge = { a: Pt; b: Pt; length: number };
export type SheetOutline = {
  /** mm, y up, in the top view's frame. */
  outline: Pt[];
  holes: Pt[][];
  /** Straight stretches of the outline, longest first. */
  edges: StraightEdge[];
};

/** Traces the mask's outer boundary and its holes along pixel edges, then simplifies them. */
export function traceOutline(sheet: SheetMask, view: TopView): SheetOutline {
  const { width: w, height: h, pxPerMm, x0, y0 } = view,
    m = sheet.mask,
    vw = w + 1,
    // Up to two boundary edges leave each pixel corner; material is kept on the right.
    nextA = new Int32Array(vw * (h + 1)).fill(-1),
    nextB = new Int32Array(vw * (h + 1)).fill(-1);
  const add = (from: number, to: number) => {
    if (nextA[from] < 0) nextA[from] = to;
    else nextB[from] = to;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!m[y * w + x]) continue;
      const v = y * vw + x;
      if (y === 0 || !m[(y - 1) * w + x]) add(v, v + 1);
      if (x === w - 1 || !m[y * w + x + 1]) add(v + 1, v + 1 + vw);
      if (y === h - 1 || !m[(y + 1) * w + x]) add(v + 1 + vw, v + vw);
      if (x === 0 || !m[y * w + x - 1]) add(v + vw, v);
    }
  const right = (d: number) => (d === 1 ? vw : d === vw ? -1 : d === -1 ? -vw : 1);
  const loops: Pt[][] = [];
  for (let start = 0; start < nextA.length; start++)
    while (nextA[start] >= 0) {
      const loop: Pt[] = [];
      let v = start,
        direction = 0;
      for (;;) {
        let to = nextA[v];
        if (nextB[v] >= 0 && direction && nextB[v] - v === right(direction)) {
          to = nextB[v];
          nextB[v] = -1;
        } else {
          nextA[v] = nextB[v];
          nextB[v] = -1;
        }
        if (to - v !== direction) loop.push([v % vw, Math.floor(v / vw)]);
        direction = to - v;
        v = to;
        // Back at the start. Where two loops touch at this corner, carry on only when the
        // remaining edge is this loop's own continuation.
        if (v === start && !(nextA[v] >= 0 && nextA[v] - v === right(direction))) break;
      }
      loops.push(loop);
    }
  const signed = (r: Pt[]) =>
    r.reduce(
      (s, p, i) => s + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1],
      0,
    ) / 2;
  const mm = (p: Pt): Pt => [x0 + p[0] / pxPerMm, -(y0 + p[1] / pxPerMm)];
  const outer = loops.filter((l) => signed(l) > 0).sort((a, b) => signed(b) - signed(a))[0];
  if (!outer) throw Error('The sheet outline could not be traced.');
  // Just over one pixel: a slanted edge's pixel steps are up to one pixel deep.
  const tolerance = 1.1,
    simple = (r: Pt[]) => simplifyRing(r, tolerance).map((i) => mm(r[i]));
  const holes = loops
    .filter((l) => signed(l) < 0)
    .map((l) => {
      const s = simple(l);
      if (s.length >= 3) return s;
      const xs = l.map((p) => p[0]),
        ys = l.map((p) => p[1]);
      return (
        [
          [Math.min(...xs), Math.min(...ys)],
          [Math.max(...xs), Math.min(...ys)],
          [Math.max(...xs), Math.max(...ys)],
          [Math.min(...xs), Math.max(...ys)],
        ] as Pt[]
      ).map(mm);
    });
  // Straight edges: split the outline coarsely, then fit a line through every traced corner of
  // each long stretch.
  const dense = outer.map(mm),
    coarse = simplifyRing(dense, 1.5),
    edges: StraightEdge[] = [];
  for (let k = 0; k < coarse.length; k++) {
    const from = coarse[k],
      to = coarse[(k + 1) % coarse.length] + (k + 1 === coarse.length ? dense.length : 0),
      a = dense[from],
      b = dense[to % dense.length];
    if (dist(a, b) < 25) continue;
    const points: Pt[] = [];
    for (let i = from; i <= to; i++) {
      const p = dense[i % dense.length],
        q = dense[(i + 1) % dense.length];
      // Pixel steps are uneven along a slanted edge; step mid-points lie closest to the true edge.
      if (i < to) points.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
    }
    const trimmed = points.filter((p) => dist(p, a) > 3 && dist(p, b) > 3),
      line = fitLine(trimmed.length >= 2 ? trimmed : [a, b]),
      project = (p: Pt): Pt => {
        const t = (p[0] - line.p[0]) * line.d[0] + (p[1] - line.p[1]) * line.d[1];
        return [line.p[0] + line.d[0] * t, line.p[1] + line.d[1] * t];
      },
      pa = project(a),
      pb = project(b);
    edges.push({ a: pa, b: pb, length: dist(pa, pb) });
  }
  edges.sort((p, q) => q.length - p.length);
  return { outline: simple(outer), holes, edges };
}

export type FramedSheet = {
  outline: number[][];
  holes: number[][][];
  w: number;
  h: number;
  /** Work origin and X direction in the top view's frame (mm, y up), for drawing. */
  origin: Pt;
  xAxis: Pt;
  /** Angle between the two chosen edges, in degrees (90 is square). */
  corner: number | null;
};

/** Puts the outline in machine coordinates. The bottom edge becomes the X axis (Y zero), with
 * the sheet above it. X zero is the left edge's leftmost end, or the sheet's leftmost point when
 * no left edge is chosen. `scale` applies a measured correction. */
export function frameSheet(
  traced: Pick<SheetOutline, 'outline' | 'holes'>,
  bottom: StraightEdge,
  left: StraightEdge | null,
  scale = 1,
): FramedSheet {
  let ux = (bottom.b[0] - bottom.a[0]) / bottom.length,
    uy = (bottom.b[1] - bottom.a[1]) / bottom.length;
  const cx = traced.outline.reduce((s, p) => s + p[0], 0) / traced.outline.length,
    cy = traced.outline.reduce((s, p) => s + p[1], 0) / traced.outline.length;
  if (-uy * (cx - bottom.a[0]) + ux * (cy - bottom.a[1]) < 0) {
    ux = -ux;
    uy = -uy;
  }
  const along = (p: Pt | number[]) => (p[0] - bottom.a[0]) * ux + (p[1] - bottom.a[1]) * uy,
    up = (p: Pt | number[]) => -(p[0] - bottom.a[0]) * uy + (p[1] - bottom.a[1]) * ux,
    zero = left
      ? Math.min(along(left.a), along(left.b))
      : Math.min(...traced.outline.map((p) => along(p)));
  const to = (p: Pt) => [
    Math.round((along(p) - zero) * scale * 100) / 100,
    Math.round(up(p) * scale * 100) / 100,
  ];
  const outline = traced.outline.map(to);
  let corner: number | null = null;
  if (left) {
    const lx = (left.b[0] - left.a[0]) / left.length,
      ly = (left.b[1] - left.a[1]) / left.length;
    corner = (Math.acos(Math.min(1, Math.abs(lx * ux + ly * uy))) * 180) / Math.PI;
  }
  return {
    outline,
    holes: traced.holes.map((r) => r.map(to)),
    w: Math.max(...outline.map((p) => p[0])),
    h: Math.max(...outline.map((p) => p[1])),
    origin: [bottom.a[0] + ux * zero, bottom.a[1] + uy * zero],
    xAxis: [ux, uy],
    corner,
  };
}
