import type { DatabaseSync } from 'node:sqlite';
import { validateCombined } from './combined-output';
import { toolpathIssues } from './toolpath-check';
import type { Mesh } from './model';
import { plateStages, type PlateStage } from './plate-recipe';
import { partMeshes } from './store';
type Meshes = Record<string, Mesh[] | undefined>;
/** `meshes` may be a function so the part meshes are only read once the cheap checks pass. */
export function validateArtifacts(
  snapshot: any,
  files: any[],
  meshes: Meshes | (() => Meshes) = {},
) {
  const sheets = [...new Set<number>(snapshot.placed.map((p: any) => p.sheet))];
  if (!Array.isArray(files) || files.length > 10000) throw Error('Invalid artifacts');
  const names = files.map((f) => f.name);
  if (new Set(names).size !== names.length) throw Error('Duplicate artifact');
  if (snapshot.camProfile?.output?.split !== 'operation-and-tool') {
    if (files.length !== sheets.length * 2) throw Error('Invalid artifacts');
    for (const sheet of sheets)
      for (const ext of ['f3d', 'nc'])
        if (!names.includes(`sheet-${sheet}.${ext}`)) throw Error(`Missing sheet ${sheet} ${ext}`);
    return safetyCheck(snapshot, files, meshes); // older recipe snapshots (no split output) are checked too
  }
  const expected = new Set<string>();
  let singleTool: number | undefined;
  for (const sheet of sheets) {
    const archive = `sheet-${sheet}.f3d`,
      manifest = `sheet-${sheet}-run-order.json`;
    expected.add(archive);
    expected.add(manifest);
    if (!names.includes(archive) || !names.includes(manifest))
      throw Error(`Missing sheet ${sheet} archive or run instructions`);
    const data = files.find((f) => f.name === manifest);
    if (typeof data.bytes !== 'string' || data.bytes.length > 8 * 1024 * 1024)
      throw Error('Invalid run instructions');
    const run = JSON.parse(Buffer.from(data.bytes, 'base64').toString('utf8'));
    if (
      ![1, 2].includes(run.schema) ||
      run.sheet !== sheet ||
      !Array.isArray(run.groups) ||
      !run.groups.length ||
      run.groups.length > 1000
    )
      throw Error('Invalid run instructions');
    let operations = snapshot.camProfile.operations;
    // Jobs frozen before cutters were chosen by size name polycarbonate and its 4/5 mm cutters.
    const legacySingle = snapshot.camProfile.singleTool === 'polycarbonate-5-or-4-v1';
    if (legacySingle || snapshot.camProfile.singleTool === 'single-cutter-v1') {
      if (
        (legacySingle && snapshot.camProfile.material !== 'polycarbonate') ||
        snapshot.camProfile.geometrySelection !== 'plate-brep-v1' ||
        !Number.isInteger(run.singleTool) ||
        (singleTool !== undefined && singleTool !== run.singleTool)
      )
        throw Error('This job must use one approved cutter across every sheet');
      singleTool = run.singleTool;
      operations = operations.map((op: any) => {
        const candidate = op.candidates?.find((c: any) => c.tool.number === singleTool);
        if (!candidate || (legacySingle && ![4, 5].includes(candidate.tool.diameter)))
          throw Error('Unapproved single-cutter choice');
        return { ...op, ...candidate, candidates: [candidate] };
      });
    } else if (snapshot.camProfile.singleTool !== undefined)
      throw Error('Unknown single-cutter policy');
    else if (run.singleTool !== undefined) throw Error('Unexpected single-tool policy');
    const fallbackMode: string | undefined = snapshot.camProfile.entryFallback;
    // Parts held by screws need a screw stop after the bores; a shop that holds parts its own
    // way (workholding "none") has no stop and may have sheets without bored holes.
    const screws = !!snapshot.camProfile.recipe && snapshot.camProfile.workholding !== 'none';
    if (!['screws', 'none', undefined].includes(snapshot.camProfile.workholding))
      throw Error('Unknown workholding');
    if (snapshot.camProfile.featureFit) {
      if (
        fallbackMode !== undefined &&
        !['4mm-quarter-helix-v1', 'quarter-helix-v1'].includes(fallbackMode)
      )
        throw Error('Unknown pocket entry fallback');
      if (
        run.schema !== 2 ||
        !Array.isArray(run.features) ||
        !run.features.length ||
        run.features.length > 2000 ||
        !Array.isArray(run.skipped)
      )
        throw Error('Missing feature-fit evidence');
      const parents = operations,
        seen = new Set<string>(),
        featureIds = new Set<string>();
      operations = run.features.map((feature: any) => {
        const parent = parents.find((p: any) => p.id === feature.parent);
        if (
          !parent ||
          typeof feature.id !== 'string' ||
          (feature.id !== parent.id &&
            !new RegExp('^' + parent.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '~f\\d{4}$').test(
              feature.id,
            )) ||
          featureIds.has(feature.id)
        )
          throw Error('Invalid feature identity');
        featureIds.add(feature.id);
        seen.add(parent.id);
        const candidates = parent.candidates || [parent],
          candidate = candidates.find((c: any) => c.tool.number === feature.tool),
          fit = feature.fit;
        if (
          !candidate ||
          !fit ||
          !Number.isFinite(fit.depth) ||
          fit.depth < 0 ||
          fit.depth > candidate.tool.fluteLength + 0.001
        )
          throw Error('Invalid feature cutting depth/tool');
        if (parent.stage === 'bores') {
          if (fit.method !== 'fixed-bore-tool-v1' || feature.id !== parent.id)
            throw Error('Invalid bore evidence');
          if (
            singleTool !== undefined &&
            (!Number.isFinite(fit.smallestDiameter) ||
              fit.smallestDiameter <= candidate.tool.diameter + 1e-6)
          )
            throw Error('Bore opening is not verified for the single cutter');
        } else {
          const nativeCounterbore = fit.nativeToolpath === 'counterbore-v1';
          if (
            (fit.nativeToolpath !== undefined && !nativeCounterbore) ||
            (nativeCounterbore && (parent.stage !== 'pocket-roughing' || fit.outside !== false))
          )
            throw Error('Invalid native counterbore verification');
          // The one permitted retry: the 4 mm cutter with a 1 mm helix (older jobs), or the
          // operation's smallest cutter with a helix a quarter of its diameter.
          const fallbackCandidate =
            fallbackMode && parent.stage === 'pocket-roughing' && fit.outside === false
              ? fallbackMode === '4mm-quarter-helix-v1'
                ? candidates.find((c: any) => c.tool.diameter === 4)
                : [...candidates].sort((a: any, b: any) => a.tool.diameter - b.tool.diameter)[0]
              : undefined;
          const fallbackHelix =
            fallbackMode === '4mm-quarter-helix-v1'
              ? 1
              : (fallbackCandidate?.tool.diameter ?? 0) / 4;
          if (
            fit.method !== 'fusion-planar-offset-v1' ||
            !Array.isArray(fit.tests) ||
            !fit.tests.length ||
            fit.tests.length > candidates.length + (fallbackCandidate ? 1 : 0) ||
            !Number.isFinite(fit.area) ||
            fit.area <= 0 ||
            typeof feature.geometryDigest !== 'string' ||
            !/^[0-9a-f]{64}$/.test(feature.geometryDigest)
          )
            throw Error('Invalid geometry fit evidence');
          for (const [i, test] of fit.tests.entries()) {
            if (
              test.nativeToolpath !== undefined &&
              (!nativeCounterbore || !['empty', 'valid'].includes(test.nativeToolpath))
            )
              throw Error('Invalid native toolpath result');
            const fallback = i === candidates.length;
            const testedCandidate = fallback ? fallbackCandidate : candidates[i];
            if (
              !testedCandidate ||
              test.tool !== testedCandidate.tool.number ||
              test.diameter !== testedCandidate.tool.diameter
            )
              throw Error('Feature tools were not tested in preference order');
            if (fallback) {
              const prior = fit.tests
                .slice(0, candidates.length)
                .find((t: any) => t.tool === test.tool);
              if (
                test.entry?.fallback !== fallbackMode ||
                !(fallbackHelix > 0) ||
                Math.abs(test.entry.minimumDiameter - fallbackHelix) > 1e-9 ||
                !prior ||
                !['helical-entry-clearance', 'helical-entry-unresolved'].includes(prior.reason) ||
                !(prior.entry?.minimumDiameter > fallbackHelix) ||
                test.entry.taper !== prior.entry.taper
              )
                throw Error('Invalid small-helix fallback evidence');
            } else if (test.entry?.fallback !== undefined)
              throw Error('Pocket entry fallback preceded normal cutter checks');
            if (test.reason === 'clearing-offset-unresolved') {
              if (
                test.fits !== false ||
                test.offset?.result !== 'offset-failed' ||
                !['tool-center', 'restoration'].includes(test.offset.phase) ||
                test.residualArea !== undefined ||
                test.tolerance !== undefined ||
                test.entry !== undefined ||
                test.nativeToolpath !== undefined
              )
                throw Error('Invalid unresolved clearing-offset evidence');
              continue;
            }
            if (test.offset !== undefined) throw Error('Unexpected clearing-offset result');
            if (test.reason === 'flute-length') {
              if (
                test.fits !== false ||
                fit.depth <= testedCandidate.tool.fluteLength + 0.001 ||
                test.nativeToolpath !== undefined
              )
                throw Error('Invalid flute-length rejection');
              continue;
            }
            if (
              !Number.isFinite(test.residualArea) ||
              test.residualArea < 0 ||
              !Number.isFinite(test.tolerance) ||
              test.tolerance < 0 ||
              test.tolerance !== Math.max(0.00001, fit.area * 1e-9)
            )
              throw Error('Invalid offset comparison');
            const clears = test.residualArea <= test.tolerance;
            let enters = true;
            if (test.entry !== undefined) {
              const e = test.entry;
              if (
                parent.stage !== 'pocket-roughing' ||
                !clears ||
                !e ||
                ![e.minimumDiameter, e.taper, e.sweptDiameter].every(Number.isFinite) ||
                e.minimumDiameter <= 0 ||
                e.taper < 0 ||
                e.taper >= Math.PI / 2 ||
                Math.abs(
                  e.sweptDiameter -
                    (test.diameter + e.minimumDiameter + 2 * fit.depth * Math.tan(e.taper)),
                ) > 1e-6
              )
                throw Error('Invalid helical-entry evidence');
              if (e.result === 'offset-failed') {
                // Unknown is a rejected candidate, never a measured zero area.
                // A later candidate must independently provide positive evidence.
                if (e.centerArea !== undefined || test.reason !== 'helical-entry-unresolved')
                  throw Error('Invalid unresolved helical-entry evidence');
                enters = false;
              } else {
                if (
                  e.result !== undefined ||
                  !Number.isFinite(e.centerArea) ||
                  e.centerArea < 0 ||
                  e.centerArea > fit.area + 0.00001
                )
                  throw Error('Invalid helical-entry area');
                enters = e.centerArea > 0.00001;
                if (!enters && test.reason !== 'helical-entry-clearance')
                  throw Error('Missing helical-entry rejection');
              }
            } else if (
              parent.stage === 'pocket-roughing' &&
              clears &&
              snapshot.camProfile.entryFit === 'minimum-helix-v1'
            )
              throw Error(
                'Missing helical-entry evidence. Update the Fusion runner to 0.7.1 or newer.',
              );
            if (
              (test.nativeToolpath !== undefined && (!clears || !enters || !test.entry)) ||
              (test.nativeToolpath === 'valid' && test.reason !== undefined) ||
              (nativeCounterbore && clears && enters && test.nativeToolpath === undefined) ||
              (test.nativeToolpath === 'empty') !== (test.reason === 'native-toolpath-empty')
            )
              throw Error('Invalid native counterbore result or missing verification');
            if (
              test.fits !== (clears && enters && test.nativeToolpath !== 'empty') ||
              (test.reason === 'helical-entry-clearance' && enters) ||
              (test.reason === 'helical-entry-unresolved' && test.entry?.result !== 'offset-failed')
            )
              throw Error('Invalid offset or entry comparison');
            if (i < fit.tests.length - 1 && test.fits)
              throw Error('A fitting preferred tool was skipped');
          }
          const last = fit.tests[fit.tests.length - 1];
          if (!last.fits || last.tool !== feature.tool)
            throw Error('Chosen cutter did not pass feature fit');
          if (
            typeof fit.outside !== 'boolean' ||
            (parent.stage !== 'pocket-finishing' &&
              fit.outside !== (parent.stage === 'outside-contours')) ||
            fit.allowance !== (parent.overrides.stockToLeave || 0)
          )
            throw Error('Fit allowance or side differs from the recipe');
        }
        return { ...parent, id: feature.id, candidates: [candidate], tool: candidate.tool };
      });
      const skipped = new Set<string>();
      for (const skip of run.skipped) {
        if (
          !parents.some((p: any) => p.id === skip.parent) ||
          seen.has(skip.parent) ||
          skipped.has(skip.parent) ||
          skip.reason !== 'no-selected-features'
        )
          throw Error('Invalid empty-feature stage');
        skipped.add(skip.parent);
      }
      if (parents.some((p: any) => !seen.has(p.id) && !skipped.has(p.id)))
        throw Error('A recipe stage has no feature coverage');
    } else if (run.schema !== 1) throw Error('Unexpected feature manifest');
    const covered = new Set<string>();
    let rank = -1;
    const boreGroups = run.groups.filter((g: any) => g.stage === 'bores');
    for (const [index, g] of run.groups.entries()) {
      const stage = plateStages.indexOf(g.stage as PlateStage);
      if (stage < 0 || stage < rank) throw Error('NC stages are out of order');
      rank = stage;
      if (g.sequence !== index + 1 || !Number.isInteger(g.tool) || g.tool < 1 || g.tool > 999)
        throw Error('Invalid NC tool or sequence');
      const filename = `sheet-${sheet}-${String(index + 1).padStart(2, '0')}-${g.stage}-t${g.tool}.nc`;
      if (g.file !== filename || !names.includes(filename))
        throw Error('Missing operation/tool NC file');
      expected.add(filename);
      if (!Array.isArray(g.operations) || !g.operations.length)
        throw Error('Empty NC operation group');
      for (const id of g.operations) {
        const op = operations.find((o: any) => o.id === id);
        if (!op || covered.has(id)) throw Error('Missing or duplicate operation coverage');
        covered.add(id);
        const role =
          op.stage ||
          (op.strategy === 'bore'
            ? 'bores'
            : op.strategy === 'adaptive2d'
              ? 'pocket-roughing'
              : 'internal-contours');
        if (role !== g.stage) throw Error('NC stage does not match job');
        const candidates = op.candidates || [op];
        if (!candidates.some((c: any) => c.tool.number === g.tool))
          throw Error('NC tool does not match job');
      }
      const lastBore = boreGroups.length && g === boreGroups[boreGroups.length - 1];
      if (
        snapshot.camProfile.recipe &&
        Boolean(g.installScrewsAfter) !== (screws && Boolean(lastBore))
      )
        throw Error('Screw-installation stop is missing or misplaced');
    }
    const combined = validateCombined(snapshot, run, files, sheet);
    if (combined) expected.add(combined);
    if (covered.size !== operations.length) throw Error('Not every planned operation was exported');
    if (screws && !boreGroups.length) throw Error('Bore stage required before screw workholding');
    if (snapshot.camProfile.workholding === 'none' && run.screwHoles !== undefined)
      throw Error('Unexpected screw holes for a job held without screws');
  }
  if (expected.size !== files.length || files.some((f) => !expected.has(f.name)))
    throw Error('Unexpected artifacts');
  safetyCheck(snapshot, files, meshes);
}
// Never publish NC that cuts into a part (wrong-side contours, pockets
// clearing outside their opening, etc.).
function safetyCheck(snapshot: any, files: any[], meshes: Meshes | (() => Meshes)) {
  const issues = toolpathIssues(
    snapshot,
    files
      .filter(
        (f) => typeof f.name === 'string' && f.name.endsWith('.nc') && typeof f.bytes === 'string',
      )
      .map((f) => ({ name: f.name, text: Buffer.from(f.bytes, 'base64').toString('utf8') })),
    typeof meshes === 'function' ? meshes() : meshes,
  );
  if (issues.length)
    throw Error(
      issues[0].message + (issues.length > 1 ? ` (${issues.length} files affected)` : ''),
    );
}
/** Posted-NC safety issues of a completed job ([] when clean or template-only), cached as
 * `job-checks:<id>`: written at completion, computed once for jobs completed before that. */
export function jobChecks(d: DatabaseSync, id: string, snapshot?: any): string[] {
  const row = d.prepare('SELECT value FROM settings WHERE key=?').get('job-checks:' + id) as
    | { value: string }
    | undefined;
  if (row) return JSON.parse(row.value);
  const s =
    snapshot ??
    JSON.parse(
      (d.prepare('SELECT snapshot FROM jobs WHERE id=?').get(id) as { snapshot: string }).snapshot,
    );
  const files = (
    d.prepare("SELECT name,bytes FROM artifacts WHERE job=? AND kind='nc'").all(id) as {
      name: string;
      bytes: Uint8Array;
    }[]
  ).map((f) => ({ name: f.name, text: Buffer.from(f.bytes).toString('utf8') }));
  let checks: string[];
  try {
    checks = toolpathIssues(s, files, partMeshes(d, s)).map((i) => i.message);
  } catch (e) {
    checks = [
      `The NC files could not be checked for gouges (${(e as Error).message.replace(/\.$/, '')}).`,
    ];
  } // unchecked is never clean
  d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(
    'job-checks:' + id,
    JSON.stringify(checks),
  );
  return checks;
}
