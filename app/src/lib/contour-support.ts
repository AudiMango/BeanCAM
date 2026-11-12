import type { Mesh } from './model';
import { MOVE_CUT } from './nc-toolpath';
import type { Program } from './toolpath-timeline';

type Point = { x: number; y: number };
export type ContourSupport = {
  placement: string;
  triangles: number[][];
  radius?: number;
  screws: Point[];
};

/** Project the exact displayed solid into work XY. This also retains concavities;
 * neither bounding boxes nor nearby holes identify the owner of a contour. */
export function supportTriangles(meshes: Mesh[], m: number[]): number[][] {
  const result: number[][] = [];
  for (const mesh of meshes) {
    const p = mesh.positions;
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const t: number[] = [];
      for (let j = 0; j < 3; j++) {
        const k = mesh.indices[i + j] * 3;
        t.push(
          m[0] * p[k] + m[1] * p[k + 1] + m[2] * p[k + 2] + m[3],
          m[4] * p[k] + m[5] * p[k + 1] + m[6] * p[k + 2] + m[7],
        );
      }
      if (Math.abs((t[2] - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (t[3] - t[1])) > 1e-8)
        result.push(t);
    }
  }
  return result;
}

function triangleDistance2(x: number, y: number, t: number[]) {
  let positive = false,
    negative = false,
    nearest = Infinity;
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3,
      ax = t[i * 2],
      ay = t[i * 2 + 1],
      dx = t[j * 2] - ax,
      dy = t[j * 2 + 1] - ay,
      cross = dx * (y - ay) - dy * (x - ax),
      length2 = dx * dx + dy * dy,
      u = length2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
    positive ||= cross > 1e-8;
    negative ||= cross < -1e-8;
    nearest = Math.min(nearest, (x - ax - u * dx) ** 2 + (y - ay - u * dy) ** 2);
  }
  return positive && negative ? nearest : 0;
}

/** Associate each uninterrupted external cutting chain with one solid, using
 * equal-length samples over the entire chain. A neighbor cannot lend its screws
 * to an unsupported tip. Splitting at rapids/sections also handles older grouped
 * contour operations and repeated depth passes without relying on feature IDs.
 * Ambiguous ownership or missing support data retains the ordinary stage color. */
export function contourOwners(
  program: Program,
  parts: ContourSupport[],
  diameters: Record<number, number> = {},
) {
  const { path } = program,
    owners = new Map<number, ContourSupport>();
  if (!parts.some((p) => p.radius && p.screws.length >= 2)) return owners;
  const footprints = parts.map((part) => {
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    const triangles = part.triangles.filter(
      (t) =>
        t.length === 6 &&
        t.every(Number.isFinite) &&
        Math.abs((t[2] - t[0]) * (t[5] - t[1]) - (t[4] - t[0]) * (t[3] - t[1])) > 1e-8,
    );
    for (const t of triangles)
      for (let i = 0; i < 6; i += 2) {
        bounds[0] = Math.min(bounds[0], t[i]);
        bounds[1] = Math.min(bounds[1], t[i + 1]);
        bounds[2] = Math.max(bounds[2], t[i]);
        bounds[3] = Math.max(bounds[3], t[i + 1]);
      }
    return { part, bounds, triangles };
  });
  const eligible = (i: number) => {
    const stage = path.sectionList[path.sections[i]]?.stage;
    return (
      path.kinds[i] === MOVE_CUT &&
      (stage && stage !== 'other' ? stage : program.file.stage) === 'outside-contours'
    );
  };
  for (let start = 0; start < path.segmentCount; ) {
    if (!eligible(start)) {
      start++;
      continue;
    }
    let end = start,
      length = 0;
    const cumulative: number[] = [];
    while (
      end < path.segmentCount &&
      eligible(end) &&
      path.sections[end] === path.sections[start]
    ) {
      const k = end * 6;
      length += Math.hypot(
        path.positions[k + 3] - path.positions[k],
        path.positions[k + 4] - path.positions[k + 1],
      );
      cumulative.push(length);
      end++;
    }
    const samples: Point[] = [];
    let segment = 0;
    for (let s = 0; s < 24; s++) {
      const distance = (length * (s + 0.5)) / 24;
      while (segment < cumulative.length - 1 && cumulative[segment] < distance) segment++;
      const before = segment ? cumulative[segment - 1] : 0,
        u = (distance - before) / (cumulative[segment] - before || 1),
        k = (start + segment) * 6;
      samples.push({
        x: path.positions[k] + u * (path.positions[k + 3] - path.positions[k]),
        y: path.positions[k + 1] + u * (path.positions[k + 4] - path.positions[k + 1]),
      });
    }
    let best: ContourSupport | undefined,
      bestScore = Infinity,
      second = Infinity;
    for (const { part, bounds: b, triangles } of footprints) {
      let score = 0;
      for (const p of samples) {
        const boxDistance =
          Math.max(b[0] - p.x, 0, p.x - b[2]) ** 2 + Math.max(b[1] - p.y, 0, p.y - b[3]) ** 2;
        if (score + boxDistance >= second) {
          score = Infinity;
          break;
        }
        let nearest = Infinity;
        for (const t of triangles) {
          nearest = Math.min(nearest, triangleDistance2(p.x, p.y, t));
          if (nearest === 0) break;
        }
        score += nearest;
      }
      if (score < bestScore) {
        second = bestScore;
        bestScore = score;
        best = part;
      } else second = Math.min(second, score);
    }
    // Require a distinct owner, including solids with unknown/legacy support.
    const diameter = path.headerTools[path.tools[start]] || diameters[path.tools[start]];
    if (
      best &&
      bestScore + 1e-6 < second &&
      diameter > 0 &&
      Math.sqrt(bestScore / samples.length) <= diameter / 2 + 1 &&
      Number.isFinite(best.radius) &&
      best.radius! > 0 &&
      best.screws.length >= 2
    )
      for (let i = start; i < end; i++) owners.set(i, best);
    start = end;
  }
  return owners;
}

/** Relative concern using the planner's frozen geometry/material/thickness radius.
 * A geometric lateral-leverage penalty uses the equal-fastener group's conservative
 * per-unit reaction bound 1/n + e*rMax/sum(r²). Values above one indicate that an
 * eccentric lateral load could demand more from one screw than the entire applied
 * force. Multiply the cubic distance demand by that bound, then return a length
 * ratio for sampling/coloring. This is a qualitative combination, NOT an elastic
 * solution, friction/preload capacity, inferred cutter force or predicted slip.
 * See the load/stiffness trend checks and sources in docs/iteration-1.md. */
export function contourSupportRatio(part: ContourSupport, x: number, y: number) {
  const n = part.screws.length;
  let cx = 0,
    cy = 0,
    nearest = Infinity;
  for (const s of part.screws) {
    cx += s.x / n;
    cy += s.y / n;
    nearest = Math.min(nearest, Math.hypot(x - s.x, y - s.y));
  }
  let polar = 0,
    furthest = 0;
  for (const s of part.screws) {
    const r2 = (s.x - cx) ** 2 + (s.y - cy) ** 2;
    polar += r2;
    furthest = Math.max(furthest, Math.sqrt(r2));
  }
  const reaction =
    polar > 1e-9 ? 1 / n + (Math.hypot(x - cx, y - cy) * furthest) / polar : Infinity;
  return (nearest / part.radius!) * Math.cbrt(Math.max(1, reaction));
}
