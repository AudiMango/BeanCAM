/** TypeScript port of fusion/BeanCAM/placement.py placement_matrix, in mm.
 * Keep the two in step: scripts/test-toolpath-viewer.cjs compares them. */
export type PlacementGeometry = {
  w: number;
  h: number;
  t: number;
  axes: number[];
  sign: number;
  min: number[];
  max: number[];
  triangles?: number[][];
};
export type PlacedCopy = { x: number; y: number; rot: number };

/** Row-major 4×4 mapping STEP-world mm to Design mm (stock bottom at Z=0). */
export function placementMatrix(placement: PlacedCopy, geometry: PlacementGeometry): number[] {
  const [a, b, c] = geometry.axes;
  const { sign, min: mn, max: mx } = geometry;
  const angle = (placement.rot * Math.PI) / 180,
    co = Math.cos(angle),
    si = Math.sin(angle);
  let minX = Infinity,
    minY = Infinity;
  const visit = (x: number, y: number) => {
    minX = Math.min(minX, x * co - y * si);
    minY = Math.min(minY, x * si + y * co);
  };
  if (geometry.triangles?.length)
    for (const t of geometry.triangles) for (let i = 0; i < 6; i += 2) visit(t[i], t[i + 1]);
  else
    for (const [x, y] of [
      [0, 0],
      [geometry.w, 0],
      [0, geometry.h],
      [geometry.w, geometry.h],
    ])
      visit(x, y);
  const rows = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
  rows[3][3] = 1;
  rows[0][a] = co;
  rows[0][b] = -si;
  rows[1][a] = si;
  rows[1][b] = co;
  rows[2][c] = sign;
  rows[0][3] = placement.x - minX - co * mn[a] + si * mn[b];
  rows[1][3] = placement.y - minY - si * mn[a] - co * mn[b];
  rows[2][3] = sign === 1 ? -mn[c] : mx[c];
  return rows.flat();
}

/** Same placement in NC work coordinates: origin at the lower-left stock top. */
export function workMatrix(
  placement: PlacedCopy,
  geometry: PlacementGeometry,
  stockThickness: number,
) {
  const m = placementMatrix(placement, geometry);
  m[11] -= stockThickness;
  return m;
}
