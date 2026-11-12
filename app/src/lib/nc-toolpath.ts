/** Read posted NC (grblHAL-style G-code) into 3D tool-centre segments in work mm.
 * Never executes or alters the NC. Unsupported modes stop with a clear error
 * rather than drawing a guessed path. Times are estimates, not machine timing. */

export const MOVE_RAPID = 0,
  MOVE_CUT = 1,
  MOVE_PLUNGE = 2,
  MOVE_AIR = 3;
export type MoveKind = typeof MOVE_RAPID | typeof MOVE_CUT | typeof MOVE_PLUNGE | typeof MOVE_AIR;
export const moveLabels = ['Rapid', 'Cutting', 'Plunge', 'Feed above stock'] as const;
export const knownStages = [
  'bores',
  'pocket-roughing',
  'pocket-finishing',
  'internal-contours',
  'outside-contours',
] as const;

/** Rapid limits in mm/min. grbl limits each axis separately. */
export type RapidRates = { xy: number; z: number };
export const defaultRapidRates: RapidRates = { xy: 200 * 25.4, z: 100 * 25.4 };

export type ToolpathSection = {
  name: string;
  stage: string;
  feature: number | null;
  line: number;
  segment: number;
  time: number;
};
export type ToolpathEvent = {
  kind: 'pause' | 'dwell' | 'tool' | 'gap' | 'end';
  line: number;
  segment: number;
  time: number;
  message: string;
};
export type Toolpath = {
  segmentCount: number;
  /** x1,y1,z1,x2,y2,z2 per segment. */
  positions: Float32Array;
  kinds: Uint8Array;
  /** Zero-based source line of each segment. */
  lines: Uint32Array;
  sections: Uint16Array;
  tools: Uint16Array;
  /** Programmed feed (mm/min); 0 for rapids. */
  feeds: Float32Array;
  /** Estimated seconds from program start. Gaps between segments are dwells. */
  startTimes: Float64Array;
  endTimes: Float64Array;
  sectionList: ToolpathSection[];
  events: ToolpathEvent[];
  /** Diameters (mm) declared in the post header, e.g. (T2 D=4 …). */
  headerTools: Record<number, number>;
  bounds: { min: [number, number, number]; max: [number, number, number] } | null;
  totals: {
    time: number;
    cutTime: number;
    rapidTime: number;
    dwellTime: number;
    cutLength: number;
    rapidLength: number;
    pauses: number;
    undrawnMoves: number;
  };
  warnings: string[];
  lineCount: number;
  /** Moves from an unknown position (after G53/G28/G30) to a known one. They are
   * not drawn or timed, but the safety check still checks where they end. */
  jumps: ToolpathJump[];
};
export type ToolpathJump = {
  line: number;
  x: number;
  y: number;
  z: number;
  tool: number;
  section: number;
  rapid: boolean;
};
export type ParseOptions = {
  rapid?: RapidRates;
  /** Optional stock (mm) for outside-stock / below-bottom checks. */
  stock?: { w: number; h: number; t: number };
  maxSegments?: number;
};

const tau = Math.PI * 2;
const allowedG = new Set([
  0, 1, 2, 3, 4, 17, 18, 19, 20, 21, 28, 30, 40, 43, 43.1, 49, 53, 54, 61, 61.1, 64, 80, 90, 90.1,
  91, 91.1, 94,
]);
const knownM = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 30]);
const word = /([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g;

function sweep(a: number, b: number, cw: boolean) {
  let d = (b - a) % tau;
  if (cw) {
    if (d >= 0) d -= tau;
  } else if (d <= 0) d += tau;
  return d;
}

class Growable<T extends Float32Array | Float64Array | Uint8Array | Uint16Array | Uint32Array> {
  data: T;
  length = 0;
  constructor(
    private make: (n: number) => T,
    private width: number,
  ) {
    this.data = make(1024 * width);
  }
  reserve() {
    if ((this.length + 1) * this.width > this.data.length) {
      const next = this.make(this.data.length * 2);
      next.set(this.data as never);
      this.data = next;
    }
  }
  trimmed(): T {
    return this.data.slice(0, this.length * this.width) as T;
  }
}

export function parseToolpath(text: string, options: ParseOptions = {}): Toolpath {
  const rapid = options.rapid || defaultRapidRates;
  if (!(rapid.xy > 0 && rapid.z > 0 && Number.isFinite(rapid.xy) && Number.isFinite(rapid.z)))
    throw Error('Invalid rapid rates');
  const maxSegments = options.maxSegments ?? 3_000_000;
  const positions = new Growable((n) => new Float32Array(n), 6),
    kinds = new Growable((n) => new Uint8Array(n), 1),
    lineIds = new Growable((n) => new Uint32Array(n), 1),
    sectionIds = new Growable((n) => new Uint16Array(n), 1),
    toolIds = new Growable((n) => new Uint16Array(n), 1),
    feeds = new Growable((n) => new Float32Array(n), 1),
    starts = new Growable((n) => new Float64Array(n), 1),
    ends = new Growable((n) => new Float64Array(n), 1);
  const warnings = new Set<string>();
  const sectionList: ToolpathSection[] = [],
    events: ToolpathEvent[] = [],
    headerTools: Record<number, number> = {};
  const totals = {
    time: 0,
    cutTime: 0,
    rapidTime: 0,
    dwellTime: 0,
    cutLength: 0,
    rapidLength: 0,
    pauses: 0,
    undrawnMoves: 0,
  };
  const min: [number, number, number] = [Infinity, Infinity, Infinity],
    max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let scale = 1,
    absolute = true,
    arcAbsolute = false,
    motion = 0,
    plane = 17,
    feed = 0,
    tool = 0,
    pendingTool = 0,
    time = 0,
    lastComment = '',
    unitsSeen = false,
    headerScale = 1,
    missingFeed = false,
    belowBottom = 0,
    deepest = Infinity,
    outsideStock = 0,
    firstOutsideLine = -1;
  let pos = [NaN, NaN, NaN];
  const jumps: ToolpathJump[] = [];
  const count = () => kinds.length;
  const section = () => {
    if (!sectionList.length)
      sectionList.push({
        name: 'Program',
        stage: 'other',
        feature: null,
        line: 0,
        segment: 0,
        time: 0,
      });
    return sectionList.length - 1;
  };
  const stock = options.stock;
  function add(a: number[], b: number[], kind: MoveKind, line: number) {
    if (![...a, ...b].every(Number.isFinite)) throw Error('Nonfinite NC coordinates');
    if (count() >= maxSegments)
      throw Error('Toolpath exceeds the viewer limit of ' + maxSegments + ' segments');
    const dx = Math.abs(b[0] - a[0]),
      dy = Math.abs(b[1] - a[1]),
      dz = Math.abs(b[2] - a[2]),
      length = Math.hypot(dx, dy, dz);
    // Per-axis limits apply to feeds as well as rapids on grbl controllers.
    const axisMinutes = Math.max(dx / rapid.xy, dy / rapid.xy, dz / rapid.z);
    let minutes = axisMinutes;
    if (kind !== MOVE_RAPID) {
      if (feed > 0) minutes = Math.max(length / feed, axisMinutes);
      else missingFeed = true;
    }
    const seconds = minutes * 60;
    for (const g of [positions, kinds, lineIds, sectionIds, toolIds, feeds, starts, ends])
      g.reserve();
    positions.data.set([a[0], a[1], a[2], b[0], b[1], b[2]], positions.length * 6);
    const i = count();
    kinds.data[i] = kind;
    lineIds.data[i] = line;
    sectionIds.data[i] = section();
    toolIds.data[i] = tool;
    feeds.data[i] = kind === MOVE_RAPID ? 0 : feed;
    starts.data[i] = time;
    time += seconds;
    ends.data[i] = time;
    for (const g of [positions, kinds, lineIds, sectionIds, toolIds, feeds, starts, ends])
      g.length++;
    if (kind === MOVE_RAPID) {
      totals.rapidTime += seconds;
      totals.rapidLength += length;
    } else {
      totals.cutTime += seconds;
      totals.cutLength += length;
    }
    for (const p of [a, b])
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], p[k]);
        max[k] = Math.max(max[k], p[k]);
      }
    if (stock && kind !== MOVE_RAPID) {
      const low = Math.min(a[2], b[2]);
      if (low < -stock.t - 0.01) {
        belowBottom++;
        deepest = Math.min(deepest, low);
      }
      const tol = 0.01;
      if (
        low < 0 &&
        [a, b].some(
          (p) => p[0] < -tol || p[1] < -tol || p[0] > stock.w + tol || p[1] > stock.h + tol,
        )
      ) {
        outsideStock++;
        if (firstOutsideLine < 0) firstOutsideLine = line;
      }
    }
  }
  function classify(a: number[], b: number[]): MoveKind {
    if (motion === 0) return MOVE_RAPID;
    if (Math.min(a[2], b[2]) > 1e-6) return MOVE_AIR;
    if (b[2] < a[2] - 1e-6 && Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6) return MOVE_PLUNGE;
    return MOVE_CUT;
  }
  const event = (kind: ToolpathEvent['kind'], line: number, message: string) =>
    events.push({ kind, line, segment: count(), time, message });

  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const raw = lines[index];
    const comments = [...raw.matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim());
    const outside = raw.replace(/\([^)]*\)/g, ''),
      semicolon = outside.indexOf(';');
    if (semicolon >= 0) comments.push(outside.slice(semicolon + 1).trim());
    for (const comment of comments) {
      const sectionMatch = /^BeanCAM[_:]([a-z-]+?)(?:[_~]f(\d+))?$/i.exec(comment);
      const header = /^T(\d+)\s+D=([\d.]+)/i.exec(comment);
      if (sectionMatch) {
        // Recipe operations are named after their id, e.g. BeanCAM_bean-plate-recipe-bores.
        const id = sectionMatch[1].toLowerCase(),
          stage = knownStages.find((s) => id === s || id.endsWith('-' + s));
        sectionList.push({
          name: comment,
          stage: stage || 'other',
          feature: sectionMatch[2] ? Number(sectionMatch[2]) : null,
          line: index,
          segment: count(),
          time,
        });
      } else if (header) headerTools[Number(header[1])] = Number(header[2]);
      else if (comment) lastComment = comment;
    }
    const line = outside.split(';')[0].toUpperCase();
    if (!line.trim()) continue;
    if (/[#[\]/]/.test(line) || /\bO\s*\d/.test(line) || /[ABCUVW]\s*[-+.\d]/.test(line))
      throw Error(
        `Line ${index + 1}: NC contains unsupported expressions, subprograms or additional axes; viewer stopped`,
      );
    const words = [...line.matchAll(word)];
    if (line.replace(word, '').replace(/[\s%]/g, ''))
      throw Error(`Line ${index + 1}: NC contains unreadable instructions; viewer stopped`);
    const values: Record<string, number> = {};
    for (const w of words) values[w[1]] = Number(w[2]);
    const gs = words.filter((w) => w[1] === 'G').map((w) => Number(w[2]));
    const ms = words.filter((w) => w[1] === 'M').map((w) => Number(w[2]));
    if (gs.some((g) => [10, 52, 92, 55, 56, 57, 58, 59, 41, 42, 93].includes(g)))
      throw Error(
        `Line ${index + 1}: NC uses an offset, compensation or feed mode this viewer does not support`,
      );
    if (gs.some((g) => g >= 81 && g <= 89))
      throw Error(`Line ${index + 1}: canned cycles are not supported by this viewer`);
    if (gs.some((g) => !allowedG.has(g)) || ms.some((m) => m === 98 || m === 99))
      throw Error(`Line ${index + 1}: NC contains an unsupported command; viewer stopped`);
    for (const m of ms) if (!knownM.has(m)) warnings.add(`M${m} is not interpreted by the viewer.`);
    for (const g of gs) {
      if (g === 17 || g === 18 || g === 19) plane = g;
      if (g === 20 || g === 21) {
        scale = g === 20 ? 25.4 : 1;
        if (!unitsSeen) headerScale = scale;
        unitsSeen = true;
      }
      if (g === 90) absolute = true;
      if (g === 91) absolute = false;
      if (g === 90.1) arcAbsolute = true;
      if (g === 91.1) arcAbsolute = false;
      if (g <= 3 && Number.isInteger(g)) motion = g;
    }
    if ('F' in values) feed = values.F * scale;
    if ('T' in values) pendingTool = values.T;
    if (ms.includes(6)) {
      tool = 'T' in values ? values.T : pendingTool;
      event('tool', index, `Tool change to T${tool}`);
    } else if ('T' in values && !tool) tool = values.T;
    if (ms.includes(0) || ms.includes(1)) {
      totals.pauses++;
      event(
        'pause',
        index,
        lastComment || (ms.includes(0) ? 'Program stop (M0)' : 'Optional stop (M1)'),
      );
    }
    if (ms.includes(2) || ms.includes(30)) event('end', index, 'Program end');
    if (gs.includes(4)) {
      const seconds = values.P ?? 0;
      if (!Number.isFinite(seconds) || seconds < 0) throw Error(`Line ${index + 1}: invalid dwell`);
      if (seconds > 0) {
        event('dwell', index, `Dwell ${seconds} s`);
        time += seconds;
        totals.dwellTime += seconds;
      }
      continue;
    }
    // Tool length offsets (G43/G49) do not move the tool unless the line has axis words.
    if (
      gs.some((g) => g === 43 || g === 43.1 || g === 49) &&
      !['X', 'Y', 'Z'].some((k) => k in values)
    )
      continue;
    const axes = (['X', 'Y', 'Z'] as const).filter((a) => a in values);
    if (gs.includes(53)) {
      // Machine coordinates cannot be placed in work coordinates without the
      // controller's offsets, so these moves are neither drawn nor timed.
      if (axes.length) {
        for (const axis of axes) pos['XYZ'.indexOf(axis)] = NaN;
        totals.undrawnMoves++;
        event('gap', index, `Machine-coordinate move (G53 ${axes.join(' ')}) not drawn`);
        warnings.add('Machine-coordinate (G53) moves are not drawn or timed.');
      }
      continue;
    }
    if (gs.includes(28) || gs.includes(30)) {
      for (const axis of axes.length ? axes : (['X', 'Y', 'Z'] as const))
        pos['XYZ'.indexOf(axis)] = NaN;
      totals.undrawnMoves++;
      event('gap', index, 'Machine home move not drawn');
      warnings.add('Machine home (G28/G30) moves are not drawn or timed.');
      continue;
    }
    if (!['X', 'Y', 'Z', 'I', 'J', 'K', 'R'].some((k) => k in values)) continue;
    const next = [...pos];
    for (const axis of axes) {
      const k = 'XYZ'.indexOf(axis);
      if (!absolute && !Number.isFinite(pos[k]))
        throw Error(`Line ${index + 1}: incremental move starts at an unknown position`);
      next[k] = (absolute ? 0 : pos[k]) + values[axis] * scale;
    }
    if (motion < 2) {
      if (pos.every(Number.isFinite) && next.every(Number.isFinite))
        add(pos, next, classify(pos, next), index);
      else {
        if (next.every(Number.isFinite))
          jumps.push({
            line: index,
            x: next[0],
            y: next[1],
            z: next[2],
            tool,
            section: sectionList.length - 1,
            rapid: motion === 0,
          });
        if (count()) totals.undrawnMoves++;
      }
      pos = next;
      continue;
    }
    if (!pos.every(Number.isFinite) || !next.every(Number.isFinite))
      throw Error(`Line ${index + 1}: arc starts or ends at an unknown position`);
    // In-plane axes (u,v) and the helical axis (w), as indices into XYZ.
    const [u, v, w, iu, iv] =
      plane === 17 ? [0, 1, 2, 'I', 'J'] : plane === 18 ? [2, 0, 1, 'K', 'I'] : [1, 2, 0, 'J', 'K'];
    const sx = pos[u as number],
      sy = pos[v as number],
      ex = next[u as number],
      ey = next[v as number];
    let cx: number, cy: number;
    if ('R' in values) {
      const r = Math.abs(values.R * scale),
        dx = ex - sx,
        dy = ey - sy,
        d = Math.hypot(dx, dy);
      if (d < 1e-9 || d > 2 * r + 1e-5) throw Error(`Line ${index + 1}: invalid radius arc`);
      const h = Math.sqrt(Math.max(0, r * r - (d * d) / 4));
      const candidates = [-1, 1].map((s) => ({
        x: (sx + ex) / 2 - (s * dy * h) / d,
        y: (sy + ey) / 2 + (s * dx * h) / d,
      }));
      const chosen =
        candidates.find(
          (c) =>
            Math.abs(
              sweep(Math.atan2(sy - c.y, sx - c.x), Math.atan2(ey - c.y, ex - c.x), motion === 2),
            ) >
              Math.PI + 1e-8 ===
            values.R < 0,
        ) || candidates[0];
      cx = chosen.x;
      cy = chosen.y;
    } else if ((iu as string) in values || (iv as string) in values) {
      const ci = values[iu as string],
        cj = values[iv as string];
      cx = arcAbsolute ? (ci ?? sx / scale) * scale : sx + (ci || 0) * scale;
      cy = arcAbsolute ? (cj ?? sy / scale) * scale : sy + (cj || 0) * scale;
    } else throw Error(`Line ${index + 1}: arc has no center or radius`);
    const radius = Math.hypot(sx - cx, sy - cy),
      endRadius = Math.hypot(ex - cx, ey - cy);
    if (radius < 1e-9 || Math.abs(radius - endRadius) > Math.max(0.03, radius * 0.001))
      throw Error(`Line ${index + 1}: arc radius does not match its endpoints`);
    const start = Math.atan2(sy - cy, sx - cx),
      angle = sweep(start, Math.atan2(ey - cy, ex - cx), motion === 2);
    const steps = Math.max(
      1,
      Math.ceil(
        Math.abs(angle) / Math.min(Math.PI / 36, 2 * Math.acos(Math.max(-1, 1 - 0.01 / radius))),
      ),
    );
    if (steps > 200000) throw Error(`Line ${index + 1}: arc exceeds the viewer limit`);
    let previous = pos;
    for (let i = 1; i <= steps; i++) {
      const point = [...pos];
      const a = start + (angle * i) / steps;
      point[u as number] = i === steps ? ex : cx + radius * Math.cos(a);
      point[v as number] = i === steps ? ey : cy + radius * Math.sin(a);
      point[w as number] = pos[w as number] + ((next[w as number] - pos[w as number]) * i) / steps;
      add(previous, point, classify(previous, point), index);
      previous = point;
    }
    pos = next;
  }
  if (!count()) throw Error('No drawable toolpath found in this file');
  if (missingFeed)
    warnings.add('Some feed moves have no feed rate; their time uses axis limits only.');
  if (belowBottom)
    warnings.add(
      `${belowBottom} cutting moves go below the stock bottom (deepest Z ${deepest.toFixed(3)} mm / ${(deepest / 25.4).toFixed(4)} in).`,
    );
  if (outsideStock)
    warnings.add(
      `${outsideStock} cutting moves below the stock top are outside the stock outline (first at line ${firstOutsideLine + 1}).`,
    );
  if (headerScale !== 1)
    for (const key of Object.keys(headerTools)) headerTools[Number(key)] *= headerScale;
  totals.time = time;
  return {
    segmentCount: count(),
    positions: positions.trimmed(),
    kinds: kinds.trimmed(),
    lines: lineIds.trimmed(),
    sections: sectionIds.trimmed(),
    tools: toolIds.trimmed(),
    feeds: feeds.trimmed(),
    startTimes: starts.trimmed(),
    endTimes: ends.trimmed(),
    sectionList,
    events,
    headerTools,
    bounds: { min, max },
    totals,
    warnings: [...warnings],
    lineCount: lines.length,
    jumps,
  };
}

/** Number of segments whose end time is at or before t (binary search). */
export function segmentsDone(endTimes: Float64Array, t: number) {
  let lo = 0,
    hi = endTimes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (endTimes[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Tool-centre position and active segment at time t. */
export function toolAt(path: Toolpath, t: number) {
  if (!path.segmentCount) return null;
  let i = Math.min(segmentsDone(path.endTimes, t), path.segmentCount - 1);
  // Between moves (a boundary, dwell or pause), report the move just finished.
  if (i > 0 && t <= path.startTimes[i]) i--;
  const start = path.startTimes[i],
    end = path.endTimes[i];
  const f = end > start ? Math.min(1, Math.max(0, (t - start) / (end - start))) : t >= end ? 1 : 0;
  const p = path.positions,
    o = i * 6;
  return {
    segment: i,
    point: [0, 1, 2].map((k) => p[o + k] + (p[o + 3 + k] - p[o + k]) * f) as [
      number,
      number,
      number,
    ],
  };
}

export function transferables(path: Toolpath): ArrayBuffer[] {
  return [
    path.positions,
    path.kinds,
    path.lines,
    path.sections,
    path.tools,
    path.feeds,
    path.startTimes,
    path.endTimes,
  ].map((a) => a.buffer as ArrayBuffer);
}
