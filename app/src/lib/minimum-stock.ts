import type { Placement, Stock } from './model';
import { rotated, type Shape } from './shapes';

export type MinimumBlank = {
  sheet: number;
  widthMm: number;
  heightMm: number;
  thicknessMm: number;
};

/** Smallest blank for each occupied sheet with the posted layout's lower-left origin fixed.
 * Placements already include the gaps between parts. Only the stock edge margin applies outside
 * a rotated footprint, just as it does in crossesMargin. Dimensions stay unrounded in mm. */
export function minimumStock(
  stock: Pick<Stock, 'w' | 'h' | 't' | 'margin'>,
  placed: Pick<Placement, 'x' | 'y' | 'rot' | 'part' | 'sheet'>[],
  parts: { id: string; geometry: Shape }[],
): MinimumBlank[] | null {
  if (
    !stock ||
    ![stock.w, stock.h, stock.t].every((v) => Number.isFinite(v) && v > 0) ||
    !Number.isFinite(stock.margin) ||
    stock.margin < 0 ||
    !Array.isArray(placed) ||
    !placed.length ||
    !Array.isArray(parts)
  )
    return null;

  const shapes = new Map<string, Shape>();
  for (const part of parts) {
    const g = part?.geometry;
    if (
      !part?.id ||
      shapes.has(part.id) ||
      !g ||
      ![g.w, g.h].every((v) => Number.isFinite(v) && v > 0) ||
      (g.triangles != null &&
        (!Array.isArray(g.triangles) ||
          g.triangles.some(
            (t) => !Array.isArray(t) || t.length !== 6 || !t.every(Number.isFinite),
          )))
    )
      return null;
    shapes.set(part.id, g);
  }

  const blanks = new Map<number, MinimumBlank>();
  for (const p of placed) {
    const g = shapes.get(p?.part);
    if (
      !g ||
      !Number.isInteger(p.sheet) ||
      p.sheet < 1 ||
      p.sheet > 300 ||
      ![p.x, p.y, p.rot].every(Number.isFinite) ||
      p.rot < 0 ||
      p.rot >= 360
    )
      return null;
    // An older w/h-only footprint gives exact extents at right angles. At any other angle its
    // rectangle could be larger than the rotated part, so an exact minimum isn't available.
    if (!g.triangles?.length && p.rot % 90 !== 0) return null;
    const b = rotated(g, p.rot);
    const widthMm = p.x + b.w + stock.margin;
    const heightMm = p.y + b.h + stock.margin;
    // Match the floating-point tolerance of the saved layout's edge test.
    const e = 1e-6;
    if (
      !(b.w > 0 && b.h > 0) ||
      p.x < stock.margin - e ||
      p.y < stock.margin - e ||
      widthMm > stock.w + e ||
      heightMm > stock.h + e
    )
      return null;
    const previous = blanks.get(p.sheet);
    blanks.set(p.sheet, {
      sheet: p.sheet,
      widthMm: Math.max(previous?.widthMm ?? 0, widthMm),
      heightMm: Math.max(previous?.heightMm ?? 0, heightMm),
      thicknessMm: stock.t,
    });
  }
  return [...blanks.values()].sort((a, b) => a.sheet - b.sheet);
}
