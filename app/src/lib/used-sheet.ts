import type { Placement, Stock, UsedSheet } from './model';
import { mask, type Shape } from './shapes';

/** Largest outline BeanCAM stores for one used sheet. */
export const USED_SHEET_POINTS = 20000;
export const DEFAULT_PHOTO_ALLOWANCE = 3;

export function validUsedSheet(value: unknown): asserts value is UsedSheet {
  const u = value as UsedSheet;
  const ring = (r: unknown) =>
    Array.isArray(r) &&
    r.length >= 3 &&
    r.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((n) => Number.isFinite(n) && Math.abs(n) <= 10000),
    );
  if (
    !u ||
    !ring(u.outline) ||
    !Array.isArray(u.holes) ||
    u.holes.length > 2000 ||
    !u.holes.every(ring) ||
    u.outline.length + u.holes.reduce((n, h) => n + h.length, 0) > USED_SHEET_POINTS ||
    !Number.isFinite(u.allowance) ||
    u.allowance < 0 ||
    u.allowance > 100
  )
    throw Error('Invalid used sheet outline');
}

/** Distance parts keep from the used sheet's edges and old cutouts. */
export const usedSheetClearance = (s: Stock) => s.margin + (s.usedSheet?.allowance || 0);

/** Cell size of the layout check: 1 mm, coarser only on very large stock. */
export const checkResolution = (s: Pick<Stock, 'w' | 'h'>) =>
  Math.max(1, Math.ceil(Math.sqrt((s.w * s.h) / 4_000_000)));

export type Blocked = {
  res: number;
  cols: number;
  rows: number;
  cells: Uint8Array;
  /** Row prefix sums of `cells`, (cols + 1) entries per row. */
  prefix: Uint32Array;
};
const cache = new WeakMap<UsedSheet, Map<string, Blocked>>();

/** Cells of the stock rectangle where no part may be. A cell is free only when all of it is on
 * material and at least the clearance (plus `extra`) from the outline and every old cutout. */
export function blockedMap(stock: Stock, res: number, extra = 0): Blocked {
  const u = stock.usedSheet!;
  let saved = cache.get(u);
  if (!saved) cache.set(u, (saved = new Map()));
  const key = [stock.w, stock.h, stock.margin, res, extra].join(':'),
    previous = saved.get(key);
  if (previous) return previous;
  if (saved.size > 12) saved.clear();
  const cols = Math.ceil(stock.w / res),
    rows = Math.ceil(stock.h / res);
  if (!(cols > 0 && rows > 0) || cols * rows > 30_000_000) throw Error('Stock size is too large');
  const cells = new Uint8Array(cols * rows).fill(1),
    rings = [u.outline, ...u.holes];
  // Even-odd fill at cell centres: inside the outline and outside every cutout.
  for (let j = 0; j < rows; j++) {
    const y = (j + 0.5) * res,
      xs: number[] = [];
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length];
        if (a[1] <= y !== b[1] <= y) xs.push(a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]));
      }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(0, Math.ceil(xs[i] / res - 0.5)),
        to = Math.min(cols - 1, Math.floor(xs[i + 1] / res - 0.5));
      if (to >= from) cells.fill(0, j * cols + from, j * cols + to + 1);
    }
  }
  // Block every cell whose centre is within the clearance (plus half a cell diagonal) of an edge.
  const reach = usedSheetClearance(stock) + extra + res * Math.SQRT1_2,
    reach2 = reach * reach;
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i],
        [bx, by] = ring[(i + 1) % ring.length],
        dx = bx - ax,
        dy = by - ay,
        len2 = dx * dx + dy * dy;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach) / res)),
        i1 = Math.min(cols - 1, Math.ceil((Math.max(ax, bx) + reach) / res)),
        j0 = Math.max(0, Math.floor((Math.min(ay, by) - reach) / res)),
        j1 = Math.min(rows - 1, Math.ceil((Math.max(ay, by) + reach) / res));
      for (let j = j0; j <= j1; j++)
        for (let c = i0; c <= i1; c++) {
          if (cells[j * cols + c]) continue;
          const px = (c + 0.5) * res - ax,
            py = (j + 0.5) * res - ay,
            t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0,
            ex = px - t * dx,
            ey = py - t * dy;
          if (ex * ex + ey * ey < reach2) cells[j * cols + c] = 1;
        }
    }
  const prefix = new Uint32Array((cols + 1) * rows);
  for (let j = 0; j < rows; j++) {
    let sum = 0;
    for (let c = 0; c < cols; c++) {
      sum += cells[j * cols + c];
      prefix[j * (cols + 1) + c + 1] = sum;
    }
  }
  const result = { res, cols, rows, cells, prefix };
  saved.set(key, result);
  return result;
}

/** Extra clearance automatic nesting keeps so its coarser grid never fails `usedSheetConflict`
 * (both rasters round outward: 1 mm part cells, then the check's own cells). */
export const nestingPad = (s: Stock) => 1.5 + 1.5 * checkResolution(s);

/** True when a placed part is off the used sheet's material or inside its clearance. */
export function usedSheetConflict(p: Pick<Placement, 'x' | 'y' | 'rot'>, g: Shape, stock: Stock) {
  if (!stock.usedSheet) return false;
  const b = blockedMap(stock, checkResolution(stock)),
    m = mask(g, p.rot, 1),
    e = 1e-7;
  for (let row = 0; row < m.height; row++) {
    const spans = m.rows[row];
    if (!spans.length) continue;
    const j0 = Math.floor((p.y + row + e) / b.res),
      j1 = Math.floor((p.y + row + 1 - e) / b.res);
    for (let i = 0; i < spans.length; i += 2) {
      const c0 = Math.floor((p.x + spans[i] + e) / b.res),
        c1 = Math.floor((p.x + spans[i + 1] - e) / b.res);
      if (j0 < 0 || c0 < 0 || j1 >= b.rows || c1 >= b.cols) return true;
      for (let j = j0; j <= j1; j++)
        if (b.prefix[j * (b.cols + 1) + c1 + 1] !== b.prefix[j * (b.cols + 1) + c0]) return true;
    }
  }
  return false;
}
