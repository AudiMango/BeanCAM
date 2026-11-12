import { parseToolpath, type Toolpath } from './nc-toolpath';
import { workMatrix } from './placement';
import { heightmap, findGouge, type Heightmap } from './gouge-check';
import { silhouetteIndex, outsideContourIssue, describeSideIssue } from './side-check';
import { stageLabels, type PlateStage } from './plate-recipe';
import type { Mesh } from './model';

/** Posted-NC safety check for a frozen job: no cutting move may put part material
 * inside the tool footprint above the tool tip (all stages). Sheets whose source
 * meshes are gone fall back to the outline-only outside-contour side check. */
export type ToolpathIssue = { file: string; line: number; count: number; message: string };
type SheetCheck =
  | { kind: 'height'; map: Heightmap | null }
  | { kind: 'outline'; index: ReturnType<typeof silhouetteIndex> };

export function toolDiameters(snapshot: any) {
  const diameters = new Map<number, number>();
  for (const op of snapshot.camProfile?.operations || [])
    for (const c of [op, ...(op.candidates || [])])
      if (c?.tool && Number.isFinite(c.tool.number) && Number.isFinite(c.tool.diameter))
        diameters.set(c.tool.number, c.tool.diameter);
  return diameters;
}

const fileStage = /^sheet-\d+-\d{2,4}-([a-z-]+)-t\d+\.nc$/,
  outsideFile = /^sheet-\d+-\d{2,4}-outside-contours-t\d+\.nc$/;
const label = (stage: string) => stageLabels[stage as PlateStage] || 'Toolpath';
const mm = (v: number) => v.toFixed(2);

// The check reads larger files than the browser viewer (3,000,000 segments).
export const CHECK_SEGMENTS = 8_000_000;
const unchecked = (file: string, reason: string): ToolpathIssue => ({
  file,
  line: 0,
  count: 0,
  message: `${file}: could not be checked for gouges (${reason.replace(/\.$/, '')}).`,
});

/** Files that cannot be read, or cutting moves whose tool diameter is unknown,
 * are issues too: an unchecked file must never be published as checked. */
export function toolpathIssues(
  snapshot: any,
  files: { name: string; text: string }[],
  meshes: Record<string, Mesh[] | undefined>,
  maxSegments = CHECK_SEGMENTS,
): ToolpathIssue[] {
  // Only app tool profiles guarantee flat end mills with known diameters; legacy
  // template-only jobs may use other cutter shapes this check cannot model.
  if (!snapshot.camProfile?.operations?.length) return [];
  const issues: ToolpathIssue[] = [],
    sheets = new Map<number, SheetCheck>(),
    diameters = toolDiameters(snapshot);
  const geometryOf = (id: string) => (snapshot.parts || []).find((p: any) => p.id === id)?.geometry;
  // One sheet at a time, so only one height map (up to ~256 MB) is held in memory.
  const sheetOf = (name: string) => Number(/^sheet-(\d+)-?/.exec(name)?.[1] ?? NaN);
  const ordered = files
    .filter((f) => f.name.endsWith('.nc') && Number.isFinite(sheetOf(f.name)))
    .sort((a, b) => sheetOf(a.name) - sheetOf(b.name));
  for (const f of ordered) {
    const sheet = sheetOf(f.name),
      placed = (snapshot.placed || []).filter((p: any) => p.sheet === sheet);
    if (!sheets.has(sheet)) {
      sheets.clear();
      const full =
        placed.length > 0 &&
        placed.every((p: any) => meshes[p.part]?.length && geometryOf(p.part)?.axes);
      sheets.set(
        sheet,
        full
          ? {
              kind: 'height',
              map: heightmap(
                placed.map((p: any) => ({
                  meshes: meshes[p.part]!,
                  matrix: workMatrix(p, geometryOf(p.part), snapshot.stock.t),
                })),
              ),
            }
          : {
              kind: 'outline',
              index: silhouetteIndex(
                placed.flatMap((p: any) => {
                  const g = geometryOf(p.part);
                  return g ? [{ x: p.x, y: p.y, rot: p.rot, geometry: g }] : [];
                }),
              ),
            },
      );
    }
    const check = sheets.get(sheet)!,
      onePath = /-one-path-t\d+\.nc$/.test(f.name);
    if (
      check.kind === 'height'
        ? !check.map
        : check.index.empty || (!onePath && !outsideFile.test(f.name))
    )
      continue; // nothing to check against
    let path: Toolpath;
    try {
      path = parseToolpath(f.text, { maxSegments });
    } catch (e) {
      const reason = (e as Error).message;
      if (!/^No drawable toolpath/.test(reason)) issues.push(unchecked(f.name, reason));
      continue;
    } // a file with no moves cuts nothing
    if (check.kind === 'height') {
      const { gouge, unchecked: skipped } = findGouge(path, check.map!, (tool) =>
        diameters.get(tool),
      );
      if (!gouge) {
        if (skipped)
          issues.push(
            unchecked(
              f.name,
              `${skipped} move${skipped > 1 ? 's use a tool' : ' uses a tool'} that is too small to check or has no known diameter`,
            ),
          );
        continue;
      }
      const stage = gouge.stage !== 'other' ? gouge.stage : fileStage.exec(f.name)?.[1] || 'other';
      const what = gouge.rapid ? 'a rapid move' : `the ${label(stage).toLowerCase()} toolpath`;
      issues.push({
        file: f.name,
        line: gouge.line,
        count: gouge.count,
        message: `${f.name} line ${gouge.line}: ${what} cuts into the part (${gouge.count} move${gouge.count > 1 ? 's' : ''}). T${gouge.tool} (${gouge.diameter} mm) at X${mm(gouge.x)} Y${mm(gouge.y)} Z${mm(gouge.z)} mm, where the part surface is Z${mm(gouge.material)} mm.${stage === 'outside-contours' && !gouge.rapid ? ' The contour is on the wrong side.' : ''}`,
      });
    } else {
      const issue = outsideContourIssue(path, check.index, f.name, !onePath);
      if (issue)
        issues.push({
          file: f.name,
          line: issue.line,
          count: issue.count,
          message: describeSideIssue(issue),
        });
    }
  }
  return issues;
}
