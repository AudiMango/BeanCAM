import { setupParts } from '../../../lib/setup-parts';
import { db, guard } from '../../../lib/store';
import { hostDenied } from '../../../lib/host-check';
import { requestWorkspace } from '../../../lib/workspace';
import {
  limitedForm,
  limitedJson,
  STEP_FILE_LIMIT,
  STEP_REQUEST_LIMIT,
} from '../../../lib/request-limit';
import { validSetup } from '../../../lib/domain';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// At most two STEP files are parsed at a time, however many uploads arrive together.
// Readers are reused: starting one costs ~0.4 s, and while one shuts down (~1.6 s) a new
// one runs about 5× slower. A reader is discarded after any failure, after 20 files and
// after 10 s idle, so a bad file never affects the next one and memory is returned.
type Reader = { worker: Worker; uses: number; timer?: ReturnType<typeof setTimeout> };
const idle: Reader[] = [],
  waiting: (() => void)[] = [];
let parsing = 0;
function newReader(): Reader {
  const r: Reader = {
    worker: new Worker(path.join(process.cwd(), 'scripts/cad-worker.cjs')),
    uses: 0,
  };
  r.worker.once('exit', () => {
    const i = idle.indexOf(r);
    if (i >= 0) {
      idle.splice(i, 1);
      clearTimeout(r.timer);
    }
  });
  return r;
}
async function parse(name: string, bytes: Buffer) {
  if (parsing < 2) parsing++;
  else await new Promise<void>((go) => waiting.push(go));
  let r: Reader | undefined,
    reuse = false,
    t: ReturnType<typeof setTimeout> | undefined;
  try {
    r = idle.pop() || newReader();
    clearTimeout(r.timer);
    r.worker.ref();
    const { worker } = r;
    r.uses++;
    return await new Promise<any>((resolve, reject) => {
      const stop = () => {
        worker.off('message', message);
        worker.off('error', failed);
        worker.off('exit', failed);
      };
      const message = (m: { meshes?: unknown; error?: string }) => {
        stop();
        if (m.error) reject(Error(`${name} ${m.error}`));
        else {
          reuse = true;
          resolve(m.meshes);
        }
      };
      const failed = () => {
        stop();
        reject(Error(`${name} could not be read. Export a solid STEP model and try again.`));
      };
      t = setTimeout(() => {
        stop();
        reject(Error(`${name} took too long to read. Export a simpler STEP model and try again.`));
      }, 30000);
      worker.on('message', message);
      worker.on('error', failed);
      worker.on('exit', failed);
      worker.postMessage(bytes);
    });
  } finally {
    clearTimeout(t);
    if (r && reuse && r.uses < 20) {
      const reader = r;
      reader.worker.unref();
      reader.timer = setTimeout(() => {
        const i = idle.indexOf(reader);
        if (i >= 0) idle.splice(i, 1);
        reader.worker.terminate().catch(() => {});
      }, 10000);
      reader.timer.unref();
      idle.push(reader);
    } else r?.worker.terminate().catch(() => {});
    const next = waiting.shift();
    if (next) next();
    else parsing--;
  }
}
async function prepared(name: string, bytes: Buffer) {
  if (!bytes.toString('utf8', 0, 100).trimStart().startsWith('ISO-10303-21;'))
    throw Error(`${name} is not a STEP file.`);
  const meshes = await parse(name, bytes);
  return { id: crypto.randomUUID(), name, bytes, mesh: JSON.stringify(meshes) };
}
const stored = (d: DatabaseSync, name: string, bytes: Buffer) =>
  !!d.prepare('SELECT id FROM parts WHERE name=? AND bytes=?').get(name, bytes);
/** Identical uploads may be parsed at the same time: check again inside the write transaction. */
function insertAll(
  d: DatabaseSync,
  files: Awaited<ReturnType<typeof prepared>>[],
  skipped: string[],
) {
  const added: string[] = [];
  d.exec('BEGIN IMMEDIATE');
  try {
    for (const f of files) {
      if (stored(d, f.name, f.bytes)) {
        skipped.push(f.name);
        continue;
      }
      d.prepare('INSERT INTO parts VALUES(?,?,?,?)').run(f.id, f.name, f.bytes, f.mesh);
      added.push(f.name);
    }
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
  return added;
}
export async function GET(req: Request) {
  const denied = hostDenied(req);
  if (denied) return denied;
  const d = db(requestWorkspace(req));
  try {
    return Response.json({
      parts: d
        .prepare('SELECT id,name,mesh FROM parts')
        .all()
        .map((p: any) => ({ ...p, meshes: JSON.parse(p.mesh), mesh: undefined })),
      setups: d
        .prepare('SELECT * FROM setups ORDER BY updated DESC')
        .all()
        .map((row: any) => ({
          ...row,
          parts: setupParts(
            JSON.parse(row.json),
            d.prepare('SELECT id,name FROM parts').all() as { id: string; name: string }[],
          ),
        })),
    });
  } finally {
    d.close();
  }
}
/** STEP uploads: each file is added, skipped (same name and bytes already stored) or failed with a reason naming it. */
export async function POST(req: Request) {
  const denied = hostDenied(req);
  if (denied) return denied;
  const d = db(requestWorkspace(req));
  try {
    guard(req);
    if (req.headers.get('content-type')?.includes('multipart/form-data')) {
      const form = await limitedForm(
        req,
        STEP_REQUEST_LIMIT,
        'Upload fewer files at once (100 MB per upload).',
      );
      const files = form.getAll('files');
      if (!files.length || files.length > 30 || files.some((f) => !(f instanceof File)))
        throw Error('Choose 1 to 30 STEP files.');
      const ready: Awaited<ReturnType<typeof prepared>>[] = [],
        skipped: string[] = [],
        failed: { name: string; error: string }[] = [];
      for (const f of files as File[]) {
        try {
          if (!/\.(step|stp)$/i.test(f.name))
            throw Error(`${f.name || 'This file'} is not a STEP file.`);
          if (f.size > STEP_FILE_LIMIT) throw Error(`${f.name} is over 20 MB.`);
          const bytes = Buffer.from(await f.arrayBuffer());
          if (
            stored(d, f.name, bytes) ||
            ready.some((r) => r.name === f.name && r.bytes.equals(bytes))
          ) {
            skipped.push(f.name);
            continue;
          }
          ready.push(await prepared(f.name, bytes));
        } catch (e) {
          failed.push({ name: f.name, error: (e as Error).message });
        }
      }
      const added = insertAll(d, ready, skipped);
      return Response.json({ ok: true, added, skipped, failed });
    } else {
      const b = await limitedJson(req);
      if (b.action === 'save') {
        validSetup(b.setup);
        if (!Object.values(b.setup.qty).some((n) => Number(n) > 0))
          throw Error('Select at least one part to save.');
        if (typeof b.name !== 'string' || !b.name.trim()) throw Error('Enter a setup name.');
        const existing = new Set(
          d
            .prepare('SELECT id FROM parts')
            .all()
            .map((p) => p.id),
        );
        if (
          Object.entries(b.setup.qty).some(([id, n]) => Number(n) > 0 && !existing.has(id)) ||
          b.setup.placed.some((p: { part: string }) => !existing.has(p.part))
        )
          throw Error('A source part is missing. Reload the parts library.');
        d.prepare('INSERT INTO setups VALUES(?,?,?,?)').run(
          crypto.randomUUID(),
          b.name.slice(0, 100),
          JSON.stringify({
            ...b.setup,
            includedParts: setupParts(
              { qty: b.setup.qty },
              d.prepare('SELECT id,name FROM parts').all() as { id: string; name: string }[],
            ),
          }),
          new Date().toISOString(),
        );
      } else throw Error('Unknown action');
    }
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : 'Request failed' },
      { status: 400 },
    );
  } finally {
    d.close();
  }
}
