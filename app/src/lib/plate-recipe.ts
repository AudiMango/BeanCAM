import { DEFAULT_CUTTER_STRATEGY, type CutterStrategy } from './model';
export const plateStages = [
  'bores',
  'pocket-roughing',
  'pocket-finishing',
  'internal-contours',
  'outside-contours',
] as const;
export const currentPlateStages = plateStages.filter((stage) => stage !== 'internal-contours');
export type PlateStage = (typeof plateStages)[number];
export const stageLabels: Record<PlateStage, string> = {
  bores: 'Bores',
  'pocket-roughing': 'Pocket roughing',
  'pocket-finishing': 'Pocket wall finishing',
  'internal-contours': 'Internal contours',
  'outside-contours': 'Outside contours',
};
export const stageStrategies: Record<PlateStage, string> = {
  bores: 'bore',
  'pocket-roughing': 'adaptive2d',
  'pocket-finishing': 'contour2d',
  'internal-contours': 'contour2d',
  'outside-contours': 'contour2d',
};
export const plateRecipe = {
  version: 1,
  workholding: {
    stock: 'toe-clamps',
    parts: 'wood-screws-through-part-holes',
    extraClampClearance: 0,
    tabs: false,
    onionSkin: false,
    installScrewsAfter: 'bores',
  },
  output: { split: 'operation-and-tool', outsideContoursLast: true },
  tools: {
    aluminum: { bores: [4], pockets: [6, 5, 4], other: [6, 5] },
    polycarbonate: { bores: [5, 4], other: [5, 4], singleTool: true },
  },
} as const;
export function preferredDiameters(
  material: string,
  stage: PlateStage,
  strategy: CutterStrategy = DEFAULT_CUTTER_STRATEGY,
): number[] {
  if (strategy === 'minimise-tool-changes') return [4];
  if (material === 'polycarbonate') return [5, 4];
  return stage === 'bores'
    ? [4]
    : stage === 'pocket-roughing' || stage === 'pocket-finishing'
      ? [6, 5, 4]
      : [6, 5];
}
