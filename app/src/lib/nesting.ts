import { newId } from './new-id';
import type { Placement, Stock } from './model';
import { effectiveGap, mask, rotated, shapeConflict, type Shape } from './shapes';
import { crossesMargin } from './layout';
import { usedSheetConflict } from './used-sheet';
import { nestingPass, type NestCopy, type PassResult } from './nesting-pass';

export type NestPart = { id: string; shape: Shape };
export type NestRequest = {
  parts: NestPart[];
  qty: Record<string, number>;
  stock: Stock;
  initial?: Placement[];
  search?: { timeMs?: number; iterations?: number };
};
export type NestResult = PassResult & {
  search: {
    iterations: number;
    improvements: number;
    elapsedMs: number;
    stopped: 'time' | 'stalled' | 'iterations';
  };
};

/** Place every requested copy first, then minimize sheets, then total blank area.
 * Blank dimensions retain the origin and include the edge margin exactly once. */
function score(layout: PassResult, shapes: Map<string, Shape>, stock: Stock) {
  const sheets = new Map<number, { x: number; y: number }>();
  for (const p of layout.placed) {
    const b = rotated(shapes.get(p.part)!, p.rot),
      s = sheets.get(p.sheet) || { x: 0, y: 0 };
    s.x = Math.max(s.x, p.x + b.w + stock.margin);
    s.y = Math.max(s.y, p.y + b.h + stock.margin);
    sheets.set(p.sheet, s);
  }
  return [
    layout.unplaced.length,
    layout.sheetCount,
    [...sheets.values()].reduce((sum, b) => sum + b.x * b.y, 0),
    [...sheets.values()].reduce((sum, b) => sum + b.x + b.y, 0),
  ];
}
function better(a: number[], b: number[]) {
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 1e-6) return a[i] < b[i];
  return false;
}

/** Remove coarse-grid padding without weakening the editor/server clearance
 * check. Only move toward the origin: sheet count and blank area cannot grow.
 * This is bounded local compaction, not an exact polygon packing solver. */
function compact(layout: PassResult, shapes: Map<string, Shape>, stock: Stock, deadline: number) {
  const placed = layout.placed.map((p) => ({ ...p })),
    gap = effectiveGap(stock);
  for (let pass = 0; pass < 2; pass++)
    for (const axis of ['x', 'y'] as const)
      for (const p of [...placed].sort((a, b) => a[axis] - b[axis])) {
        const shape = shapes.get(p.part)!;
        const fits = (value: number) => {
          const candidate = { ...p, [axis]: value };
          return (
            !crossesMargin(candidate, shape, stock) &&
            !usedSheetConflict(candidate, shape, stock) &&
            placed.every(
              (other) =>
                other === p ||
                // Fractional placements can round the raster row window
                // differently in each direction. Accept either iteration order.
                (!shapeConflict(candidate, shape, other, shapes.get(other.part)!, gap) &&
                  !shapeConflict(other, shapes.get(other.part)!, candidate, shape, gap)),
            )
          );
        };
        if (performance.now() >= deadline) return { ...layout, placed };
        if (fits(stock.margin)) {
          p[axis] = stock.margin;
          continue;
        }
        // Search at hundredth-mm increments, always retaining the last verified
        // position. Concavities can have disconnected free space; every accepted
        // position still gets the full check, even when bisection misses a fit.
        let low = 0,
          high = Math.ceil((p[axis] - stock.margin) * 100);
        while (high - low > 1) {
          if (performance.now() >= deadline) return { ...layout, placed };
          const middle = Math.floor((low + high) / 2),
            value = +(stock.margin + middle / 100).toFixed(4);
          if (value < p[axis] && fits(value)) {
            p[axis] = value;
            high = middle;
          } else low = middle;
        }
      }
  return { ...layout, placed };
}

/** Bounded, repeatable multi-start search. A timed-out trial never replaces a
 * complete incumbent. Callback updates are complete layouts, safe to retain. */
export function nest(
  { parts, qty, stock, search, initial }: NestRequest,
  onImprovement?: (result: NestResult) => void,
): NestResult {
  const started = performance.now(),
    timeMs = search?.timeMs ?? 8000,
    limit = search?.iterations ?? 32,
    finishDeadline = started + timeMs,
    // Reserve part of the existing budget for removing coarse-raster padding.
    deadline = finishDeadline - Math.min(1000, timeMs / 4);
  if (
    !Number.isFinite(timeMs) ||
    timeMs < 0 ||
    timeMs > 30000 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 128
  )
    throw Error('Invalid nesting search budget');
  const requested = Object.values(qty);
  if (
    requested.some((n) => !Number.isInteger(n) || n < 0 || n > 100) ||
    requested.reduce((a, b) => a + b, 0) > 300
  )
    throw Error('Maximum 100 copies per part and 300 total');
  if (Object.entries(qty).some(([id, n]) => n > 0 && !parts.some((p) => p.id === id)))
    throw Error('A requested source part is missing');
  if (new Set(parts.map((p) => p.id)).size !== parts.length) throw Error('Duplicate source part');
  parts = parts.filter((p) => qty[p.id] > 0);
  const shapes = new Map(parts.map((p) => [p.id, p.shape]));
  // A repeated Auto arrange continues from a reviewed, valid layout. Invalid
  // manual edits are not an incumbent and are repaired by the ordinary search.
  const allowed = stock.rotations || [0, 90, 180, 270];
  const validInitial =
    initial?.length &&
    new Set(initial.map((p) => p.id)).size === initial.length &&
    parts.every((p) => initial.filter((q) => q.part === p.id).length === qty[p.id]) &&
    initial.every(
      (p, i) =>
        shapes.has(p.part) &&
        typeof p.id === 'string' &&
        [p.x, p.y, p.rot].every(Number.isFinite) &&
        Number.isInteger(p.sheet) &&
        p.sheet > 0 &&
        p.sheet <= 300 &&
        allowed.includes(p.rot) &&
        !crossesMargin(p, shapes.get(p.part)!, stock) &&
        (!stock.usedSheet || p.sheet === 1) &&
        !usedSheetConflict(p, shapes.get(p.part)!, stock) &&
        initial
          .slice(i + 1)
          .every(
            (q) =>
              !shapes.has(q.part) ||
              !shapeConflict(p, shapes.get(p.part)!, q, shapes.get(q.part)!, effectiveGap(stock)),
          ),
    );
  const copies: NestCopy[] = parts
    .flatMap((p) =>
      Array.from({ length: qty[p.id] }, (_, i) => ({
        id: validInitial ? initial!.filter((q) => q.part === p.id)[i].id : newId(),
        part: p.id,
        shape: p.shape,
      })),
    )
    .sort((a, b) => b.shape.w * b.shape.h - a.shape.w * a.shape.h);
  // A cardinal-angle seed arrives quickly. Fine angles join the improvement
  // passes without making the first usable layout wait for every raster.
  const cardinal = stock.rotations?.filter((r) => r % 90 === 0);
  const seedStock = cardinal?.length ? { ...stock, rotations: cardinal } : stock;
  let best = nestingPass(copies, seedStock, {
      deadline,
      first: true,
      contact: false,
      rotationOffset: 0,
    })!,
    bestScore = score(best, shapes, stock),
    iterations = 1,
    improvements = 0,
    stale = 0;
  if (validInitial) {
    const saved = {
      placed: initial!,
      unplaced: [],
      sheetCount: Math.max(...initial!.map((p) => p.sheet)),
      resolution: best.resolution,
    };
    const value = score(saved, shapes, stock);
    if (better(value, bestScore)) {
      best = saved;
      bestScore = value;
    }
  }
  const result = (stopped: NestResult['search']['stopped']): NestResult => ({
    ...best,
    search: {
      iterations,
      improvements,
      elapsedMs: Math.round(performance.now() - started),
      stopped,
    },
  });
  const finish = (stopped: NestResult['search']['stopped']) => {
    const candidate = compact(best, shapes, stock, finishDeadline),
      value = score(candidate, shapes, stock);
    if (better(value, bestScore)) {
      best = candidate;
      bestScore = value;
      improvements++;
      onImprovement?.(result(stopped));
    }
    return result(stopped);
  };
  onImprovement?.(result('iterations'));
  if (!copies.length || limit === 1) return finish('iterations');
  if (performance.now() >= deadline) return finish('time');
  const areas = new Map(
    parts.map((p) => [
      p.id,
      mask(p.shape, 0, best.resolution).rows.reduce(
        (sum, row) => sum + row.reduce((n, x, i) => n + (i % 2 ? x : -x), 0),
        0,
      ),
    ]),
  );
  const filled = [...copies].sort((a, b) => areas.get(b.part)! - areas.get(a.part)!);
  const byCopy = new Map(copies.map((p) => [p.id, p]));
  let seed = 0x9e3779b9;
  if (validInitial)
    for (const p of initial!)
      seed = Math.imul(seed ^ Math.round((p.x + p.y * 31 + p.rot * 997) * 10), 16777619);
  const random = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
  let expired = performance.now() >= deadline;
  let refine = 0;
  while (iterations < limit && stale < 10 && !expired) {
    const trial = iterations;
    const order =
      trial < 8
        ? [...(trial < 5 ? filled : copies)]
        : best.placed
            .map((p) => byCopy.get(p.id)!)
            .concat(copies.filter((c) => !best.placed.some((p) => p.id === c.id)));
    if (trial >= 8)
      for (let j = 0; j < Math.max(1, Math.ceil(order.length / 5)); j++) {
        const a = Math.floor(random() * order.length),
          b = Math.floor(random() * order.length);
        [order[a], order[b]] = [order[b], order[a]];
      }
    // Greedy placement on the whole sheet can commit to a wide arrangement too
    // early. Search narrower strips as well; these are trial bounds within the
    // actual sheet, not a change to the saved stock or another margin.
    const strip = Math.max(
      2 * stock.margin + 2 * best.resolution,
      Math.sqrt((bestScore[2] / best.sheetCount) * 0.75),
    );
    const trialStock =
      trial % 4 === 2
        ? { ...stock, w: Math.min(stock.w, strip) }
        : trial % 4 === 3
          ? { ...stock, h: Math.min(stock.h, strip) }
          : stock;
    // Periodically remove and reinsert one copy while keeping all its neighbors.
    // Smaller parts get first access to open concavities that a greedy pass missed.
    const local =
      trial >= 4 &&
      trial % 3 === 1 &&
      !best.unplaced.length &&
      best.placed.every(
        (p) =>
          Math.abs(p.x / best.resolution - Math.round(p.x / best.resolution)) < 1e-6 &&
          Math.abs(p.y / best.resolution - Math.round(p.y / best.resolution)) < 1e-6,
      );
    const target = local
      ? [...best.placed].sort((a, b) => areas.get(a.part)! - areas.get(b.part)!)[
          refine++ % best.placed.length
        ]
      : undefined;
    const candidate = nestingPass(order, local ? stock : trialStock, {
      deadline,
      first: false,
      contact: local || (trial >= 8 && trial % 3 === 2),
      rotationOffset: trial % 4 === 2 || trial % 4 === 3 ? 0 : [0, 2, 1, 3][trial % 4],
      resolution: best.resolution,
      fixed: target ? best.placed.filter((p) => p.id !== target.id) : undefined,
    });
    if (!candidate) {
      expired = true;
      break;
    }
    iterations++;
    const value = score(candidate, shapes, stock);
    if (
      better(value, bestScore) ||
      (local &&
        !better(bestScore, value) &&
        candidate.placed.some((p) => {
          const old = best.placed.find((q) => q.id === p.id)!;
          return p.x !== old.x || p.y !== old.y || p.rot !== old.rot;
        }))
    ) {
      best = candidate;
      bestScore = value;
      improvements++;
      stale = 0;
      onImprovement?.(result('iterations'));
    } else stale++;
    expired = performance.now() >= deadline;
  }
  return finish(expired ? 'time' : stale >= 10 ? 'stalled' : 'iterations');
}
