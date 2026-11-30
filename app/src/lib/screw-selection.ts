import type { HoleResult, ScrewSettings } from './screw-check';
import { rotated, type Shape } from './shapes';

/** Historical runs installed every clear hole; never rewrite their saved plan. */
export const screwSelected = (hole: {
  selected?: boolean;
  safe: boolean;
  counterbored?: boolean;
}) => !hole.counterbored && (hole.selected ?? hole.safe);

type Point = { x: number; y: number };
type Geometry = Shape & { t?: number };
export type ScrewPlan = {
  selected: number;
  fallback: number;
  /** Geometry/material heuristic, frozen for explanation; not a strength certification. */
  supportRadius?: number;
  issues: string[];
};
const squareDistance = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** Uniform projected-material samples, unioned so tessellation density and top/bottom faces
 * do not bias pressure distribution. Keep open concavities and enclosed cutouts. Each cell
 * intersects material; its centre has at most a cell-diagonal of geometric uncertainty. */
function materialSamples(g: Geometry): { points: Point[]; area: number } | null {
  if (!(g.w > 0 && g.h > 0) || !g.triangles?.length) return null;
  const cell = Math.max(g.w, g.h) / 80;
  const cols = Math.ceil(g.w / cell),
    rows = Math.ceil(g.h / cell);
  const occupied = new Uint8Array(cols * rows);
  for (const t of g.triangles) {
    if (t.length !== 6 || !t.every(Number.isFinite)) return null;
    const vertices = [
      { x: t[0], y: t[1] },
      { x: t[2], y: t[3] },
      { x: t[4], y: t[5] },
    ];
    const start = Math.max(0, Math.floor(Math.min(t[1], t[3], t[5]) / cell));
    const end = Math.min(rows - 1, Math.floor(Math.max(t[1], t[3], t[5]) / cell));
    for (let y = start; y <= end; y++) {
      const xs: number[] = [];
      for (let i = 0; i < 3; i++) {
        const a = vertices[i],
          b = vertices[(i + 1) % 3];
        if (a.y >= y * cell && a.y <= (y + 1) * cell) xs.push(a.x);
        for (const edge of [y * cell, (y + 1) * cell])
          if ((a.y < edge && b.y > edge) || (b.y < edge && a.y > edge))
            xs.push(a.x + ((edge - a.y) * (b.x - a.x)) / (b.y - a.y));
      }
      if (!xs.length) continue;
      const left = Math.max(0, Math.floor(Math.min(...xs) / cell));
      const right = Math.min(cols - 1, Math.floor(Math.max(...xs) / cell));
      occupied.fill(1, y * cols + left, y * cols + right + 1);
    }
  }
  const points: Point[] = [];
  occupied.forEach((v, i) => {
    if (v) points.push({ x: ((i % cols) + 0.5) * cell, y: (Math.floor(i / cols) + 0.5) * cell });
  });
  return points.length ? { points, area: points.length * cell * cell } : null;
}

/** Select sparse, distributed support without changing a hole's collision classification.
 * Equal-area coverage balances pressure; the worst uncovered point protects small arms/tips
 * from being outvoted by a large body. A width/thickness scale adds support on slender/thin
 * parts. Polycarbonate uses a smaller scale than aluminum. These are explicit planning
 * heuristics: no clamp load, cutting force, modulus or structural deflection is asserted. */
export function selectScrews(
  holes: HoleResult[],
  placement: { x?: number; y?: number; rot?: number },
  geometry: Geometry | undefined,
  material: string,
  thickness: number | undefined,
  settings: ScrewSettings,
  /** The job's material type when known; older jobs are judged by the material's name. */
  kind?: 'metal' | 'plastic' | 'wood',
): ScrewPlan {
  for (const h of holes) h.selected = false;
  const shape = geometry && materialSamples(geometry);
  const positioned = [placement.x, placement.y, placement.rot].every(
    (n) => typeof n === 'number' && Number.isFinite(n),
  );
  const bounds = geometry && positioned ? rotated(geometry, placement.rot!) : null;
  const angle = ((placement.rot || 0) * Math.PI) / 180,
    c = Math.cos(angle),
    s = Math.sin(angle);
  const candidates = holes
    .filter((h) => !h.counterbored)
    .map((h) => {
      const x = h.x - (placement.x || 0) + (bounds?.minX || 0),
        y = h.y - (placement.y || 0) + (bounds?.minY || 0);
      return { hole: h, x: x * c + y * s, y: -x * s + y * c };
    })
    .sort((a, b) => a.x - b.x || a.y - b.y || a.hole.diameter - b.hole.diameter);
  const points = shape && positioned ? shape.points : candidates;
  const t = geometry?.t || thickness;
  const knownGeometry =
    !!shape && positioned && typeof t === 'number' && Number.isFinite(t) && t > 0;
  const aluminum = kind ? kind === 'metal' : /alumin|\b(?:6061|7075)\b/i.test(material);
  // Effective width is area / longest dimension, so narrow extensions cost more support.
  // Six width/thickness geometric means for metals, four for more flexible/unknown stock.
  const supportRadius = knownGeometry
    ? (aluminum ? 6 : 4) * Math.sqrt((shape!.area / Math.max(geometry!.w, geometry!.h)) * t!)
    : undefined;
  type Candidate = (typeof candidates)[number];
  let chosen: Candidate[] = [];
  const compatible = (a: Candidate, group: Candidate[]) =>
    group.every(
      (b) =>
        a !== b &&
        Math.sqrt(squareDistance(a, b)) + 1e-6 >=
          (Math.max(settings.headDiameter, a.hole.diameter) +
            Math.max(settings.headDiameter, b.hole.diameter)) /
            2 +
            settings.clearance * 2,
    );
  const score = (group: Candidate[]) => {
    if (!group.length || !points.length) return Infinity;
    let sum = 0,
      worst = 0;
    for (const p of points) {
      let nearest = Infinity;
      for (const h of group) nearest = Math.min(nearest, squareDistance(p, h));
      sum += nearest;
      worst = Math.max(worst, nearest);
    }
    return worst + sum / points.length;
  };
  const risk = (h: Candidate) => (h.hole.safe ? 0 : (h.hole.interferenceMm ?? Infinity));
  const bestAddition = (pool: Candidate[], minimum: boolean) => {
    let best: Candidate | undefined,
      bestScore = Infinity;
    for (const h of pool) {
      if (!compatible(h, chosen)) continue;
      const value = score([...chosen, h]);
      if (
        !best ||
        (minimum && risk(h) < risk(best) - 1e-6) ||
        ((!minimum || Math.abs(risk(h) - risk(best)) < 1e-6 || risk(h) === risk(best)) &&
          value < bestScore - 1e-6)
      ) {
        best = h;
        bestScore = value;
      }
    }
    return best;
  };
  const clear = candidates.filter((h) => h.hole.safe);
  // Two distinct, non-overlapping heads first. Prefer clear holes, then least interference.
  // A central hole can overlap both ends of an otherwise installable pair: do not let the
  // first greedy choice prevent the minimum when another pair is available.
  const pairs = (pool: Candidate[], partners: Candidate[]) =>
    pool.filter((h) => partners.some((other) => compatible(h, [other])));
  const clearPairs = pairs(clear, clear);
  const mixedPairs = clearPairs.length ? clearPairs : pairs(clear, candidates);
  const firstPool = mixedPairs.length ? mixedPairs : pairs(candidates, candidates);
  for (let i = 0; i < 2; i++) {
    const next =
      i === 0 && firstPool.length
        ? bestAddition(firstPool, true)
        : bestAddition(clear, false) || bestAddition(candidates, true);
    if (next) chosen.push(next);
  }
  // Relocate the initial pair jointly: a centre-first greedy choice alone can leave an end
  // unsupported. Never trade a clear/less-interfering hole for a riskier one in this pass.
  for (let pass = 0; pass < 2; pass++)
    for (let i = 0; i < chosen.length; i++) {
      let current = score(chosen),
        best = chosen[i];
      const others = chosen.filter((_, j) => i !== j);
      for (const h of candidates) {
        if (risk(h) > risk(best) + 1e-6 || !compatible(h, others)) continue;
        const value = score([...others, h]);
        if (value < current - 1e-6) {
          best = h;
          current = value;
        }
      }
      chosen[i] = best;
    }
  if (supportRadius !== undefined) {
    const target = supportRadius ** 2;
    // If even every reported hole cannot cover an extension, retain a sparse plan within
    // 10% of that optimistic best coverage. Still report failure of the ORIGINAL target.
    // Otherwise the search would fill a nearby cluster trying to fix an unreachable tip.
    const goal = Math.max(target, score(candidates) * 1.1);
    while (score(chosen) > goal && chosen.length < 64) {
      const before = score(chosen);
      // Do not fill a cluster with marginally useful screws while a distant arm needs one.
      // Compare gains to the best available gain, not to the total error: equally unsupported
      // ends can leave the worst-distance term unchanged until BOTH receive support.
      const gains = candidates
        .filter((h) => compatible(h, chosen))
        .map((h) => ({ h, gain: before - score([...chosen, h]) }));
      const bestGain = Math.max(0, ...gains.map((v) => v.gain));
      const useful = gains
        .filter((v) => v.gain > 1e-6 && v.gain >= bestGain * 0.25)
        .map((v) => v.h);
      const next =
        bestAddition(
          useful.filter((h) => h.hole.safe),
          false,
        ) || bestAddition(useful, true);
      if (!next) break;
      chosen.push(next);
    }
    // Remove redundant additions while retaining the minimum and the achieved support.
    for (const candidate of [...chosen].sort((a, b) => risk(b) - risk(a))) {
      if (chosen.length <= 2) break;
      const remaining = chosen.filter((h) => h !== candidate);
      if (score(remaining) <= goal) chosen = remaining;
    }
  }
  for (const h of chosen) h.hole.selected = true;
  const fallback = chosen.filter((h) => !h.hole.safe).length;
  const issues: string[] = [];
  if (chosen.length < 2)
    issues.push(`Only ${chosen.length} distinct screw positions available; two required.`);
  if (fallback)
    issues.push(`${fallback} selected ${fallback === 1 ? 'hole is' : 'holes are'} no-go.`);
  if (chosen.some((h) => !h.hole.safe && h.hole.interferenceMm === undefined))
    issues.push('Interference could not be measured for a selected hole.');
  if (!knownGeometry) issues.push('Part geometry is unavailable for checking screw distribution.');
  else if (score(chosen) > supportRadius! ** 2)
    issues.push('Available holes leave an area or extension without enough distributed support.');
  return {
    selected: chosen.length,
    fallback,
    ...(supportRadius !== undefined ? { supportRadius } : {}),
    issues,
  };
}
