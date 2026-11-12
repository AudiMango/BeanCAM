// Adapted from BEANParts' actual mesh thumbnail renderer.
import type { CadMesh } from './cad-geometry';
type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const point = (mesh: CadMesh, i: number): V => mesh.positions.slice(i * 3, i * 3 + 3) as V;
function triangles(mesh: CadMesh) {
  const result: { points: V[]; normal: V; area: number }[] = [];
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const points = mesh.indices.slice(i, i + 3).map((j) => point(mesh, j));
    const n = cross(sub(points[1], points[0]), sub(points[2], points[0]));
    const length = Math.hypot(...n);
    if (length > 1e-10)
      result.push({ points, normal: n.map((v) => v / length) as V, area: length / 2 });
  }
  return result;
}
/** Small projected mesh thumbnail, using actual geometry. No model strings enter SVG. */
export function cadThumbnail(meshes: CadMesh[]) {
  if (meshes.reduce((sum, m) => sum + m.indices.length, 0) > 120000) return '';
  const tris = meshes.flatMap(triangles);
  if (tris.length > 40000) return '';
  const projected = tris.map((t) => ({
    points: t.points.map(([x, y, z]) => [
      (x - y) * 0.707,
      (x + y) * 0.35 - z * 0.87,
      (x + y) * 0.615 + z * 0.5,
    ]),
    light: Math.abs(dot(t.normal, [0.3, -0.5, 0.81])),
  }));
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const t of projected)
    for (const [x, y] of t.points) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  const scale = 86 / Math.max(maxX - minX, maxY - minY, 1e-6);
  const polygons = projected
    .sort((a, b) => a.points.reduce((s, p) => s + p[2], 0) - b.points.reduce((s, p) => s + p[2], 0))
    .map((t) => {
      const shade = Math.round(110 + t.light * 95);
      return `<polygon points="${t.points.map(([x, y]) => `${((x - (minX + maxX) / 2) * scale + 50).toFixed(2)},${((y - (minY + maxY) / 2) * scale + 50).toFixed(2)}`).join(' ')}" fill="rgb(${shade - 12},${shade + 6},${shade + 7})"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${polygons}</svg>`;
}
