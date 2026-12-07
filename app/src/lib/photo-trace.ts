/** Measures a partly used sheet from one photo. The user clicks the corners of one or more flat
 * rectangles of a known size lying on the sheet; these give the scale and, when there are
 * several, correct the camera tilt. The photo is then redrawn as seen from straight above, and
 * the user clicks the corners of the area to use.
 *
 * Nothing here finds the sheet by itself: automatic detection was tried and removed (December
 * 2026) because it was unreliable on real photos such as bare aluminium on a concrete floor.
 *
 * Everything is plain arithmetic on pixel arrays so it runs in the browser and in tests. Lens
 * distortion is not corrected, and lengths are measured in the plane the references lie on. */

export type Photo = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };
export type Pt = [number, number];
export type Quad = [Pt, Pt, Pt, Pt];
/** Row-major 3×3 mapping photo pixels to the sheet plane in mm (y down, like the photo). */
export type Homography = number[];

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---------------------------------------------------------------------------------------------
// Reference corners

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
  /** Camera tilt was worked out from this many corners the user marked as square. */
  squared: number;
};
/** A corner known to be a right angle on the sheet: the corner and a point along each side,
 * in photo pixels. */
export type SquareCorner = [Pt, Pt, Pt];

/** Finds the mapping from photo pixels to mm on the sheet from one or more flat rectangles of
 * the same known size (`size` × `other`; square when `other` is left out). The largest fixes the
 * scale and tilt; with more, every side and diagonal is fitted together, which steadies the tilt
 * correction across the whole sheet. Each rectangle's longer side in the photo is taken as its
 * longer real side.
 *
 * `squares` are corners the user knows to be right angles on the real sheet. When given, the
 * camera tilt is taken from them instead (the tilt that makes them square, for a typical phone
 * lens) and the references only set the scale: corners far apart on the sheet show tilt far
 * better than a small reference can. Two square corners sharing a side settle the tilt; with
 * one, the smallest tilt that squares it is used. */
export function calibrate(
  photo: { width: number; height: number },
  blocks: Quad[],
  size: number,
  other = size,
  squares: SquareCorner[] = [],
): Calibration {
  if (!blocks.length) throw Error('No reference was marked in the photo.');
  if (!(size > 0 && other > 0)) throw Error('Enter the size of the reference.');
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
    !squares.length &&
    quads.length === 1 &&
    Math.max(...largest.map((c, i) => dist(c, largest[(i + 1) % 4]))) < 0.5;
  const scale =
    (a0 + b0) / (largest.reduce((t, c, i) => t + dist(c, largest[(i + 1) % 4]), 0) / 2 || 1);
  /** Undoes a camera tilt of `a` about the photo's horizontal axis and `b` about its vertical
   * one, for a lens whose focal length is 1.5 × half the photo's longer side (a typical phone
   * main camera; the result is not sensitive to it). */
  const untilt = (a: number, b: number) => {
    const f = 1.5,
      ca = Math.cos(a),
      sa = Math.sin(a),
      cb = Math.cos(b),
      sb = Math.sin(b),
      // Transpose of Rx(a)·Ry(b), between K = diag(f, f, 1) and its inverse.
      m = [cb, sa * sb, -ca * sb * f, 0, ca, sa * f, sb / f, (-sa * cb) / f, ca * cb];
    return m.map((v) => v / m[8]);
  };
  let tilt: number[] | null = null;
  if (squares.length) {
    const corners = squares.map((c) => c.map(norm) as SquareCorner);
    /** Cosine of each marked corner once the tilt is undone, then a slight pull towards no tilt. */
    const skew = ([a, b]: number[]) => {
      const m = untilt(a, b),
        r = corners.map((c) => {
          const [o, p, q] = c.map((v) => applyH(m, v));
          return (
            ((p[0] - o[0]) * (q[0] - o[0]) + (p[1] - o[1]) * (q[1] - o[1])) /
            (dist(o, p) * dist(o, q) || 1)
          );
        });
      return [...r, 0.02 * a, 0.02 * b];
    };
    let angles = [0, 0],
      r = skew(angles),
      damping = 1e-3;
    const total = (v: number[]) => v.reduce((t, x) => t + x * x, 0);
    for (let iteration = 0; iteration < 60; iteration++) {
      const jac = [0, 1].map((k) => {
        const moved = [...angles];
        moved[k] += 1e-6;
        return skew(moved).map((v, i) => (v - r[i]) / 1e-6);
      });
      const jtj = jac.map((a) => jac.map((b) => a.reduce((t, v, i) => t + v * b[i], 0))),
        jtr = jac.map((a) => -a.reduce((t, v, i) => t + v * r[i], 0)),
        delta = solve(
          jtj.map((row, i) => row.map((v, j) => (i === j ? v * (1 + damping) + 1e-12 : v))),
          jtr,
        );
      if (!delta) break;
      const next = angles.map((v, i) => Math.max(-1, Math.min(1, v + delta[i]))),
        nr = skew(next);
      if (total(nr) < total(r)) {
        const gain = total(r) - total(nr);
        angles = next;
        r = nr;
        damping = Math.max(1e-9, damping / 4);
        if (gain < 1e-14) break;
      } else {
        damping *= 8;
        if (damping > 1e6) break;
      }
    }
    // Scale: least squares over every side of every reference once the tilt is undone.
    const m = untilt(angles[0], angles[1]);
    let top = 0,
      under = 0;
    for (const q of quads) {
      const p = q.map((c) => applyH(m, c)),
        [a, b] = sides(q);
      for (let i = 0; i < 4; i++) {
        const seen = dist(p[i], p[(i + 1) % 4]);
        top += seen * (i % 2 ? b : a);
        under += seen * seen;
      }
    }
    const k = top / (under || 1);
    tilt = [m[0] * k, m[1] * k, m[2] * k, m[3] * k, m[4] * k, m[5] * k, m[6], m[7], 1];
  }
  const first = tilt
    ? tilt
    : flat
      ? [scale, 0, 0, 0, scale, 0, 0, 0, 1]
      : fourPoint(largest, [
          [0, 0],
          [a0, 0],
          [a0, b0],
          [0, b0],
        ]);
  if (!first) throw Error('The reference could not be measured. Mark its corners again.');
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
  for (let iteration = 0; iteration < 80 && quads.length > 1 && !tilt; iteration++) {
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
    throw Error('The references could not be measured. Mark their corners again.');
  const angle = -Math.atan2(px[1] - o[1], px[0] - o[0]),
    c = Math.cos(angle),
    s = Math.sin(angle);
  full = multiply([c, -s, 0, s, c, 0, 0, 0, 1], full);
  return {
    homography: full,
    blocks: blocks.map((q) => q.map((p) => applyH(full, p)) as Quad),
    fitError: Math.sqrt(cost(r) / r.length),
    flat,
    squared: squares.length,
  };
}

// ---------------------------------------------------------------------------------------------
// Top-down view

export type TopView = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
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
    }
  return { width, height, data, pxPerMm, x0, y0 };
}

// ---------------------------------------------------------------------------------------------
// Outline

export type StraightEdge = { a: Pt; b: Pt; length: number };
export type SheetOutline = {
  /** mm, y up, in the top view's frame. */
  outline: Pt[];
  holes: Pt[][];
  /** Sides long enough to serve as the bottom or left edge, longest first. */
  edges: StraightEdge[];
};

/** An outline the user drew by clicking its corners (mm, y up, top-view frame). Every side of
 * the outline at least 25 mm long can serve as the bottom or left edge. */
export function drawnOutline(outline: Pt[], holes: Pt[][] = []): SheetOutline {
  if (outline.length < 3) throw Error('Click at least three corners.');
  const edges = outline
    .map((a, i) => {
      const b = outline[(i + 1) % outline.length];
      return { a, b, length: dist(a, b) };
    })
    .filter((e) => e.length >= 25)
    .sort((p, q) => q.length - p.length);
  return { outline, holes: holes.filter((h) => h.length >= 3), edges };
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
