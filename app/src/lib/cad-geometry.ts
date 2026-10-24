/** Geometry-derived display facts. These never approve files or change quantities. */
export interface CadMesh {
  positions: number[];
  normals?: number[];
  indices: number[];
  /** Exact STEP topology; absent on lightweight identification geometry. */
  faces?: CadFace[];
  edges?: CadEdge[];
}
export interface CadMeasurement {
  kind: 'length' | 'diameter';
  millimeters: number;
}
export interface CadFace {
  id: number;
  start: number;
  count: number;
  measurement?: CadMeasurement;
}
export interface CadEdge {
  id: number;
  /** Pairs of XYZ points used only for drawing / picking, never measurement. */
  positions: number[];
  measurement: CadMeasurement;
}
export function formatMeasurement(value: CadMeasurement) {
  return `${value.kind === 'diameter' ? 'Diameter:' : 'Length ='} ${(value.millimeters / 25.4).toFixed(3)} in`;
}
