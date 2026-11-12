import type { Placement, Stock } from './model';
export type Shape = { w: number; h: number; triangles?: number[][] };
export type Rotated = { w: number; h: number; minX: number; minY: number };
export type Mask = Rotated & { rows: number[][]; cols: number; height: number; res: number };
const boundsCache = new WeakMap<Shape, Map<number, Rotated>>();
const cache = new WeakMap<Shape, Map<string, Mask>>();
export function effectiveGap(s: Stock) {
  const swept = Math.max(
    0,
    ...(s.operations || [])
      .filter((o) => o.external)
      // Sequential outside cuts may share their cleared swaths. Keep one-third
      // diameter beyond the cutter, or the larger configured lead/stock envelope.
      .map((o) =>
        Math.max((4 * o.diameter) / 3, o.diameter + 2 * (o.radialAllowance + o.leadReach)),
      ),
  );
  return Math.max(s.gap, swept + (s.minimumWeb || 0));
}
export function rotated(g: Shape, rot: number): Rotated {
  let saved = boundsCache.get(g);
  if (!saved) {
    saved = new Map();
    boundsCache.set(g, saved);
  }
  const previous = saved.get(rot);
  if (previous) return previous;
  const angle = (rot * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const triangles = g.triangles?.length
    ? g.triangles
    : [
        [0, 0, g.w, 0, g.w, g.h],
        [0, 0, g.w, g.h, 0, g.h],
      ];
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const t of triangles)
    for (let i = 0; i < 6; i += 2) {
      const x = t[i] * c - t[i + 1] * s,
        y = t[i] * s + t[i + 1] * c;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  const result = { w: maxX - minX, h: maxY - minY, minX, minY };
  saved.set(rot, result);
  return result;
}
export function mask(g: Shape, rot: number, res: number): Mask {
  let entries = cache.get(g);
  if (!entries) {
    entries = new Map();
    cache.set(g, entries);
  }
  const key = rot + ':' + res,
    previous = entries.get(key);
  if (previous) return previous;
  const b = rotated(g, rot),
    cols = Math.ceil(b.w / res) + 1,
    height = Math.ceil(b.h / res) + 1;
  if (cols * height > 2_000_000)
    throw Error('Shape raster is too large. Increase nesting resolution.');
  const pixels = new Uint8Array(cols * height),
    angle = (rot * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const triangles = g.triangles?.length
    ? g.triangles
    : [
        [0, 0, g.w, 0, g.w, g.h],
        [0, 0, g.w, g.h, 0, g.h],
      ];
  // Intersect each triangle with horizontal cell strips. Mark the full strip span,
  // conservatively covering the projected mesh, including thin angled features.
  for (const t of triangles) {
    const pts = Array.from({ length: 3 }, (_, i) => [
      (t[i * 2] * c - t[i * 2 + 1] * s - b.minX) / res,
      (t[i * 2] * s + t[i * 2 + 1] * c - b.minY) / res,
    ]);
    const y0 = Math.max(0, Math.floor(Math.min(...pts.map((p) => p[1])) - 1e-8)),
      y1 = Math.min(height - 1, Math.floor(Math.max(...pts.map((p) => p[1])) + 1e-8));
    for (let y = y0; y <= y1; y++) {
      const xs: number[] = [];
      for (let i = 0; i < 3; i++) {
        const a = pts[i],
          z = pts[(i + 1) % 3];
        if (a[1] >= y - 1e-8 && a[1] <= y + 1 + 1e-8) xs.push(a[0]);
        for (const edge of [y, y + 1])
          if ((a[1] < edge && z[1] > edge) || (z[1] < edge && a[1] > edge))
            xs.push(a[0] + ((z[0] - a[0]) * (edge - a[1])) / (z[1] - a[1]));
      }
      if (!xs.length) continue;
      const left = Math.max(0, Math.floor(Math.min(...xs) - 1e-8)),
        right = Math.min(cols - 1, Math.floor(Math.max(...xs) + 1e-8));
      pixels.fill(1, y * cols + left, y * cols + right + 1);
    }
  }
  // Fill enclosed holes: do not put another part inside a cutout until retention
  // and cutting-order support exists. Open concavities remain available for nesting.
  const outside = new Uint8Array(pixels.length),
    queue = new Int32Array(pixels.length);
  let head = 0,
    tail = 0;
  const visit = (i: number) => {
    if (!pixels[i] && !outside[i]) {
      outside[i] = 1;
      queue[tail++] = i;
    }
  };
  for (let x = 0; x < cols; x++) {
    visit(x);
    visit((height - 1) * cols + x);
  }
  for (let y = 0; y < height; y++) {
    visit(y * cols);
    visit(y * cols + cols - 1);
  }
  while (head < tail) {
    const i = queue[head++],
      x = i % cols,
      y = Math.floor(i / cols);
    if (x) visit(i - 1);
    if (x + 1 < cols) visit(i + 1);
    if (y) visit(i - cols);
    if (y + 1 < height) visit(i + cols);
  }
  const rows: number[][] = [];
  for (let y = 0; y < height; y++) {
    const spans: number[] = [];
    let start = -1;
    for (let x = 0; x <= cols; x++) {
      const filled = x < cols && (pixels[y * cols + x] || !outside[y * cols + x]);
      if (filled && start < 0) start = x;
      if (!filled && start >= 0) {
        spans.push(start, x);
        start = -1;
      }
    }
    rows.push(spans);
  }
  const result = { ...b, cols, height, rows, res };
  entries.set(key, result);
  return result;
}
export function shapeConflict(
  a: Placement,
  ag: Shape,
  b: Placement,
  bg: Shape,
  gap: number,
  res = 1,
) {
  const ab = rotated(ag, a.rot),
    bb = rotated(bg, b.rot);
  if (
    a.sheet !== b.sheet ||
    a.x >= b.x + bb.w + gap ||
    b.x >= a.x + ab.w + gap ||
    a.y >= b.y + bb.h + gap ||
    b.y >= a.y + ab.h + gap
  )
    return false;
  const am = mask(ag, a.rot, res),
    bm = mask(bg, b.rot, res),
    clear = gap + 0.05;
  for (let ay = 0; ay < am.height; ay++) {
    const low = a.y + ay * res,
      high = low + res;
    const from = Math.max(0, Math.floor((low - clear - b.y) / res)),
      to = Math.min(bm.height - 1, Math.floor((high + clear - b.y) / res));
    const ar = am.rows[ay];
    if (!ar.length) continue;
    for (let by = from; by <= to; by++) {
      const br = bm.rows[by];
      for (let ai = 0; ai < ar.length; ai += 2)
        for (let bi = 0; bi < br.length; bi += 2)
          if (
            a.x + ar[ai] * res < b.x + br[bi + 1] * res + clear &&
            a.x + ar[ai + 1] * res + clear > b.x + br[bi] * res
          )
            return true;
    }
  }
  return false;
}
