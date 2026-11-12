import { newId } from './new-id';
import type { Placement, Stock } from './model';
import type { Shape, Mask } from './shapes';
import { effectiveGap, mask } from './shapes';
export type NestPart = { id: string; shape: Shape };
export type NestRequest = { parts: NestPart[]; qty: Record<string, number>; stock: Stock };
export type NestResult = {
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
export function nest({ parts, qty, stock }: NestRequest): NestResult {
  if (
    ![stock.w, stock.h, stock.t].every((n) => Number.isFinite(n) && n > 0 && n <= 10000) ||
    ![stock.gap, stock.margin].every((n) => Number.isFinite(n) && n >= 0 && n <= 10000)
  )
    throw Error('Invalid stock settings');
  const requested = Object.values(qty);
  if (
    requested.some((n) => !Number.isInteger(n) || n < 0 || n > 100) ||
    requested.reduce((a, b) => a + b, 0) > 300
  )
    throw Error('Maximum 100 copies per part and 300 total');
  if (Object.entries(qty).some(([id, n]) => n > 0 && !parts.some((p) => p.id === id)))
    throw Error('A requested source part is missing');
  parts = parts.filter((p) => qty[p.id] > 0);
  const resolution = Math.max(1, Math.ceil(Math.sqrt((stock.w * stock.h) / 500000) * 2) / 2),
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
  const choices = new Map(
    parts.map((p) => [
      p.id,
      rotations
        .map((rot) => ({ rot, mask: mask(p.shape, rot, resolution) }))
        .filter((c) => c.mask.cols <= w - 2 * margin && c.mask.height <= h - 2 * margin),
    ]),
  );
  const copies = parts
    .flatMap((p) => Array.from({ length: qty[p.id] || 0 }, () => p))
    .sort((a, b) => b.shape.w * b.shape.h - a.shape.w * a.shape.h);
  if (copies.length > 300) throw Error('Maximum 300 copies per setup');
  const boards: Board[] = [],
    placed: Placement[] = [],
    unplaced: string[] = [];
  function board(): Board {
    return {
      pixels: new Uint8Array(w * h),
      prefix: new Uint32Array((w + 1) * h),
      maxX: 0,
      maxY: 0,
      noFit: new Set(),
    };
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
    for (let yy = 0; yy < h; yy++) {
      let sum = 0;
      for (let xx = 0; xx < w; xx++) {
        sum += b.pixels[yy * w + xx];
        b.prefix[yy * (w + 1) + xx + 1] = sum;
      }
    }
    b.maxX = Math.max(b.maxX, x + m.cols);
    b.maxY = Math.max(b.maxY, y + m.height);
  }
  for (const part of copies) {
    const options = choices.get(part.id)!;
    if (!options.length) {
      unplaced.push(part.id);
      continue;
    }
    let chosen: { sheet: number; x: number; y: number; rot: number; m: Mask; area: number } | null =
      null;
    for (let index = 0; index <= boards.length; index++) {
      const b = boards[index] || board();
      for (const c of options) {
        const m = c.mask,
          key = part.id + ':' + c.rot,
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
            const area = Math.max(b.maxX, x + m.cols) * Math.max(b.maxY, y + m.height);
            if (chosen && area >= chosen.area) continue;
            if (chosen && ++tested > 150000) break; // cap refinement only after a fit exists
            if (!fits(b, m, x, y)) continue;
            chosen = { sheet: index, x, y, rot: c.rot, m, area };
          }
          if (tested > 150000 || !boards[index]) break;
        }
        if (boards[index] && !before && !chosen) b.noFit.add(key);
      }
      if (chosen) {
        if (!boards[index]) boards.push(b);
        break;
      }
    }
    if (!chosen) {
      unplaced.push(part.id);
      continue;
    }
    const a = chosen;
    occupy(boards[a.sheet], a.m, a.x, a.y);
    placed.push({
      id: newId(),
      part: part.id,
      x: a.x * resolution,
      y: a.y * resolution,
      rot: a.rot,
      sheet: a.sheet + 1,
    });
  }
  return { placed, unplaced, sheetCount: Math.max(1, boards.length), resolution };
}
