import { unzipSync, strFromU8 } from 'fflate';
import type { DatabaseSync } from 'node:sqlite';
export type LibraryPreset = {
  id: string;
  name: string;
  material: 'polycarbonate' | '6061' | '7075' | 'unspecified';
  rpm: number | null;
  feed: number | null;
  plunge: number | null;
  ramp: number | null;
  stepdown: number | null;
  stepover: number | null;
  coolant: string;
};
/** Tools BeanCAM can use: flat end mills (libraries without a type are taken as such). */
export const isFlatEndMill = (t: { type?: string }) => !t.type || t.type === 'flat end mill';
export type LibraryTool = {
  id: string;
  name: string;
  diameter: number;
  flutes: number;
  number: number;
  type?: string;
  bodyLength?: number | null;
  shoulderLength?: number | null;
  gaugeLength?: number | null;
  fluteLength?: number | null;
  overallLength?: number | null;
  shaftDiameter?: number | null;
  presets: LibraryPreset[];
};
export function readToolLibrary(bytes: Uint8Array): LibraryTool[] {
  let text: string;
  if (bytes[0] === 80 && bytes[1] === 75) {
    const entries = unzipSync(bytes, {
      filter: (f) => f.name === 'tools.json' && f.originalSize <= 5 * 1024 * 1024,
    });
    if (!entries['tools.json']) throw Error('Tool archive must contain tools.json under 5 MB');
    text = strFromU8(entries['tools.json']);
  } else {
    text = strFromU8(bytes);
  }
  const library = JSON.parse(text);
  if (!Array.isArray(library.data) || library.data.length > 1000)
    throw Error('Invalid Fusion tool library');
  return library.data.map((t: any, index: number) => {
    const scale = t.unit === 'inches' ? 25.4 : t.unit === 'millimeters' ? 1 : 0;
    if (!scale || !Number.isFinite(t.geometry?.DC) || t.geometry.DC <= 0)
      throw Error('Unsupported tool units or diameter');
    const presets = t['start-values']?.presets || [];
    if (!Array.isArray(presets) || presets.length > 100) throw Error('Invalid tool presets');
    const value = (n: unknown, s = 1) =>
      typeof n === 'number' && Number.isFinite(n) ? n * s : null;
    return {
      id: String(t.guid || index),
      name: String(t.description || 'Unnamed tool'),
      diameter: t.geometry.DC * scale,
      flutes: t.geometry.NOF || 0,
      number: t['post-process']?.number || 0,
      type: String(t.type || ''),
      bodyLength: value(t.geometry.LB, scale),
      shoulderLength: value(t.geometry['shoulder-length'], scale),
      gaugeLength: value(t.geometry.assemblyGaugeLength, scale),
      fluteLength: value(t.geometry.LCF, scale),
      overallLength: value(t.geometry.OAL, scale),
      shaftDiameter: value(t.geometry.SFDM, scale),
      presets: presets.map((p: any, i: number) => {
        const name = String(p.name || 'Unnamed preset');
        return {
          id: String(p.guid || i),
          name,
          material: /7075/i.test(name)
            ? '7075'
            : /6061/i.test(name)
              ? '6061'
              : /polycarbonate/i.test(name)
                ? 'polycarbonate'
                : 'unspecified',
          rpm: value(p.n),
          feed: value(p.v_f, scale),
          plunge: value(p.v_f_plunge, scale),
          ramp: value(p.v_f_ramp, scale),
          stepdown: p['use-stepdown'] ? value(p.stepdown, scale) : null,
          stepover: p['use-stepover'] ? value(p.stepover, scale) : null,
          coolant: String(p['tool-coolant'] || 'unspecified'),
        };
      }),
    };
  });
}
const parsed = new Map<string, LibraryTool[]>();
/** Uploaded tool libraries; stored assets never change, so each is parsed once per server process. */
export function readToolLibraries(d: DatabaseSync) {
  return (
    d.prepare("SELECT id,name,hash FROM assets WHERE kind='tools'").all() as {
      id: string;
      name: string;
      hash: string;
    }[]
  ).map((a) => {
    const key = a.id + ':' + a.hash;
    let tools = parsed.get(key);
    if (!tools) {
      tools = readToolLibrary(
        (d.prepare('SELECT bytes FROM assets WHERE id=?').get(a.id) as { bytes: Uint8Array }).bytes,
      );
      parsed.set(key, tools);
    }
    return { id: a.id, name: a.name, tools };
  });
}
