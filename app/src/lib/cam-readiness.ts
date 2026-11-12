import type { Part, Setup } from './model';
import { geometry, validSetup, thicknessIssue, thicknessTolerance } from './domain';
export type CamIssue = { message: string; area: 'parts' | 'stock' | 'settings' };
export function camReadiness(
  setup: Setup,
  parts: Part[],
  assets: { id: string; kind: string }[],
  requireConfiguration = true,
  prepared?: Record<string, ReturnType<typeof geometry>>,
): CamIssue[] {
  const issues: CamIssue[] = [];
  try {
    validSetup(setup);
  } catch (e) {
    return [{ area: 'stock', message: (e as Error).message }];
  }
  const selected = Object.entries(setup.qty).filter(([, n]) => n > 0);
  if (!selected.length)
    issues.push({ area: 'parts', message: 'Select at least one part and enter its quantity.' });
  const thicknesses: number[] = [],
    strict = Boolean(setup.machining?.profile);
  for (const [id] of selected) {
    const part = parts.find((p) => p.id === id);
    if (!part) {
      issues.push({ area: 'parts', message: 'A selected STEP file is missing.' });
      continue;
    }
    const g = prepared?.[id] || geometry(part);
    thicknesses.push(g.t);
    const thickness = thicknessIssue(part.name, g.t, setup.stock.t, strict);
    if (thickness) issues.push({ area: 'stock', message: thickness });
  }
  for (const [id] of selected) {
    const part = parts.find((p) => p.id === id);
    if (part) {
      const g = prepared?.[id] || geometry(part);
      if (g.orientation?.issue)
        issues.push({ area: 'parts', message: `${part.name}: ${g.orientation.issue}` });
    }
  }
  if (
    thicknesses.length &&
    Math.max(...thicknesses) - Math.min(...thicknesses) > thicknessTolerance(strict)
  )
    issues.push({
      area: 'parts',
      message:
        'Selected parts have different thicknesses. Create a separate CAM setup for each thickness.',
    });
  if (!setup.stock.material.trim())
    issues.push({ area: 'stock', message: 'Enter the stock material.' });
  if (setup.stock.margin * 2 >= Math.min(setup.stock.w, setup.stock.h))
    issues.push({
      area: 'stock',
      message: 'The edge margin leaves no usable stock. Increase stock size or reduce the margin.',
    });
  if (setup.stock.operations?.some((o) => o.external && o.diameter <= 0))
    issues.push({
      area: 'settings',
      message: 'Enter the cutter diameter for every outside operation.',
    });
  if (requireConfiguration) {
    for (const kind of ['template', 'post'] as const)
      if (!assets.some((a) => a.id === setup.machining?.[kind] && a.kind === kind))
        issues.push({
          area: 'settings',
          message:
            kind === 'template'
              ? 'Select a Fusion CAM template in Machine settings.'
              : 'Select a router post processor in Machine settings.',
        });
    if (setup.machining?.origin !== 'lower-left-top')
      issues.push({
        area: 'settings',
        message: 'Choose the supported lower-left stock-top origin.',
      });
  }
  return issues;
}
