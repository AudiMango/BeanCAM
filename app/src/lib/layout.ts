import { rotated, shapeConflict, effectiveGap } from './shapes';
import type { Placement, Stock } from './model';
import { usedSheetConflict } from './used-sheet';

export type Footprint = { w: number; h: number; triangles?: number[][] };
export type Layout = { stock: Stock; placed: Placement[]; sheetCount: number };
export type History = { past: Layout[]; present: Layout; future: Layout[] };
export type LayoutAction =
  | { type: 'commit' | 'reset' | 'preview'; value: Layout }
  | { type: 'finish'; before: Layout }
  | { type: 'stock'; value: Stock }
  | { type: 'clearance'; value: Partial<Stock> }
  | { type: 'arrange'; placed: Placement[]; sheetCount: number }
  | { type: 'undo' }
  | { type: 'redo' };
export const initialHistory = (value: Layout): History => ({
  past: [],
  present: value,
  future: [],
});
// Stock size and settings are not arrangement edits: they never become undo steps,
// and undo/redo keep the current stock.
export function layoutReducer(state: History, action: LayoutAction): History {
  if (action.type === 'reset') return initialHistory(action.value);
  if (action.type === 'stock')
    return { ...state, present: { ...state.present, stock: action.value } };
  if (action.type === 'clearance')
    return {
      ...state,
      present: { ...state.present, stock: { ...state.present.stock, ...action.value } },
    };
  // A finished nest replaces the arrangement on the current stock (one undo step; the placed array is kept as given).
  if (action.type === 'arrange') {
    const value = { ...state.present, placed: action.placed, sheetCount: action.sheetCount };
    return JSON.stringify(value) === JSON.stringify(state.present)
      ? { ...state, present: value }
      : { past: [...state.past, state.present].slice(-100), present: value, future: [] };
  }
  if (action.type === 'preview') return { ...state, present: action.value };
  if (action.type === 'undo') {
    const previous = state.past.at(-1);
    return previous
      ? {
          past: state.past.slice(0, -1),
          present: { ...previous, stock: state.present.stock },
          future: [state.present, ...state.future],
        }
      : state;
  }
  if (action.type === 'redo') {
    const next = state.future[0];
    return next
      ? {
          past: [...state.past, state.present].slice(-100),
          present: { ...next, stock: state.present.stock },
          future: state.future.slice(1),
        }
      : state;
  }
  const before = action.type === 'finish' ? action.before : state.present;
  const value = action.type === 'finish' ? state.present : action.value;
  if (JSON.stringify(before) === JSON.stringify(value)) return state;
  return { past: [...state.past, before].slice(-100), present: value, future: [] };
}
export function bounds(p: Placement, g: Footprint) {
  return rotated(g, p.rot);
}
export function crossesMargin(p: Placement, g: Footprint, s: Stock) {
  const b = bounds(p, g),
    e = 1e-6;
  return (
    p.x < s.margin - e ||
    p.y < s.margin - e ||
    p.x + b.w > s.w - s.margin + e ||
    p.y + b.h > s.h - s.margin + e
  );
}
export function move(
  p: Placement,
  g: Footprint,
  s: Stock,
  x: number,
  y: number,
  snap: number,
): Placement {
  const b = bounds(p, g),
    round = (n: number) => (snap > 0 ? Math.round(n / snap) * snap : n);
  return {
    ...p,
    x: +Math.max(0, Math.min(Math.max(0, s.w - b.w), round(x))).toFixed(4),
    y: +Math.max(0, Math.min(Math.max(0, s.h - b.h), round(y))).toFixed(4),
  };
}
// Search envelope corners so adding a copy does not disturb reviewed placements.
export function findSpace(
  part: string,
  geo: Record<string, Footprint>,
  layout: Layout,
  sheet: number,
): Placement | null {
  const g = geo[part];
  if (!g) return null;
  const peers = layout.placed.filter((p) => p.sheet === sheet),
    s = layout.stock,
    gap = effectiveGap(s);
  const xs = [s.margin, ...peers.map((p) => p.x + bounds(p, geo[p.part]).w + gap)].sort(
    (a, b) => a - b,
  );
  const ys = [s.margin, ...peers.map((p) => p.y + bounds(p, geo[p.part]).h + gap)].sort(
    (a, b) => a - b,
  );
  // On a used sheet the free corners are rarely beside another part: also try a coarse grid.
  if (s.usedSheet)
    for (const [list, size] of [
      [xs, s.w],
      [ys, s.h],
    ] as const)
      for (let v = s.margin, step = Math.max(5, size / 60); v < size; v += step) list.push(v);
  for (const rot of s.rotations || [0, 90, 180, 270])
    for (const y of ys)
      for (const x of xs) {
        const p = { id: '', part, x, y, sheet, rot };
        if (
          !crossesMargin(p, g, s) &&
          !usedSheetConflict(p, g, s) &&
          !peers.some((b) => shapeConflict(p, g, b, geo[b.part], gap))
        )
          return p;
      }
  return null;
}
