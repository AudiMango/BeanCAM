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

function sampleColour(p: Photo, x: number, y: number): [number, number, number] {
  const x0 = Math.max(0, Math.min(p.width - 2, Math.floor(x))),
    y0 = Math.max(0, Math.min(p.height - 2, Math.floor(y))),
    fx = Math.max(0, Math.min(1, x - x0)),
    fy = Math.max(0, Math.min(1, y - y0)),
    i = (y0 * p.width + x0) * 4,
    row = p.width * 4,
    d = p.data,
    at = (k: number) =>
      d[i + k] * (1 - fx) * (1 - fy) +
      d[i + 4 + k] * fx * (1 - fy) +
      d[i + row + k] * (1 - fx) * fy +
      d[i + row + 4 + k] * fx * fy;
  return [at(0), at(1), at(2)];
}
/** One pass of `refineQuad`: looks `reach` pixels either side of each side of the quad. */
function refineOnce(photo: Photo, quad: Quad, reach: number, limit: number): Quad {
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
    const count = Math.max(8, Math.round(len / 2)),
      at = (k: number): Pt => {
        const f = 0.12 + (0.76 * (k + 0.5)) / count;
        return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      };
    // The object's colour just inside this side, and its surroundings' just outside.
    const inside = [0, 0, 0],
      outside = [0, 0, 0];
    for (let k = 0; k < count; k++) {
      const [px, py] = at(k),
        i = sampleColour(photo, px - nx * reach, py - ny * reach),
        o = sampleColour(photo, px + nx * reach, py + ny * reach);
      for (let c = 0; c < 3; c++) {
        inside[c] += i[c] / count;
        outside[c] += o[c] / count;
      }
    }
    const axis = inside.map((v, c) => v - outside[c]),
      contrast = axis.reduce((t, v) => t + v * v, 0);
    if (contrast < 15 * 15) {
      lines.push(null);
      continue;
    }
    /** 1 on the object's colour, 0 on its surroundings'. */
    const level = (x: number, y: number) => {
      const c = sampleColour(photo, x, y);
      return (
        ((c[0] - outside[0]) * axis[0] +
          (c[1] - outside[1]) * axis[1] +
          (c[2] - outside[2]) * axis[2]) /
        contrast
      );
    };
    const found: Pt[] = [];
    for (let k = 0; k < count; k++) {
      const [px, py] = at(k);
      let before = level(px - nx * reach, py - ny * reach);
      if (before < 0.6) continue;
      for (let d = -reach + 0.5; d <= reach; d += 0.5) {
        const value = level(px + nx * d, py + ny * d);
        if (value <= 0.5) {
          const t = d - 0.5 + (0.5 * (before - 0.5)) / Math.max(1e-6, before - value);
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
    return p && dist(p, corner) < limit ? p : corner;
  }) as Quad;
}
/** Moves a quad's sides onto the reference object's real edges (half-way between its colour and
 * its surroundings'), to a fraction of a pixel. `clicked` corners may be several pixels off and
 * get a wider first look. */
export function refineQuad(photo: Photo, quad: Quad, clicked = false): Quad {
  const side = Math.min(...quad.map((c, i) => dist(c, quad[(i + 1) % 4])));
  if (clicked) quad = refineOnce(photo, quad, Math.max(3, Math.min(10, side / 6)), 14);
  return refineOnce(photo, quad, Math.max(2, Math.min(4, side / 6)), 6);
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
  /** How far the blocks' sides and diagonals are from their true size, RMS in mm. */
  fitError: number;
  /** Camera tilt was not corrected: there is only one reference and it is small in the photo. */
  flat: boolean;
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
  // One small reference cannot show camera tilt: a pixel of error at its corners would bend the
  // whole sheet. Take only the scale from it and treat the photo as taken from straight above.
  const flat =
    quads.length === 1 && Math.max(...largest.map((c, i) => dist(c, largest[(i + 1) % 4]))) < 0.5;
  const scale =
    (a0 + b0) / (largest.reduce((t, c, i) => t + dist(c, largest[(i + 1) % 4]), 0) / 2 || 1);
  const first = flat
    ? [scale, 0, 0, 0, scale, 0, 0, 0, 1]
    : fourPoint(largest, [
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
    flat,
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
/** 5 × 5 median: removes chips and specks without blurring edges. */
function median5(src: Float32Array, w: number, h: number) {
  const out = new Float32Array(src.length),
    win = new Float32Array(25);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let n = 0;
      for (let j = Math.max(0, y - 2); j <= Math.min(h - 1, y + 2); j++)
        for (let i = Math.max(0, x - 2); i <= Math.min(w - 1, x + 2); i++)
          win[n++] = src[j * w + i];
      // Partial selection sort up to the middle.
      const mid = n >> 1;
      for (let a = 0; a <= mid; a++) {
        let m = a;
        for (let b = a + 1; b < n; b++) if (win[b] < win[m]) m = b;
        const t = win[a];
        win[a] = win[m];
        win[m] = t;
      }
      out[y * w + x] = win[mid];
    }
  return out;
}
function boxBlur(src: Float32Array, w: number, h: number, r: number) {
  const tmp = new Float32Array(src.length),
    out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) {
    let sum = 0,
      n = 0;
    for (let x = -r; x < w; x++) {
      if (x + r < w) ((sum += src[y * w + x + r]), n++);
      if (x - r - 1 >= 0) ((sum -= src[y * w + x - r - 1]), n--);
      if (x >= 0) tmp[y * w + x] = sum / n;
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0,
      n = 0;
    for (let y = -r; y < h; y++) {
      if (y + r < h) ((sum += tmp[(y + r) * w + x]), n++);
      if (y - r - 1 >= 0) ((sum -= tmp[(y - r - 1) * w + x]), n--);
      if (y >= 0) out[y * w + x] = sum / n;
    }
  }
  return out;
}
/** Adds the squared Sobel gradient of one channel into `into`. */
function addGradient(src: Float32Array, w: number, h: number, into: Float32Array) {
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x,
        gx =
          src[p - w + 1] +
          2 * src[p + 1] +
          src[p + w + 1] -
          src[p - w - 1] -
          2 * src[p - 1] -
          src[p + w - 1],
        gy =
          src[p + w - 1] +
          2 * src[p + w] +
          src[p + w + 1] -
          src[p - w - 1] -
          2 * src[p - w] -
          src[p - w + 1];
      into[p] += (gx * gx + gy * gy) / 64;
    }
}
/** Grows a 0/1 mask by a square of the given radius. */
function grow(mask: Uint8Array, w: number, h: number, radius: number) {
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
      for (let i = 0; i < count; i++)
        out[base + i * stride] =
          prefix[Math.min(count, i + radius + 1)] - prefix[Math.max(0, i - radius)] > 0 ? 1 : 0;
    }
    return out;
  };
  return pass(pass(mask, w, 1, h, w), h, w, w, 1);
}

type Surface = {
  /** How sharply brightness and colour change at each pixel, specks removed. */
  strength: Float32Array;
  cb: Float32Array;
  cr: Float32Array;
};
const edgeCache = new WeakMap<TopView, Surface>();
function surface(view: TopView): Surface {
  const saved = edgeCache.get(view);
  if (saved) return saved;
  const { width: w, height: h, data } = view,
    count = w * h,
    luma = new Float32Array(count),
    cb = new Float32Array(count),
    cr = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const r = data[i * 4],
      g = data[i * 4 + 1],
      b = data[i * 4 + 2];
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    cb[i] = -0.169 * r - 0.331 * g + 0.5 * b;
    cr[i] = 0.5 * r - 0.419 * g - 0.081 * b;
  }
  const squared = new Float32Array(count);
  addGradient(boxBlur(median5(luma, w, h), w, h, 1), w, h, squared);
  addGradient(boxBlur(cb, w, h, 2), w, h, squared);
  addGradient(boxBlur(cr, w, h, 2), w, h, squared);
  for (let i = 0; i < count; i++) squared[i] = Math.sqrt(squared[i]);
  const result = { strength: squared, cb, cr };
  edgeCache.set(view, result);
  return result;
}
/** k-means on 3-value samples, started from spread-out samples. */
function clusters(samples: number[], k: number): { centre: number[]; share: number }[] {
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
  return centres.map((centre, i) => ({ centre, share: counts[i] / n }));
}

export type SheetMask = {
  /** 1 where the sheet is. */
  mask: Uint8Array;
};

/** Finds the sheet by spreading out from the blocks. The spread stops at long, continuous edge
 * lines, and at surface whose tint differs from the sheet's around the blocks. Brightness is not
 * compared, because glare changes it across a sheet. Areas the spread cannot reach (old cutouts,
 * and patches cut off by a strong reflection or scratch) are left out. `balance` (-1 to 1) makes fainter lines count
 * as edges (negative) or ignores more of them (positive). `paint` holds the user's corrections
 * per pixel: 1 sheet, 2 not sheet; a painted "not sheet" stroke also acts as an edge. */
export function findSheet(
  view: TopView,
  blocks: Quad[],
  options: { balance?: number; paint?: Uint8Array | null } = {},
): SheetMask {
  const { width: w, height: h, valid, pxPerMm, x0, y0 } = view,
    count = w * h,
    { strength, cb, cr } = surface(view),
    paint = options.paint;
  // The blocks and a little around them are sheet by definition and hold no edges.
  const near = new Uint8Array(count);
  for (const q of blocks) {
    const reach = 22,
      i0 = Math.max(0, Math.floor((Math.min(...q.map((p) => p[0])) - reach - x0) * pxPerMm)),
      i1 = Math.min(w - 1, Math.ceil((Math.max(...q.map((p) => p[0])) + reach - x0) * pxPerMm)),
      j0 = Math.max(0, Math.floor((Math.min(...q.map((p) => p[1])) - reach - y0) * pxPerMm)),
      j1 = Math.min(h - 1, Math.ceil((Math.max(...q.map((p) => p[1])) + reach - y0) * pxPerMm));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const d = distanceToQuad(q, x0 + (i + 0.5) / pxPerMm, y0 + (j + 0.5) / pxPerMm);
        if (d < 7) near[j * w + i] = 1;
        else if (d >= 9 && d < reach && !near[j * w + i]) near[j * w + i] = 2;
      }
  }
  // The sheet's tint, learned from a band around each block. `unlike` marks surface whose tint is
  // nearer to something else seen in the photo.
  const band: number[] = [];
  for (let p = 0; p < count; p++) {
    if (near[p] !== 2) continue;
    near[p] = 0;
    if (valid[p]) band.push(p);
  }
  const unlike = new Uint8Array(count);
  if (band.length >= 30) {
    // Grain (speckle) was tried as a third cue and dropped: chips and scratches make a used
    // sheet as speckled as a concrete floor.
    const density = new Float32Array(count),
      tintB = boxBlur(cb, w, h, Math.max(1, Math.round(4 * pxPerMm))),
      tintR = boxBlur(cr, w, h, Math.max(1, Math.round(4 * pxPerMm))),
      mean = [0, 0, 0];
    for (const p of band) {
      mean[0] += tintB[p] / band.length;
      mean[1] += tintR[p] / band.length;
      mean[2] += density[p] / band.length;
    }
    const gap = (c: number[], p: number) =>
      Math.hypot(c[0] - tintB[p], c[1] - tintR[p], c[2] - density[p]);
    const others: number[] = [],
      every = Math.max(1, Math.floor(count / 30000));
    for (let p = 0; p < count; p += every)
      if (valid[p] && !near[p] && gap(mean, p) > 16) others.push(tintB[p], tintR[p], density[p]);
    const other = clusters(others, 4)
      .filter(
        (c) =>
          c.share >= 0.04 &&
          Math.hypot(c.centre[0] - mean[0], c.centre[1] - mean[1], c.centre[2] - mean[2]) > 16,
      )
      .map((c) => c.centre);
    const ratio = 1.5 * Math.pow(2, options.balance || 0);
    if (other.length)
      for (let p = 0; p < count; p++) {
        if (!valid[p] || near[p]) continue;
        const own = gap(mean, p);
        if (own <= 8) continue;
        for (const c of other)
          if (gap(c, p) * ratio < own) {
            unlike[p] = 1;
            break;
          }
      }
  }
  if (!near.some((v, p) => v && valid[p]))
    throw Error('Lay each block flat on the sheet and retake the photo.');
  // Thresholds relative to the photo's own grain: the typical change between neighbouring pixels.
  const sample: number[] = [],
    step = Math.max(1, Math.floor(count / 40000));
  for (let p = 0; p < count; p += step) if (valid[p] && !near[p]) sample.push(strength[p]);
  sample.sort((a, b) => a - b);
  const grain = sample[sample.length >> 1] || 1,
    factor = Math.pow(2, options.balance || 0),
    strong = Math.max(4, grain * 4) * factor,
    faint = strong * 0.5;
  // Hysteresis: faint edge pixels count when they belong to a line that has strong pixels and is
  // long. Short pieces are surface grain.
  const edge = new Uint8Array(count),
    stack = new Int32Array(count),
    members = new Int32Array(count),
    minSpan = 12 * pxPerMm;
  // The photo's own border is not an edge of anything.
  const outsidePhoto = new Uint8Array(count);
  for (let p = 0; p < count; p++) outsidePhoto[p] = valid[p] ? 0 : 1;
  const seen = grow(outsidePhoto, w, h, 3);
  for (let start = 0; start < count; start++) {
    if (seen[start] || near[start] || !valid[start] || strength[start] < strong) continue;
    let top = 0,
      n = 0,
      minX = w,
      maxX = 0,
      minY = h,
      maxY = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top) {
      const p = stack[--top],
        x = p % w,
        y = (p - x) / w;
      members[n++] = p;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx,
            ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (seen[q] || near[q] || !valid[q] || strength[q] < faint) continue;
          seen[q] = 1;
          stack[top++] = q;
        }
    }
    if (Math.max(maxX - minX, maxY - minY) >= minSpan)
      for (let i = 0; i < n; i++) edge[members[i]] = 1;
  }
  // Two versions of the edge lines. The thick one seals gaps up to about 5 mm in a faint edge
  // while the sheet is being found (sheet strips narrower than that are lost with them). The
  // thin one is where the outline finally runs. The user's strokes apply to both.
  const thicken = Math.max(1, Math.round(2.5 * pxPerMm)),
    thick = grow(edge, w, h, thicken),
    thin = grow(edge, w, h, 1);
  for (const barrier of [thick, thin])
    for (let p = 0; p < count; p++) {
      if (!valid[p]) barrier[p] = 1;
      if (near[p] && valid[p]) barrier[p] = 0;
      if (paint?.[p] === 2) barrier[p] = 1;
      else if (paint?.[p] === 1 && valid[p]) barrier[p] = 0;
    }
  if (paint) for (let p = 0; p < count; p++) if (paint[p] === 1) unlike[p] = 0;
  const state = new Uint8Array(count), // 1 sheet, 2 other
    queue = stack;
  let tail = 0;
  /** Advances a front one step from queue[from..to) into pixels `into` allows. */
  const ring = (from: number, to: number, value: number, into: (q: number) => boolean) => {
    const begin = tail;
    for (let k = from; k < to; k++) {
      const p = queue[k],
        x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q < 0 || q >= count || state[q] || !into(q)) continue;
        state[q] = value;
        queue[tail++] = q;
      }
    }
    return [begin, tail];
  };
  // 1. Spread from the blocks, stopping at thick lines and at surface unlike the sheet.
  for (let p = 0; p < count; p++)
    if (near[p] && valid[p] && paint?.[p] !== 2) {
      state[p] = 1;
      queue[tail++] = p;
    }
  let [from, to] = [0, tail];
  while (from < to) [from, to] = ring(from, to, 1, (q) => !thick[q] && !unlike[q]);
  // 2. Move up to the thin lines: only as far as the thickening reached.
  [from, to] = [0, tail];
  for (let step = 0; step < thicken + 2 && from < to; step++)
    [from, to] = ring(from, to, 1, (q) => !thin[q] && !unlike[q]);
  // 3. Share each thin line between the sheet and whatever lies on its other side, whichever is
  // nearer, so the outline runs along its middle. Lines with sheet on both sides (scratches,
  // reflections) become sheet.
  let sheetFrom = 0,
    sheetTo = tail;
  for (let p = 0; p < count; p++)
    if (!state[p] && !thin[p]) {
      state[p] = 2;
      queue[tail++] = p;
    }
  let otherFrom = sheetTo,
    otherTo = tail;
  const line = (q: number) => (valid[q] === 1 || valid[q] === 2 ? paint?.[q] !== 2 : false);
  for (let step = 0; step < 6 && (sheetFrom < sheetTo || otherFrom < otherTo); step++) {
    [sheetFrom, sheetTo] = ring(sheetFrom, sheetTo, 1, line);
    [otherFrom, otherTo] = ring(otherFrom, otherTo, 2, line);
  }
  const mask = new Uint8Array(count);
  for (let p = 0; p < count; p++)
    mask[p] = state[p] === 1 || (paint?.[p] === 1 && valid[p]) ? 1 : 0;
  // Fill specks under 3 mm² that are enclosed by sheet.
  const label = new Int32Array(count),
    filled = members;
  const flood = (start: number, id: number) => {
    let top = 0,
      area = 0;
    stack[top++] = start;
    label[start] = id;
    while (top) {
      const p = stack[--top],
        x = p % w;
      filled[area++] = p;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w])
        if (q >= 0 && q < count && !label[q] && !mask[q]) ((label[q] = id), (stack[top++] = q));
    }
    return area;
  };
  for (let i = 0; i < w; i++)
    for (const p of [i, (h - 1) * w + i]) if (!mask[p] && !label[p]) flood(p, -1);
  for (let j = 0; j < h; j++)
    for (const p of [j * w, j * w + w - 1]) if (!mask[p] && !label[p]) flood(p, -1);
  let next = 1;
  for (let p = 0; p < count; p++) {
    if (mask[p] || label[p]) continue;
    const area = flood(p, next++);
    if (area < 3 * pxPerMm * pxPerMm) for (let q = 0; q < area; q++) mask[filled[q]] = 1;
  }
  return { mask };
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
  // Slivers of a few mm² are tracing artefacts.
  const holes = loops
    .filter((l) => signed(l) < 0 && -signed(l) >= 3 * pxPerMm * pxPerMm)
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
    })
    .filter((r) => Math.abs(signed(r)) >= 5);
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
