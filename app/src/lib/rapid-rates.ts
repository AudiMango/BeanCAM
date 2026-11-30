import type { DatabaseSync } from 'node:sqlite';
import { defaultRapidRates, type RapidRates } from './nc-toolpath';
/** Machine rapid limits used only for toolpath-viewer time estimates (mm/min). */
export function readRapidRates(d: DatabaseSync): RapidRates {
  const row = d.prepare("SELECT value FROM settings WHERE key='rapid-rates'").get() as
    | { value: string }
    | undefined;
  return row ? JSON.parse(row.value) : { ...defaultRapidRates };
}
export function writeRapidRates(d: DatabaseSync, input: unknown) {
  const r = input as RapidRates;
  if (
    !r ||
    ![r.xy, r.z].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 60 && n <= 100000)
  )
    throw Error('Enter valid rapid speeds for X/Y and Z.');
  d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(
    'rapid-rates',
    JSON.stringify({ xy: r.xy, z: r.z }),
  );
}
