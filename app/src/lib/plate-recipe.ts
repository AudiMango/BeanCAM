import type { CutterStrategy } from './model';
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
export type Workholding = 'screws' | 'none';
export type MaterialKind = 'metal' | 'plastic' | 'wood';
/** How parts are held and how output is split. `parts` is `none` when the shop holds parts its
 * own way: no screw stop, no screw check and no bored hole is required. */
export const plateRecipeFor = (workholding: Workholding = 'screws') =>
  ({
    version: 2,
    workholding: {
      parts: workholding === 'none' ? 'none' : 'screws-through-part-holes',
      extraClampClearance: 0,
      tabs: false,
      onionSkin: false,
      ...(workholding === 'none' ? {} : { installScrewsAfter: 'bores' }),
    },
    output: { split: 'operation-and-tool', outsideContoursLast: true },
    cutters: 'by-size-v1',
  }) as const;
/** Holes up to this many bore-cutter diameters are bored; larger ones are cleared as pockets
 * (7.5 mm for a 4 mm cutter). */
export const BORE_RANGE = 1.875;
/** Cutter roles by size, from the cutters enabled for a material (largest first).
 * Metals mix cutters: the smallest bores, pockets try every cutter from the largest down, and
 * outside contours use all but the smallest when there is a choice. Plastics, wood and
 * composites use one cutter for the whole job: each enabled cutter is offered, largest first.
 * "Smallest cutter only" uses the smallest everywhere. */
export function stageCutters<T>(
  kind: MaterialKind,
  stage: PlateStage,
  strategy: CutterStrategy,
  cutters: T[],
): T[] {
  if (!cutters.length) return [];
  const smallest = cutters[cutters.length - 1];
  if (strategy === 'minimise-tool-changes') return [smallest];
  if (kind !== 'metal') return cutters;
  if (stage === 'bores') return [smallest];
  if (stage === 'pocket-roughing' || stage === 'pocket-finishing') return cutters;
  return cutters.length > 1 ? cutters.slice(0, -1) : cutters;
}
