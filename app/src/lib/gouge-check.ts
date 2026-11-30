import { MOVE_RAPID, type Toolpath } from './nc-toolpath';
import type { Mesh } from './model';

/** 2.5D gouge check for posted NC against the placed part solids.
 *
 * Plates are machined feature-up with no undercuts, so the material at any XY
 * point is bounded by the highest mesh surface above it: the stock top, a blind
 * pocket floor, a countersink cone, or nothing (through holes, outside parts).
 * A flat end mill whose tip is at Z must not have part material above Z inside
 * its footprint. Rapids are checked like cuts: a correct rapid never goes below
 * the part surface.
 *
 * The raster is conservative. Each cell stores an upper bound of the part
 * surface within RHO (half a cell diagonal) of its centre, computed from the
 * triangles themselves, so walls and webs thinner than a cell are never missed.
 * The tool footprint is shrunk by TOLERANCE + RHO and moves are sampled every
 * half cell. Result:
 *  - material nearer the tool axis than D/2 − detectionDepth(res) is always
 *    reported (about 0.5 mm at the 0.25 mm raster);
 *  - material at D/2 − TOLERANCE or farther is never reported, so a correct path
 *    that touches a wall (finishing, bores) passes. TOLERANCE covers STEP
 *    tessellation (≤0.025 mm), arc chords in the NC reader (≤0.01 mm) and post
 *    output rounding. */
export const TOLERANCE = 0.1; // mm
const FINE = 0.25,
  COARSE = 0.5; // mm raster cells; coarse only for very large sheets
const MAX_CELLS = 64_000_000; // ≈256 MB of Float32
const HEIGHT_TOL = 0.05; // mm: floor/top coincidence tolerance
const CUTTING = -0.05; // mm below stock top
export const detectionDepth = (res: number) => TOLERANCE + Math.SQRT2 * res + res / 4;

export type Heightmap = {
  x0: number;
  y0: number;
  cols: number;
  rows: number;
  res: number;
  h: Float32Array;
};

/** Upper bound of the part surface (work Z, mm) near each cell; -Infinity where there is no part. */
export function heightmap(
  parts: { meshes: Mesh[]; matrix: number[] }[],
  pad = 10,
): Heightmap | null {
  const tris: number[] = [];
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const { meshes, matrix: m } of parts)
    for (const mesh of meshes) {
      const p = mesh.positions,
        map = (i: number) => {
          const x = p[i * 3],
            y = p[i * 3 + 1],
            z = p[i * 3 + 2];
          return [
            m[0] * x + m[1] * y + m[2] * z + m[3],
            m[4] * x + m[5] * y + m[6] * z + m[7],
            m[8] * x + m[9] * y + m[10] * z + m[11],
          ];
        };
      for (let i = 0; i < mesh.indices.length; i += 3) {
        const a = map(mesh.indices[i]),
          b = map(mesh.indices[i + 1]),
          c = map(mesh.indices[i + 2]);
        if (Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) < 1e-8)
          continue; // vertical walls: covered by the faces they bound
        tris.push(...a, ...b, ...c);
        for (const q of [a, b, c]) {
          x0 = Math.min(x0, q[0]);
          y0 = Math.min(y0, q[1]);
          x1 = Math.max(x1, q[0]);
          y1 = Math.max(y1, q[1]);
        }
      }
    }
  if (!tris.length) return null;
  x0 -= pad;
  y0 -= pad;
  x1 += pad;
  y1 += pad;
  const cells = (res: number) =>
    (Math.ceil((x1 - x0) / res) + 1) * (Math.ceil((y1 - y0) / res) + 1);
  const res = cells(FINE) <= MAX_CELLS ? FINE : COARSE;
  if (cells(res) > MAX_CELLS) throw Error('Sheet too large for the toolpath check');
  const cols = Math.ceil((x1 - x0) / res) + 1,
    rows = Math.ceil((y1 - y0) / res) + 1,
    rho = res * Math.SQRT1_2;
  const h = new Float32Array(cols * rows).fill(-Infinity);
  // Squared distance from (px,py) to segment (ax,ay)-(bx,by).
  const segment2 = (px: number, py: number, ax: number, ay: number, bx: number, by: number) => {
    const dx = bx - ax,
      dy = by - ay,
      l = dx * dx + dy * dy,
      t = l > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0,
      ex = ax + t * dx - px,
      ey = ay + t * dy - py;
    return ex * ex + ey * ey;
  };
  for (let t = 0; t < tris.length; t += 9) {
    const ax = tris[t],
      ay = tris[t + 1],
      az = tris[t + 2],
      bx = tris[t + 3],
      by = tris[t + 4],
      bz = tris[t + 5],
      cx = tris[t + 6],
      cy = tris[t + 7],
      cz = tris[t + 8];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy),
      top = Math.max(az, bz, cz);
    // Plane gradient: the surface within rho of a point is at most plane + rho·|∇z| (and never above the highest vertex).
    const gx = ((by - cy) * (az - cz) + (cy - ay) * (bz - cz)) / det,
      gy = ((cx - bx) * (az - cz) + (ax - cx) * (bz - cz)) / det,
      lift = rho * Math.hypot(gx, gy);
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - rho - x0) / res)),
      i1 = Math.min(cols - 1, Math.floor((Math.max(ax, bx, cx) + rho - x0) / res));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - rho - y0) / res)),
      j1 = Math.min(rows - 1, Math.floor((Math.max(ay, by, cy) + rho - y0) / res));
    for (let j = j0; j <= j1; j++) {
      const y = y0 + j * res;
      for (let i = i0; i <= i1; i++) {
        const x = x0 + i * res;
        const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det,
          l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det,
          l3 = 1 - l1 - l2;
        if (
          (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) &&
          Math.min(
            segment2(x, y, ax, ay, bx, by),
            segment2(x, y, bx, by, cx, cy),
            segment2(x, y, cx, cy, ax, ay),
          ) >
            rho * rho
        )
          continue;
        const z = Math.min(top, l1 * az + l2 * bz + l3 * cz + lift),
          k = j * cols + i;
        if (z > h[k]) h[k] = z;
      }
    }
  }
  return { x0, y0, cols, rows, res, h };
}

/** Highest stored surface at cells within r of (x,y), or -Infinity. */
function highestWithin(map: Heightmap, x: number, y: number, r: number) {
  const { x0, y0, cols, rows, res, h } = map;
  let best = -Infinity;
  const j0 = Math.max(0, Math.ceil((y - r - y0) / res)),
    j1 = Math.min(rows - 1, Math.floor((y + r - y0) / res));
  for (let j = j0; j <= j1; j++) {
    const dy = y0 + j * res - y,
      half = Math.sqrt(Math.max(0, r * r - dy * dy));
    const i0 = Math.max(0, Math.ceil((x - half - x0) / res)),
      i1 = Math.min(cols - 1, Math.floor((x + half - x0) / res));
    for (let i = i0; i <= i1; i++) {
      const v = h[j * cols + i];
      if (v > best) best = v;
    }
  }
  return best;
}

export type Gouge = {
  line: number;
  stage: string;
  count: number;
  x: number;
  y: number;
  z: number;
  material: number;
  tool: number;
  diameter: number;
  rapid: boolean;
};

/** First gouging move and the number of gouging moves, or null. Moves whose tool
 * diameter is unknown or too small to check are counted in `unchecked`. */
export function findGouge(
  path: Toolpath,
  map: Heightmap,
  diameterOf: (tool: number) => number | undefined,
) {
  let count = 0,
    unchecked = 0;
  const firsts: Gouge[] = [];
  const p = path.positions,
    res = map.res,
    rho = res * Math.SQRT1_2;
  const footprint = (tool: number) => {
    const diameter = diameterOf(tool) ?? path.headerTools[tool];
    if (!diameter) return null;
    const r = diameter / 2 - TOLERANCE - rho;
    return r > 0 ? { diameter, r } : null;
  };
  const hit = (x: number, y: number, z: number, r: number) => {
    const material = highestWithin(map, x, y, r);
    return material > z + HEIGHT_TOL ? material : null;
  };
  const report = (
    line: number,
    section: number,
    x: number,
    y: number,
    z: number,
    material: number,
    tool: number,
    diameter: number,
    rapid: boolean,
  ) => {
    count++;
    if (!firsts.length)
      firsts.push({
        line: line + 1,
        stage: path.sectionList[section]?.stage || 'other',
        count: 0,
        x,
        y,
        z,
        material,
        tool,
        diameter,
        rapid,
      });
  };
  for (let i = 0; i < path.segmentCount; i++) {
    const o = i * 6;
    if (Math.min(p[o + 2], p[o + 5]) >= CUTTING) continue;
    const tool = path.tools[i],
      fp = footprint(tool);
    if (!fp) {
      unchecked++;
      continue;
    }
    const length = Math.hypot(p[o + 3] - p[o], p[o + 4] - p[o + 1]),
      steps = Math.max(1, Math.ceil(length / (res / 2)));
    for (let s = 0; s <= steps; s++) {
      const f = s / steps,
        x = p[o] + (p[o + 3] - p[o]) * f,
        y = p[o + 1] + (p[o + 4] - p[o + 1]) * f,
        z = p[o + 2] + (p[o + 5] - p[o + 2]) * f;
      if (z >= CUTTING) continue;
      const material = hit(x, y, z, fp.r);
      if (material !== null) {
        report(
          path.lines[i],
          path.sections[i],
          x,
          y,
          z,
          material,
          tool,
          fp.diameter,
          path.kinds[i] === MOVE_RAPID,
        );
        break;
      }
    }
  }
  // Moves that start at an unknown position (after G53/G28) are not drawn; check where they end.
  for (const j of path.jumps || []) {
    if (j.z >= CUTTING) continue;
    const fp = footprint(j.tool);
    if (!fp) {
      unchecked++;
      continue;
    }
    const material = hit(j.x, j.y, j.z, fp.r);
    if (material !== null)
      report(j.line, j.section, j.x, j.y, j.z, material, j.tool, fp.diameter, j.rapid);
  }
  return { gouge: firsts.length ? { ...firsts[0], count } : null, unchecked };
}
