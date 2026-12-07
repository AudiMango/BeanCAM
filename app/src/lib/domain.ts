import { crossesMargin } from './layout';
import { shapeConflict, effectiveGap } from './shapes';
import { nest } from './nesting';
import type { Part, Setup, Stock } from './model';
import { plateOrientation } from './plate-orientation';
import { usedSheetConflict, validUsedSheet } from './used-sheet';
export function geometry(p: Part) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  for (const m of p.meshes)
    for (let i = 0; i < m.positions.length; i++) {
      const a = i % 3,
        v = m.positions[i];
      if (!Number.isFinite(v)) throw Error('Invalid geometry');
      min[a] = Math.min(min[a], v);
      max[a] = Math.max(max[a], v);
    }
  if (!min.every(Number.isFinite)) throw Error('Empty geometry');
  const axes = [0, 1, 2].sort((a, b) => max[b] - min[b] - (max[a] - min[a]));
  // Face recessed floors and countersink slopes upward. Swap the in-plane axes
  // with the thickness sign so the transform stays a rotation, never a mirror.
  const orientation = plateOrientation(p, axes[2], min, max);
  const handedness = () =>
    (axes[0] === 0 && axes[1] === 1) ||
    (axes[0] === 1 && axes[1] === 2) ||
    (axes[0] === 2 && axes[1] === 0)
      ? 1
      : -1;
  if (orientation.side && orientation.side !== handedness())
    [axes[0], axes[1]] = [axes[1], axes[0]];
  const a = axes[0],
    b = axes[1],
    c = axes[2],
    sign = handedness();
  let paths: string[] = [],
    triangles: number[][] = [];
  for (const m of p.meshes)
    for (let i = 0; i < m.indices.length; i += 3) {
      const pts = m.indices
        .slice(i, i + 3)
        .map((k) => [m.positions[k * 3 + a] - min[a], m.positions[k * 3 + b] - min[b]]);
      if (
        Math.abs(
          (pts[1][0] - pts[0][0]) * (pts[2][1] - pts[0][1]) -
            (pts[2][0] - pts[0][0]) * (pts[1][1] - pts[0][1]),
        ) > 0.00001
      ) {
        const area =
          (pts[1][0] - pts[0][0]) * (pts[2][1] - pts[0][1]) -
          (pts[2][0] - pts[0][0]) * (pts[1][1] - pts[0][1]);
        const ordered = area < 0 ? [pts[0], pts[2], pts[1]] : pts;
        paths.push('M' + ordered.map((v) => v.join(',')).join('L') + 'Z');
        triangles.push(pts.flat());
      }
    }
  return {
    w: max[a] - min[a],
    h: max[b] - min[b],
    t: max[c] - min[c],
    path: paths.join(''),
    triangles,
    axes,
    sign,
    min,
    max,
    orientation,
  };
}
/** Stock must match part thickness. Plate-recipe jobs (an operation template is
 * selected) are recognised in Fusion only when stock and part agree within 0.01 mm. */
export const thicknessTolerance = (strict: boolean) => (strict ? 0.01 : 0.15);
const both = (mm: number) => `${mm.toFixed(2)} mm (${(mm / 25.4).toFixed(3)} in)`;
export function thicknessIssue(name: string, part: number, stock: number, strict: boolean) {
  return Math.abs(part - stock) > thicknessTolerance(strict)
    ? `${name}: the part is ${both(part)} thick but the stock is ${both(stock)}. Use part thickness or choose matching stock.`
    : null;
}
export function validSetup(value: unknown): asserts value is Setup {
  const s = value as Setup;
  if (!s || !s.stock || !s.qty || !Array.isArray(s.placed)) throw Error('Invalid setup');
  if (
    s.machining?.onePathManufacturing !== undefined &&
    typeof s.machining.onePathManufacturing !== 'boolean'
  )
    throw Error('Invalid one path manufacturing option');
  if (
    s.stock.cutterStrategy !== undefined &&
    !['minimise-tool-changes', 'maximum-diameter'].includes(s.stock.cutterStrategy)
  )
    throw Error('Invalid cutter strategy');
  for (const k of ['w', 'h', 't', 'gap', 'margin'] as const) {
    const v = s.stock[k];
    if (!Number.isFinite(v) || v < (k === 'gap' || k === 'margin' ? 0 : 0.001) || v > 10000)
      throw Error(`Invalid stock ${k}`);
  }
  if (s.stock.usedSheet !== undefined) validUsedSheet(s.stock.usedSheet);
  if (
    s.sheetCount !== undefined &&
    (!Number.isInteger(s.sheetCount) ||
      s.sheetCount < 1 ||
      s.sheetCount > 300 ||
      s.placed.some((p) => p.sheet > s.sheetCount!))
  )
    throw Error('Invalid sheet count');
  if (typeof s.stock.material !== 'string' || s.stock.material.length > 100)
    throw Error('Invalid material');
  let count = 0;
  for (const [id, n] of Object.entries(s.qty)) {
    if (typeof id !== 'string' || !Number.isInteger(n) || n < 0 || n > 100)
      throw Error('Quantity must be a whole number from 0 to 100');
    count += n;
  }
  if (count > 300) throw Error('Maximum 300 copies per setup');
  if (
    s.stock.rotations &&
    (!Array.isArray(s.stock.rotations) ||
      !s.stock.rotations.length ||
      s.stock.rotations.length > 24 ||
      s.stock.rotations.some((r) => !Number.isFinite(r) || r < 0 || r >= 360))
  )
    throw Error('Invalid allowed rotations');
  if (
    s.stock.minimumWeb !== undefined &&
    (!Number.isFinite(s.stock.minimumWeb) || s.stock.minimumWeb < 0 || s.stock.minimumWeb > 1000)
  )
    throw Error('Invalid minimum web');
  if (s.stock.operations !== undefined) {
    if (!Array.isArray(s.stock.operations) || s.stock.operations.length > 30)
      throw Error('Invalid spacing operations');
    for (const o of s.stock.operations) {
      if (
        typeof o.name !== 'string' ||
        o.name.length > 100 ||
        typeof o.external !== 'boolean' ||
        ![o.diameter, o.radialAllowance, o.leadReach].every(
          (n) => Number.isFinite(n) && n >= 0 && n <= 1000,
        )
      )
        throw Error('Invalid tool clearance settings');
    }
  }
  const ids = new Set();
  for (const p of s.placed) {
    if (
      typeof p.id !== 'string' ||
      typeof p.part !== 'string' ||
      ids.has(p.id) ||
      ![p.x, p.y].every(Number.isFinite) ||
      !Number.isFinite(p.rot) ||
      p.rot < 0 ||
      p.rot >= 360 ||
      !Number.isInteger(p.sheet) ||
      p.sheet < 1 ||
      p.sheet > 300
    )
      throw Error('Invalid placement');
    ids.add(p.id);
  }
}
export function problems(
  s: Setup,
  parts: Part[],
  prepared?: Record<string, ReturnType<typeof geometry>>,
) {
  validSetup(s);
  const errors: string[] = [];
  const byId = Object.fromEntries(parts.map((p) => [p.id, p]));
  const geo =
    prepared ||
    Object.fromEntries(
      parts
        .filter((p) => s.qty[p.id] > 0 || s.placed.some((q) => q.part === p.id))
        .map((p) => [p.id, geometry(p)]),
    );
  let count = 0;
  const strict = Boolean((s as { machining?: { profile?: string } }).machining?.profile);
  for (const [id, n] of Object.entries(s.qty)) {
    if (!n) continue;
    count += n;
    const p = byId[id];
    if (!p) {
      errors.push('A source part is missing.');
      continue;
    }
    const g = geo[p.id];
    if (g.orientation?.issue) errors.push(`${p.name}: ${g.orientation.issue}`);
    const thickness = thicknessIssue(p.name, g.t, s.stock.t, strict);
    if (thickness) errors.push(thickness);
    const copies = s.placed.filter((p) => p.part === id).length;
    if (copies !== n)
      errors.push(
        `${p.name}: ${copies < n ? 'some copies are not placed' : 'more copies are placed than requested'}.`,
      );
  }
  if (s.stock.operations?.some((o) => o.external && o.diameter <= 0))
    errors.push('Enter a cutter diameter for every outside operation.');
  for (const p of s.placed)
    if (!(s.stock.rotations || [0, 90, 180, 270]).some((r) => Math.abs(r - p.rot) < 1e-6))
      errors.push('A part uses a rotation that is not permitted.');
  if (!count) errors.push('Select at least one part.');
  const boxes = s.placed.filter((p) => {
    if (!byId[p.part]) {
      errors.push('A placement references a missing part.');
      return false;
    }
    if (!(s.qty[p.part] > 0)) errors.push('A placement was not requested.');
    return true;
  });
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    const ga = geo[a.part];
    if (crossesMargin(a, ga, s.stock)) errors.push('A part crosses the stock margin.');
    else if (usedSheetConflict(a, ga, s.stock))
      errors.push('A part is off the used sheet or too close to its edge or an old cutout.');
    if (s.stock.usedSheet && a.sheet > 1)
      errors.push('A used sheet is one sheet. Move every part to sheet 1 or use fewer copies.');
    for (const b of boxes.slice(i + 1))
      if (shapeConflict(a, ga, b, geo[b.part], effectiveGap(s.stock)))
        errors.push('Part shapes or machining clearances overlap.');
  }
  return [...new Set(errors)];
}
// Same shape-nesting engine for direct/server callers and the browser worker.
export function arrange(parts: Part[], qty: Record<string, number>, stock: Stock) {
  validSetup({ qty, stock, placed: [] });
  return nest({ parts: parts.map((p) => ({ id: p.id, shape: geometry(p) })), qty, stock });
}
