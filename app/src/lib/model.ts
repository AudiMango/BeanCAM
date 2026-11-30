export type Mesh = { positions: number[]; normals?: number[]; indices: number[] };
export type Part = { id: string; name: string; meshes: Mesh[] };
export type Placement = {
  id: string;
  part: string;
  x: number;
  y: number;
  rot: number;
  sheet: number;
};
export type CutterStrategy = 'minimise-tool-changes' | 'maximum-diameter';
export const DEFAULT_CUTTER_STRATEGY: CutterStrategy = 'maximum-diameter';
export type Stock = {
  w: number;
  h: number;
  t: number;
  gap: number;
  margin: number;
  material: string;
  cutterStrategy?: CutterStrategy;
  rotations?: number[];
  operations?: SpacingOperation[];
  minimumWeb?: number;
};
export type Setup = {
  qty: Record<string, number>;
  placed: Placement[];
  stock: Stock;
  sheetCount?: number;
  machining?: {
    template: string;
    post: string;
    origin: string;
    profile?: string;
    onePathManufacturing?: boolean;
  };
};
export type SpacingOperation = {
  name: string;
  diameter: number;
  radialAllowance: number;
  leadReach: number;
  external: boolean;
};
