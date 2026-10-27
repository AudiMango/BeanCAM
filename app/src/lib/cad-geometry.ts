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
