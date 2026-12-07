import type { Placement, Stock } from './model';
import type { Shape, Mask } from './shapes';
import { effectiveGap, mask, rotated } from './shapes';
import { blockedMap, nestingPad } from './used-sheet';
export type NestCopy = { id: string; part: string; shape: Shape };
export type PassResult = {
  placed: Placement[];
  unplaced: string[];
  sheetCount: number;
  resolution: number;
};
// noFit: part/rotation pairs a full scan could not place; boards only fill up, so they never fit later.
type Board = {
  pixels: Uint8Array;
  prefix: Uint32Array;
  maxX: number;
  maxY: number;
  noFit: Set<string>;
};
export function nestingPass(
  copies: NestCopy[],
  stock: Stock,
  options: {
    deadline: number;
    first: boolean;
    contact: boolean;
    rotationOffset: number;
    resolution?: number;
    fixed?: Placement[];
  },
): PassResult | null {
  if (
    ![stock.w, stock.h, stock.t].every((n) => Number.isFinite(n) && n > 0 && n <= 10000) ||
    ![stock.gap, stock.margin].every((n) => Number.isFinite(n) && n >= 0 && n <= 10000)
  )
    throw Error('Invalid stock settings');
  const parts = [...new Map(copies.map((p) => [p.part, p])).values()];
  const resolution =
      options.resolution ?? Math.max(1, Math.ceil(Math.sqrt((stock.w * stock.h) / 500000) * 2) / 2),
    w = Math.floor(stock.w / resolution),
    h = Math.floor(stock.h / resolution),
    margin = Math.ceil((stock.margin + 0.05) / resolution);
  const rotations = stock.rotations || [0, 90, 180, 270];
  if (
    !rotations.length ||
    rotations.length > 24 ||
    rotations.some((r) => !Number.isFinite(r) || r < 0 || r >= 360)
  )
    throw Error('Invalid allowed rotations'); // On a grid coarser than the 1 mm layout check, leave 2 mm extra so a valid automatic
  // layout is never rejected by that check (both rasters round shapes outward).
  const gap = Math.ceil((effectiveGap(stock) + 0.05 + (resolution > 1 ? 2 : 0)) / resolution);
  if (!Number.isFinite(w * h) || w * h > 1_000_000 || w < 1 || h < 1)
    throw Error('Stock size cannot be nested');
  const choices = new Map<string, { rot: number; mask: Mask }[]>();
  for (const p of parts) {
    const values: { rot: number; mask: Mask }[] = [];
    for (const rot of rotations) {
      if (!options.first && performance.now() >= options.deadline) return null;
      const b = rotated(p.shape, rot);
      if (
        Math.ceil(b.w / resolution) + 1 <= w - 2 * margin &&
        Math.ceil(b.h / resolution) + 1 <= h - 2 * margin
      )
        values.push({ rot, mask: mask(p.shape, rot, resolution) });
    }
    choices.set(p.part, values);
  }
  if (copies.length > 300) throw Error('Maximum 300 copies per setup');
  const boards: Board[] = [],
    placed: Placement[] = [...(options.fixed || [])],
    unplaced: string[] = [];
  // A used sheet starts with everything off its material, and near its edges and old cutouts,
  // already reserved. It is one physical sheet: no second board is opened for it.
  const used = stock.usedSheet ? blockedMap(stock, resolution, nestingPad(stock)) : null;
  function board(): Board {
    const b = {
      pixels: new Uint8Array(w * h),
      prefix: new Uint32Array((w + 1) * h),
      maxX: 0,
      maxY: 0,
      noFit: new Set<string>(),
    };
    if (used)
      for (let y = 0; y < h; y++) {
        b.pixels.set(used.cells.subarray(y * used.cols, y * used.cols + w), y * w);
        b.prefix.set(
          used.prefix.subarray(y * (used.cols + 1), y * (used.cols + 1) + w + 1),
          y * (w + 1),
        );
      }
    return b;
  }
  function fits(b: Board, m: Mask, x: number, y: number) {
    for (let row = 0; row < m.height; row++) {
      const spans = m.rows[row],
        offset = (y + row) * (w + 1);
      for (let i = 0; i < spans.length; i += 2)
        if (b.prefix[offset + x + spans[i + 1]] !== b.prefix[offset + x + spans[i]]) return false;
    }
    return true;
  }
  function occupy(b: Board, m: Mask, x: number, y: number) {
    // Reserve conservative square clearance around the real silhouette.
    for (let row = 0; row < m.height; row++) {
      const spans = m.rows[row];
      for (let i = 0; i < spans.length; i += 2)
        for (let yy = Math.max(0, y + row - gap); yy <= Math.min(h - 1, y + row + gap); yy++)
          b.pixels.fill(
            1,
            yy * w + Math.max(0, x + spans[i] - gap),
            yy * w + Math.min(w, x + spans[i + 1] + gap),
          );
    }
    for (let yy = Math.max(0, y - gap); yy < Math.min(h, y + m.height + gap); yy++) {
      let sum = 0;
      for (let xx = 0; xx < w; xx++) {
        sum += b.pixels[yy * w + xx];
        b.prefix[yy * (w + 1) + xx + 1] = sum;
      }
    }
    b.maxX = Math.max(b.maxX, x + m.cols);
    b.maxY = Math.max(b.maxY, y + m.height);
  }
  // Favor contact with already-reserved clearance at equal blank area. Sample
  // the perimeter of each raster span, including open concavities, using prefix
  // sums. No collision decision depends on this heuristic score.
  function contact(b: Board, m: Mask, x: number, y: number) {
    let value = 0;
    for (let row = 0; row < m.height; row += 2) {
      const spans = m.rows[row];
      for (const delta of [-gap - 1, 0, gap + 1]) {
        const yy = y + row + delta;
        if (yy < 0 || yy >= h) continue;
        const offset = yy * (w + 1);
        for (let i = 0; i < spans.length; i += 2) {
          const lo = Math.max(0, x + spans[i] - gap - 1),
            hi = Math.min(w, x + spans[i + 1] + gap + 1);
          value += b.prefix[offset + hi] - b.prefix[offset + lo];
        }
      }
    }
    return value;
  }
  for (const p of placed) {
    const source = parts.find((c) => c.part === p.part)!;
    while (boards.length < p.sheet) boards.push(board());
    occupy(
      boards[p.sheet - 1],
      mask(source.shape, p.rot, resolution),
      Math.round(p.x / resolution),
      Math.round(p.y / resolution),
    );
  }
  // The used sheet is scanned in full from the first copy: its free areas need not start at the origin.
  if (used && !boards.length) boards.push(board());
  const fixedIds = new Set(placed.map((p) => p.id));
  let fallbackSheets = 0;
  function fallback(part: NestCopy, c: { rot: number }) {
    if (used) {
      unplaced.push(part.part);
      return;
    }
    placed.push({
      id: part.id,
      part: part.part,
      x: margin * resolution,
      y: margin * resolution,
      rot: c.rot,
      sheet: boards.length + ++fallbackSheets,
    });
  }
  let expired = performance.now() >= options.deadline,
    ticks = 0;
  if (expired && !options.first) return null;
  for (const part of copies.filter((c) => !fixedIds.has(c.id))) {
    const all = choices.get(part.part)!;
    if (!all.length) {
      unplaced.push(part.part);
      continue;
    }
    if (expired) {
      fallback(part, all[0]);
      continue;
    }
    let chosen: {
      sheet: number;
      x: number;
      y: number;
      rot: number;
      m: Mask;
      area: number;
      contact: number;
    } | null = null;
    for (let index = 0; index <= boards.length && !(used && index > 0); index++) {
      const b = boards[index] || board();
      if (expired) {
        break;
      }
      for (let oi = 0; oi < all.length; oi++) {
        const c = all[(oi + Math.floor((all.length * options.rotationOffset) / 4)) % all.length];
        const m = c.mask,
          key = part.part + ':' + c.rot,
          before = chosen;
        let tested = 0;
        if (boards[index] && b.noFit.has(key)) continue;
        for (let y = margin; y <= h - margin - m.height; y++) {
          if (
            chosen &&
            Math.max(b.maxX, margin + m.cols) * Math.max(b.maxY, y + m.height) > chosen.area
          )
            break;
          for (let x = margin; x <= w - margin - m.cols; x++) {
            if ((++ticks & 2047) === 0 && performance.now() >= options.deadline) {
              expired = true;
              break;
            }
            const area = Math.max(b.maxX, x + m.cols) * Math.max(b.maxY, y + m.height);
            if (chosen && (area > chosen.area || (!options.contact && area === chosen.area)))
              continue;
            if (chosen && ++tested > 150000) break; // cap refinement only after a fit exists
            if (!fits(b, m, x, y)) continue;
            const touch = options.contact ? contact(b, m, x, y) : 0;
            if (!chosen || area < chosen.area || touch > chosen.contact)
              chosen = { sheet: index, x, y, rot: c.rot, m, area, contact: touch };
          }
          if (expired || tested > 150000 || !boards[index]) break;
        }
        if (expired) break;
        if (boards[index] && !before && !chosen) b.noFit.add(key);
      }
      if (expired && !options.first) return null;
      if (chosen) {
        if (!boards[index]) boards.push(b);
        break;
      }
      if (expired && !boards[index]) {
        break;
      }
    }
    if (!chosen) {
      if (expired) {
        fallback(part, all[0]);
        continue;
      }
      unplaced.push(part.part);
      continue;
    }
    const a = chosen;
    occupy(boards[a.sheet], a.m, a.x, a.y);
    placed.push({
      id: part.id,
      part: part.part,
      x: a.x * resolution,
      y: a.y * resolution,
      rot: a.rot,
      sheet: a.sheet + 1,
    });
  }
  return { placed, unplaced, sheetCount: Math.max(1, boards.length + fallbackSheets), resolution };
}
