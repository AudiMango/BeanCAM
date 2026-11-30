import { parseToolpath, MOVE_RAPID, type Toolpath } from './nc-toolpath';
import { CHECK_SEGMENTS, toolDiameters } from './toolpath-check';
import { selectScrews, type ScrewPlan } from './screw-selection';

/** Screw workholding check. After the bore files, screws go through bored part holes into
 * the spoilboard. Counterbored holes are always no-go and cannot be selected. Other holes
 * are no-go when any later move (cut or
 * rapid) brings the cutter into a screw head standing on the part there. Selection is separate:
 * selected no-go holes or insufficient distributed support need one run acknowledgement.
 *
 * Model: a pan head is a cylinder from the stock bottom up to `headHeight` above the stock top
 * (work Z 0), with radius max(head, hole)/2, grown by `clearance` on every side. A flat end
 * mill of radius r at (x, y, z) hits it when its axis is nearer than radius + r and its tip is
 * below the head top. Tool holders are not modelled. */
export type ScrewSettings = { headDiameter: number; headHeight: number; clearance: number };
const inch = 25.4;
export const defaultScrewSettings: ScrewSettings = {
  headDiameter: 0.37 * inch,
  headHeight: 0.25 * inch,
  clearance: 0,
};
export function validScrewSettings(input: unknown): ScrewSettings {
  const v = input as ScrewSettings;
  const ok = (n: unknown, min: number, max: number) =>
    typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
  if (!v || !ok(v.headDiameter, 0.5, 50) || !ok(v.headHeight, 0, 50) || !ok(v.clearance, 0, 25))
    throw Error('Enter a screw head diameter, head height and clearance in range.');
  return { headDiameter: v.headDiameter, headHeight: v.headHeight, clearance: v.clearance };
}

export type ScrewHole = {
  placement: string;
  x: number;
  y: number;
  diameter: number;
  /** A recessed throat that subsequent pocketing can cut around. Never install a screw. */
  counterbored?: boolean;
};
export type ScrewConflict = {
  file: string;
  line: number;
  stage: string;
  tool: number;
  rapid: boolean;
};
export type HoleResult = ScrewHole & {
  safe: boolean;
  conflict?: ScrewConflict;
  /** Maximum radial overlap with a cutter below the head top, across all later moves (mm).
   * Missing means interference could not be measured, not zero interference. */
  interferenceMm?: number;
  /** Absent on historical runs, which installed every clear hole. */
  selected?: boolean;
};
export type ScrewPart = {
  placement: string;
  part: string;
  name: string;
  sheet: number;
  holes: number;
  safe: number;
  plan?: ScrewPlan;
};
export type ScrewCheck =
  | { status: 'unchecked'; reason: string }
  | {
      status: 'checked';
      settings: ScrewSettings;
      sheets: { sheet: number; holes: HoleResult[]; unchecked?: string }[];
      parts: ScrewPart[];
      selectionVersion?: 1;
      /** Placements requiring a screw-risk acknowledgement. */
      unsafe: string[];
    };

const fileStage = /^sheet-\d+-\d{2,4}-([a-z-]+)-t\d+\.nc$/;
const EPS = 1e-6;

/** Holes of a sheet, bucketed so each move only tests nearby holes. */
function holeIndex(holes: HoleResult[], cell: number) {
  const grid = new Map<string, number[]>();
  holes.forEach((h, i) => {
    const k = Math.floor(h.x / cell) + ',' + Math.floor(h.y / cell);
    const list = grid.get(k);
    if (list) list.push(i);
    else grid.set(k, [i]);
  });
  return (x0: number, y0: number, x1: number, y1: number) => {
    const found: number[] = [];
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++)
      for (let j = Math.floor(y0 / cell); j <= Math.floor(y1 / cell); j++)
        for (const n of grid.get(i + ',' + j) || []) found.push(n);
    return found;
  };
}

/** Lowest Z of segment a→b while its XY lies within `reach` of (cx, cy), or null. */
export function lowestWithin(
  a: [number, number, number],
  b: [number, number, number],
  cx: number,
  cy: number,
  reach: number,
): number | null {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    ex = a[0] - cx,
    ey = a[1] - cy,
    A = dx * dx + dy * dy,
    B = 2 * (ex * dx + ey * dy),
    C = ex * ex + ey * ey - reach * reach;
  let t0: number, t1: number;
  if (A < 1e-12) {
    if (C >= -EPS) return null;
    t0 = 0;
    t1 = 1;
  } else {
    const disc = B * B - 4 * A * C;
    if (disc <= 0) return null;
    const s = Math.sqrt(disc);
    t0 = Math.max(0, (-B - s) / (2 * A));
    t1 = Math.min(1, (-B + s) / (2 * A));
    if (t1 - t0 <= EPS) return null;
  }
  const z = (t: number) => a[2] + (b[2] - a[2]) * t;
  return Math.min(z(t0), z(t1));
}

/** Closest XY approach on only the portion below the screw head top. This measures the worst
 * radial interference, independent of NC segmentation/feed/repeated passes. It is a ranking
 * of the existing cylindrical collision model, not a prediction of cutting force or damage. */
function radialInterference(
  a: [number, number, number],
  b: [number, number, number],
  h: ScrewHole,
  reach: number,
  top: number,
): number {
  let lo = 0,
    hi = 1;
  const dz = b[2] - a[2];
  if (dz > 0) hi = Math.min(1, (top - a[2]) / dz);
  else if (dz < 0) lo = Math.max(0, (top - a[2]) / dz);
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    square = dx * dx + dy * dy;
  const t = square
    ? Math.max(lo, Math.min(hi, ((h.x - a[0]) * dx + (h.y - a[1]) * dy) / square))
    : lo;
  return Math.max(0, reach - Math.hypot(a[0] + dx * t - h.x, a[1] + dy * t - h.y));
}

/** Marks holes no-go for one parsed program. Returns a reason when moves cannot be checked. */
function checkPath(
  path: Toolpath,
  file: string,
  holes: HoleResult[],
  settings: ScrewSettings,
  diameterOf: (tool: number) => number | undefined,
  include: (segmentSection: number) => boolean,
): string | null {
  const top = settings.headHeight + settings.clearance;
  const radius = (h: HoleResult) =>
    Math.max(settings.headDiameter, h.diameter) / 2 + settings.clearance;
  const maxRadius = Math.max(0, ...holes.map(radius));
  const near = holeIndex(holes, Math.max(10, maxRadius * 2));
  const stageOf = (section: number) => {
    const s = path.sectionList[section]?.stage;
    return s && s !== 'other' ? s : fileStage.exec(file)?.[1] || 'other';
  };
  const hit = (
    tool: number,
    a: [number, number, number],
    b: [number, number, number],
    line: number,
    section: number,
    rapid: boolean,
  ): string | null => {
    const d = diameterOf(tool);
    if (!d) return `T${tool} has no known diameter`;
    const r = d / 2,
      reach = maxRadius + r;
    for (const n of near(
      Math.min(a[0], b[0]) - reach,
      Math.min(a[1], b[1]) - reach,
      Math.max(a[0], b[0]) + reach,
      Math.max(a[1], b[1]) + reach,
    )) {
      const h = holes[n];
      const low = lowestWithin(a, b, h.x, h.y, radius(h) + r);
      if (low !== null && low < top - EPS) {
        h.safe = false;
        const interference = radialInterference(a, b, h, radius(h) + r, top);
        if (!h.conflict || interference > (h.interferenceMm ?? 0) + EPS)
          h.conflict = { file, line: line + 1, stage: stageOf(section), tool, rapid };
        h.interferenceMm = Math.max(h.interferenceMm ?? 0, interference);
      }
    }
    return null;
  };
  const p = path.positions;
  for (let i = 0; i < path.segmentCount; i++) {
    const o = i * 6;
    if (Math.min(p[o + 2], p[o + 5]) >= top - EPS || !include(path.sections[i])) continue;
    const problem = hit(
      path.tools[i],
      [p[o], p[o + 1], p[o + 2]],
      [p[o + 3], p[o + 4], p[o + 5]],
      path.lines[i],
      path.sections[i],
      path.kinds[i] === MOVE_RAPID,
    );
    if (problem) return problem;
  }
  // Moves from an unknown position (after G53/G28) are checked where they end.
  for (const j of path.jumps || []) {
    if (j.z >= top - EPS || !include(j.section)) continue;
    const point: [number, number, number] = [j.x, j.y, j.z];
    const problem = hit(j.tool, point, point, j.line, j.section, j.rapid);
    if (problem) return problem;
  }
  return null;
}

/** Screw-hole safety of a completed run's posted NC. `files` holds the NC programs and the
 * sheets' run-order JSON. Runs whose run order has no `screwHoles` (older Fusion runner or no
 * cutting recipe) are reported as unchecked. */
export function screwCheck(
  snapshot: any,
  files: { name: string; text: string }[],
  settings: ScrewSettings,
  maxSegments = CHECK_SEGMENTS,
): ScrewCheck {
  const placed: {
    id: string;
    part: string;
    sheet: number;
    x?: number;
    y?: number;
    rot?: number;
  }[] = snapshot?.placed || [];
  const sheets = [...new Set(placed.map((p) => p.sheet))].sort((a, b) => a - b);
  if (!sheets.length) return { status: 'unchecked', reason: 'The run has no placed parts.' };
  const diameters = toolDiameters(snapshot),
    names = new Map<string, string>(
      (snapshot.parts || []).map((p: any) => [p.id, String(p.name || '')]),
    );
  const result: Extract<ScrewCheck, { status: 'checked' }>['sheets'] = [];
  for (const sheet of sheets) {
    const order = files.find((f) => f.name === `sheet-${sheet}-run-order.json`);
    let run: any;
    try {
      run = order && JSON.parse(order.text);
    } catch {
      run = null;
    }
    const holesIn = run?.screwHoles;
    if (!Array.isArray(holesIn))
      return {
        status: 'unchecked',
        reason: 'This run was made before Fusion reported its bored holes.',
      };
    const onSheet = new Set(placed.filter((p) => p.sheet === sheet).map((p) => p.id));
    if (
      holesIn.length > 20000 ||
      holesIn.some(
        (h: any) =>
          !onSheet.has(h?.placement) ||
          ![h.x, h.y, h.diameter].every((n) => typeof n === 'number' && Number.isFinite(n)) ||
          h.diameter <= 0 ||
          (h.counterbored !== undefined && typeof h.counterbored !== 'boolean'),
      )
    )
      return { status: 'unchecked', reason: 'Fusion reported unreadable bored holes.' };
    const holes: HoleResult[] = holesIn.map((h: ScrewHole) => ({
      placement: h.placement,
      x: h.x,
      y: h.y,
      diameter: h.diameter,
      ...(h.counterbored ? { counterbored: true } : {}),
      safe: !h.counterbored,
      interferenceMm: 0,
    }));
    const groups: { file?: string; installScrewsAfter?: boolean }[] = Array.isArray(run.groups)
      ? run.groups
      : [];
    const stop = groups.findIndex((g) => g?.installScrewsAfter === true);
    // Individual files after the screw stop, and the one-path alternative after its bores.
    const later: { name: string; include: (stage: string) => boolean }[] = [];
    if (stop >= 0)
      for (const g of groups.slice(stop + 1))
        if (typeof g?.file === 'string') later.push({ name: g.file, include: () => true });
    for (const f of files)
      if (new RegExp(`^sheet-${sheet}-one-path-t\\d+\\.nc$`).test(f.name))
        later.push({ name: f.name, include: (stage) => stage !== 'bores' });
    let unchecked: string | undefined =
      stop < 0
        ? 'No screw-installation stop was reported.'
        : !later.length
          ? 'No later toolpath was reported for the screw check.'
          : undefined;
    for (const { name, include } of later) {
      const file = files.find((f) => f.name === name);
      let path: Toolpath;
      try {
        if (!file) throw Error('file missing');
        path = parseToolpath(file.text, { maxSegments });
      } catch (e) {
        const reason = (e as Error).message;
        if (/^No drawable toolpath/.test(reason)) continue;
        unchecked = `${name}: ${reason}`;
        break;
      }
      const problem = checkPath(
        path,
        name,
        holes,
        settings,
        (tool) => diameters.get(tool) ?? path.headerTools[tool],
        (section) => include(path.sectionList[section]?.stage || 'other'),
      );
      if (problem) {
        unchecked = `${name}: ${problem}`;
        break;
      }
    }
    // A program that could not be checked leaves no hole known to be safe.
    if (unchecked)
      for (const h of holes) {
        h.safe = false;
        delete h.interferenceMm;
      }
    result.push({ sheet, holes, ...(unchecked ? { unchecked } : {}) });
  }
  const parts: ScrewPart[] = placed.map((p) => {
    const holes = result
      .find((s) => s.sheet === p.sheet)!
      .holes.filter((h) => h.placement === p.id);
    return {
      placement: p.id,
      part: p.part,
      name: names.get(p.part) || 'Part',
      sheet: p.sheet,
      holes: holes.length,
      safe: holes.filter((h) => h.safe).length,
      plan: selectScrews(
        holes,
        p,
        snapshot.parts?.find((part: any) => part.id === p.part)?.geometry,
        String(snapshot.stock?.material || ''),
        snapshot.stock?.t,
        settings,
        snapshot.camProfile?.materialKind,
      ),
    };
  });
  return {
    status: 'checked',
    settings,
    sheets: result,
    parts,
    selectionVersion: 1,
    unsafe: parts.filter((p) => p.plan!.issues.length).map((p) => p.placement),
  };
}
