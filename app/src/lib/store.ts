import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { LOCAL_WORKSPACE, workspaceFolder } from './workspace';
import { setupParts, type IncludedPart } from './setup-parts';
import { hostAllowed, requestHost, HOST_MESSAGE } from './host-check';
export function db(workspace = LOCAL_WORKSPACE) {
  const folder = workspaceFolder(workspace);
  mkdirSync(folder, { recursive: true });
  const d = new DatabaseSync(path.join(folder, 'beancam.sqlite'));
  d.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS parts(id TEXT PRIMARY KEY,name TEXT,bytes BLOB,mesh TEXT);
CREATE TABLE IF NOT EXISTS setups(id TEXT PRIMARY KEY,name TEXT,json TEXT,updated TEXT);
CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,name TEXT,kind TEXT,bytes BLOB,hash TEXT);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,name TEXT,snapshot TEXT,status TEXT,stage TEXT,token TEXT,lease INTEGER,created TEXT,error TEXT);
CREATE TABLE IF NOT EXISTS artifacts(id TEXT PRIMARY KEY,job TEXT,name TEXT,kind TEXT,bytes BLOB,hash TEXT);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);
CREATE TABLE IF NOT EXISTS runners(id TEXT PRIMARY KEY,seen INTEGER);
-- Queue columns are stored after the large snapshot: read them from this index instead.
CREATE INDEX IF NOT EXISTS jobs_queue ON jobs(created,status,stage,lease,error);`);
  return d;
}
export const setting = (d: DatabaseSync, key: string) =>
  (d.prepare('SELECT value FROM settings WHERE key=?').get(key) as { value: string } | undefined)
    ?.value;
export const putSetting = (d: DatabaseSync, key: string, value: string) => {
  d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(key, value);
};
export function parts(d: DatabaseSync) {
  return d
    .prepare('SELECT id,name,mesh FROM parts')
    .all()
    .map((p: any) => ({ id: p.id, name: p.name, meshes: JSON.parse(p.mesh) }));
}
/** Source meshes for a frozen job's parts (absent when a source was removed). */
export function partMeshes(d: DatabaseSync, snapshot: { parts?: { id: string }[] }) {
  const meshes: Record<string, any> = {};
  for (const p of snapshot.parts || []) {
    const row = d.prepare('SELECT mesh FROM parts WHERE id=?').get(p.id) as
      | { mesh: string }
      | undefined;
    if (row) meshes[p.id] = JSON.parse(row.mesh);
  }
  return meshes;
}
export function guard(req: Request) {
  if (!hostAllowed(req)) throw Error(HOST_MESSAGE);
  const o = req.headers.get('origin');
  if (!o) return;
  let host = '';
  try {
    host = new URL(o).host;
  } catch {
    /* "null" (opaque origins) or malformed */
  }
  if (host !== requestHost(req)) throw Error('Invalid request origin');
}
/** What the queue shows of a job; stored as `job-summary:<id>` because snapshots embed part geometry. */
export type JobSummary = { parts: IncludedPart[]; retryOf: string | null };
export function insertJob(
  d: DatabaseSync,
  id: string,
  name: string,
  snapshot: any,
  created: string,
) {
  d.prepare('INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?)').run(
    id,
    name,
    JSON.stringify(snapshot),
    'queued',
    'Waiting for Fusion',
    null,
    0,
    created,
    null,
  );
  d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(
    'job-summary:' + id,
    JSON.stringify({
      parts: setupParts({
        qty: snapshot.qty || {},
        parts: snapshot.parts,
        includedParts: snapshot.includedParts,
      }),
      retryOf: snapshot.retryOf || null,
    }),
  );
}
/** Queue rows, newest first, without reading snapshots; jobs from before summaries get one, once
 * (fullkey paths reuse SQLite's parse of the snapshot instead of re-parsing each part). */
export function jobList(d: DatabaseSync) {
  const summary = d.prepare('SELECT value FROM settings WHERE key=?'),
    filled: [string, string][] = [];
  const legacy = d.prepare(
    `SELECT json_extract(snapshot,'$.qty') AS qty,json_extract(snapshot,'$.retryOf') AS retryOf,${['parts', 'includedParts'].map((k) => `(SELECT json_group_array(json_object('id',json_extract(snapshot,fullkey||'.id'),'name',json_extract(snapshot,fullkey||'.name'))) FROM json_each(snapshot,'$.${k}')) AS ${k}`).join(',')} FROM jobs WHERE id=?`,
  );
  const jobs = (
    d
      .prepare(
        'SELECT id,name,status,stage,created,error,lease FROM jobs ORDER BY created DESC, rowid DESC',
      )
      .all() as {
      id: string;
      name: string;
      status: string;
      stage: string;
      created: string;
      error: string | null;
      lease: number;
    }[]
  ).map((job) => {
    let value = (summary.get('job-summary:' + job.id) as { value: string } | undefined)?.value;
    if (value === undefined) {
      const s = legacy.get(job.id) as {
        qty: string | null;
        retryOf: string | null;
        parts: string;
        includedParts: string;
      };
      value = JSON.stringify({
        parts: setupParts({
          qty: JSON.parse(s.qty || '{}'),
          parts: JSON.parse(s.parts),
          includedParts: JSON.parse(s.includedParts),
        }),
        retryOf: s.retryOf || null,
      });
      filled.push(['job-summary:' + job.id, value]);
    }
    return { ...job, ...(JSON.parse(value) as JobSummary) };
  });
  if (filled.length) {
    d.exec('BEGIN IMMEDIATE');
    try {
      const put = d.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)');
      for (const [key, value] of filled) put.run(key, value);
      d.exec('COMMIT');
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
  }
  return jobs;
}
