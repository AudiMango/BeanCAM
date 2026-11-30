import type { Part } from './model';

/** Mesh evidence chooses a face, never approves a machining feature. Exact BRep
 * recognition in Fusion remains responsible for supported geometry and depths. */
export function plateOrientation(part: Part, axis: number, min: number[], max: number[]) {
  const tolerance = Math.max(1e-6, Math.min(0.005, (max[axis] - min[axis]) * 0.001));
  let positive = 0,
    negative = 0;
  for (const mesh of part.meshes)
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const ids = mesh.indices.slice(i, i + 3),
        points = ids.map((id) => mesh.positions.slice(id * 3, id * 3 + 3));
      if (
        points.every((p) => Math.abs(p[axis] - min[axis]) <= tolerance) ||
        points.every((p) => Math.abs(p[axis] - max[axis]) <= tolerance)
      )
        continue;
      const u = points[1].map((v, k) => v - points[0][k]),
        v = points[2].map((v, k) => v - points[0][k]);
      const cross = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ];
      const area2 = Math.hypot(...cross);
      if (area2 < 1e-10) continue;
      // Use the outward STEP normals when present, rather than assuming that a
      // tessellator always winds reversed CAD faces the same way.
      const supplied =
        mesh.normals && ids.every((id) => Number.isFinite(mesh.normals![id * 3 + axis]))
          ? ids.reduce((sum, id) => sum + mesh.normals![id * 3 + axis], 0) / 3
          : undefined;
      const normal = supplied === undefined ? cross[axis] / area2 : supplied;
      if (Math.abs(normal) < 1e-5) continue; // through-hole and outside vertical walls
      const projected = Math.abs(cross[axis]) / 2;
      if (normal > 0) positive += projected;
      else negative += projected;
    }
  const threshold = 0.01; // mm² projected area: suppress numerical tessellation noise
  const upper = positive > threshold,
    lower = negative > threshold;
  return {
    positive,
    negative,
    side: upper && !lower ? 1 : lower && !upper ? -1 : 0,
    issue:
      upper && lower
        ? 'Recessed or sloped features occur on both sides. This part needs a two-sided setup and cannot be machined in one upward-facing setup.'
        : null,
  };
}
