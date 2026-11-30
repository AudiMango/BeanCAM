import { toolAt, type Toolpath } from './nc-toolpath';

export type OutputFile = { id: string; name: string; kind: string };
export type RunGroup = {
  sequence: number;
  stage: string;
  tool: number;
  file: string;
  installScrewsAfter?: boolean;
};
export type ProgramFile = {
  id: string;
  name: string;
  stage: string | null;
  tool: number | null;
  sequence: number;
  installScrewsAfter: boolean;
};
export type SheetOutputs = {
  sheet: number;
  individual: ProgramFile[];
  onePath: ProgramFile | null;
  runOrder: OutputFile | null;
};

const individualName = /^sheet-(\d+)-(\d{2,4})-([a-z-]+)-t(\d+)\.nc$/,
  onePathName = /^sheet-(\d+)-one-path-t(\d+)\.nc$/,
  legacyName = /^sheet-(\d+)\.nc$/,
  runOrderName = /^sheet-(\d+)-run-order\.json$/;

/** Group a completed job's outputs by sheet. The one-path program is an
 * alternative to the individual files, never an extra program. */
export function sheetOutputs(
  files: OutputFile[],
  runOrders: Record<number, { groups?: RunGroup[] }> = {},
): SheetOutputs[] {
  const sheets = new Map<number, SheetOutputs>();
  const sheet = (n: number) => {
    if (!sheets.has(n)) sheets.set(n, { sheet: n, individual: [], onePath: null, runOrder: null });
    return sheets.get(n)!;
  };
  for (const f of files) {
    let m;
    if ((m = runOrderName.exec(f.name))) sheet(+m[1]).runOrder = f;
    else if ((m = onePathName.exec(f.name)))
      sheet(+m[1]).onePath = {
        id: f.id,
        name: f.name,
        stage: null,
        tool: +m[2],
        sequence: 0,
        installScrewsAfter: false,
      };
    else if ((m = individualName.exec(f.name))) {
      const n = +m[1],
        group = runOrders[n]?.groups?.find((g) => g.file === f.name);
      sheet(n).individual.push({
        id: f.id,
        name: f.name,
        stage: m[3],
        tool: +m[4],
        sequence: +m[2],
        installScrewsAfter: !!group?.installScrewsAfter,
      });
    } else if ((m = legacyName.exec(f.name)))
      sheet(+m[1]).individual.push({
        id: f.id,
        name: f.name,
        stage: null,
        tool: null,
        sequence: 1,
        installScrewsAfter: false,
      });
    else if (f.kind === 'nc')
      sheet(0).individual.push({
        id: f.id,
        name: f.name,
        stage: null,
        tool: null,
        sequence: 999,
        installScrewsAfter: false,
      });
  }
  for (const s of sheets.values()) {
    s.individual.sort((a, b) => a.sequence - b.sequence || a.name.localeCompare(b.name));
    // Older manifests without the flag: the stop follows the last bore file.
    if (!s.individual.some((f) => f.installScrewsAfter) && !runOrders[s.sheet]) {
      const bores = s.individual.filter((f) => f.stage === 'bores');
      if (bores.length && bores.length < s.individual.length)
        bores[bores.length - 1].installScrewsAfter = true;
    }
  }
  return [...sheets.values()]
    .filter((s) => s.individual.length || s.onePath)
    .sort((a, b) => a.sheet - b.sheet);
}

export type Program = { file: ProgramFile; path: Toolpath; offset: number };
export type Marker = {
  time: number;
  kind: 'pause' | 'section' | 'file';
  label: string;
  stage?: string;
  program: number;
};

/** Lay programs end to end. Pauses between individual files come from the run order. */
export function buildTimeline(entries: { file: ProgramFile; path: Toolpath }[]) {
  const programs: Program[] = [],
    markers: Marker[] = [];
  let offset = 0;
  entries.forEach(({ file, path }, index) => {
    programs.push({ file, path, offset });
    if (entries.length > 1)
      markers.push({ time: offset, kind: 'file', label: file.name, program: index });
    for (const s of path.sectionList)
      if (path.segmentCount && s.segment < path.segmentCount)
        markers.push({
          time: offset + s.time,
          kind: 'section',
          label: s.name,
          stage: s.stage,
          program: index,
        });
    for (const e of path.events)
      if (e.kind === 'pause')
        markers.push({ time: offset + e.time, kind: 'pause', label: e.message, program: index });
    offset += path.totals.time;
    if (file.installScrewsAfter && index < entries.length - 1)
      markers.push({
        time: offset,
        kind: 'pause',
        label: 'Install workholding screws through part holes before the next file',
        program: index,
      });
  });
  return { programs, markers, total: offset };
}

/** When the workholding screws are in: the start of the first move after the bores (the
 * next individual file, or the one-path program's first later section). Null without bores. */
export function screwInstallTime(programs: Program[]): number | null {
  let bores = false;
  for (const p of programs) {
    if (p.file.stage === 'bores') {
      bores = true;
      continue;
    }
    if (p.file.stage) return bores ? p.offset : null;
    for (const s of p.path.sectionList) {
      if (s.stage === 'bores') bores = true;
      else if (bores) return p.offset + s.time;
    }
  }
  return null;
}

/** Active program, segment and tool position at global time t. */
export function locate(programs: Program[], t: number) {
  if (!programs.length) return null;
  let index = programs.length - 1;
  for (let i = 0; i < programs.length; i++) {
    const p = programs[i];
    if (t < p.offset + p.path.totals.time || i === programs.length - 1) {
      index = i;
      break;
    }
  }
  const p = programs[index],
    local = Math.max(0, t - p.offset),
    at = toolAt(p.path, local);
  return at ? { program: index, local, ...at } : null;
}

/** Animation-frame timestamps can precede the effect's performance.now() on resume.
 * Never rewind into a program pause that the operator has already acknowledged. */
export function advancePlaybackTime(time: number, elapsedMs: number, speed: number, total: number) {
  return Math.min(total, time + (Math.max(0, elapsedMs) / 1000) * speed);
}

/** First pause marker crossed when moving from a to b (a < b). */
export function pauseBetween(markers: Marker[], a: number, b: number) {
  return markers.find((m) => m.kind === 'pause' && m.time > a + 1e-9 && m.time <= b);
}

export function formatDuration(seconds: number) {
  const s = Math.max(0, Math.round(seconds)),
    h = Math.floor(s / 3600),
    m = Math.floor((s % 3600) / 60),
    r = s % 60;
  return h
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${m}:${String(r).padStart(2, '0')}`;
}
