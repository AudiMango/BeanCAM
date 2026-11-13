import { readJobProgress, writeJobProgress } from '../../../lib/job-progress';
import { expireLeases, failAttempt } from '../../../lib/job-recovery';
import { validateArtifacts } from '../../../lib/job-artifacts';
import { db, partMeshes } from '../../../lib/store';
import { hostDenied } from '../../../lib/host-check';
import { limitedJson, MB } from '../../../lib/request-limit';
import { computeJobScrews, storeJobScrews } from '../../../lib/screw-workholding';
import { AccessError, runnerWorkspace } from '../../../lib/workspace';
import { createHash } from 'node:crypto';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Only a busy or locked database (SQLite result codes 5 and 6) is worth retrying; other database errors are server faults. */
const errorStatus = (e: { code?: string; errcode?: number }) =>
  e.code !== 'ERR_SQLITE_ERROR' ? 400 : [5, 6].includes((e.errcode || 0) & 255) ? 503 : 500;
const capabilities = [
  'cam-profiles-v1',
  'operation-tool-output-v1',
  'feature-fit-v1',
  'plate-recognition-v1',
  'same-tool-pauses-v1',
  '4mm-quarter-helix-v1',
  'cutter-sets-v1',
];
export async function POST(req: Request) {
  const denied = hostDenied(req);
  if (denied) return denied;
  let workspace: string;
  try {
    workspace = runnerWorkspace(req);
  } catch (e) {
    return Response.json(
      { error: (e as Error).message },
      { status: e instanceof AccessError ? e.status : 400 },
    );
  }
  const d = db(workspace);
  try {
    const b = await limitedJson(req, 1024 * MB);
    const now = Date.now();
    if (typeof b.runner !== 'string' || !b.runner.length || b.runner.length > 100)
      throw Error('Invalid runner');
    d.prepare('INSERT OR REPLACE INTO runners VALUES(?,?)').run(b.runner, now);
    if (b.connectionOnly !== undefined && typeof b.connectionOnly !== 'boolean')
      throw Error('Invalid connection mode');
    d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(
      'runner-mode:' + b.runner,
      JSON.stringify(b.connectionOnly === true),
    );
    if (b.action === 'claim' && b.connectionOnly === true) return Response.json({ job: null });
    if (b.action === 'heartbeat') {
      if (b.id) {
        const r = d
          .prepare(
            "UPDATE jobs SET lease=? WHERE id=? AND token=? AND status='running' AND lease>?",
          )
          .run(now + 60000, b.id, b.token, now);
        if (!r.changes) throw Error('Lease expired or job cancelled');
      }
      return Response.json({ ok: true });
    }
    if (b.action === 'claim') {
      d.exec('BEGIN IMMEDIATE');
      try {
        expireLeases(d, now);
        const has = capabilities.map((c) =>
          Array.isArray(b.capabilities) && b.capabilities.includes(c) ? 1 : 0,
        );
        const fits = d.prepare(
          "SELECT * FROM jobs WHERE rowid=? AND (?=1 OR json_extract(snapshot,'$.camProfile') IS NULL) AND (?=1 OR json_extract(snapshot,'$.camProfile.output.split') IS NULL) AND (?=1 OR json_extract(snapshot,'$.camProfile.featureFit') IS NULL) AND (?=1 OR json_extract(snapshot,'$.camProfile.geometrySelection') IS NULL) AND (?=1 OR json_extract(snapshot,'$.camProfile.output.combined') IS NULL) AND (?=1 OR json_extract(snapshot,'$.camProfile.entryFallback') IS NULL) AND (?=1 OR json_extract(snapshot,'$.camProfile.recipe.cutters') IS NULL)",
        );
        // A lost claim response: the same runner asks again before reporting anything for its job, so send that job again (new token) instead of spending an attempt.
        let job: any;
        for (const { r, id } of d
          .prepare(
            "SELECT rowid AS r,id FROM jobs WHERE rowid IN (SELECT rowid FROM jobs WHERE status='running')",
          )
          .all() as { r: number; id: string }[])
          if (readJobProgress(d, id)?.claimedBy === b.runner && (job = fits.get(r, ...has))) break;
        // Oldest queued job this runner can process (rowids come from the jobs_queue index).
        if (!job)
          for (const { r } of d
            .prepare("SELECT rowid AS r FROM jobs WHERE status='queued' ORDER BY created, rowid")
            .all() as { r: number }[])
            if ((job = fits.get(r, ...has))) break;
        if (!job) {
          // Jobs are waiting but this add-in lacks what they need: let the page say so.
          const waiting = d.prepare("SELECT 1 FROM jobs WHERE status='queued' LIMIT 1").get();
          if (waiting)
            d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(
              'runner-outdated:' + b.runner,
              String(now),
            );
          d.exec('COMMIT');
          return Response.json({ job: null });
        }
        const token = crypto.randomUUID();
        d.prepare(
          "UPDATE jobs SET status='running',token=?,lease=?,stage='Waiting for Fusion task handler' WHERE id=?",
        ).run(token, now + 60000, job.id);
        const snapshot = JSON.parse(job.snapshot);
        const files = snapshot.parts.map((p: any) => {
          const row: any = d.prepare('SELECT bytes FROM parts WHERE id=?').get(p.id);
          return { id: p.id, name: p.name, bytes: Buffer.from(row.bytes).toString('base64') };
        });
        const assets = ['post', 'template'].map((kind) => {
          const row: any = d
            .prepare('SELECT * FROM assets WHERE id=?')
            .get(snapshot.machining[kind]);
          return { kind, name: row.name, bytes: Buffer.from(row.bytes).toString('base64') };
        });
        writeJobProgress(d, job.id, { phase: 'preparing' }, now, b.runner);
        d.exec('COMMIT');
        return Response.json({ job: { id: job.id, token, snapshot, files, assets } });
      } catch (e) {
        d.exec('ROLLBACK');
        throw e;
      }
    }
    const job: any = d
      .prepare("SELECT * FROM jobs WHERE id=? AND token=? AND status='running' AND lease>?")
      .get(b.id, b.token, now);
    if (!job) throw Error('Lease expired or job cancelled');
    if (b.action === 'progress') {
      if (b.progress !== undefined) writeJobProgress(d, b.id, b.progress, now);
      d.prepare('UPDATE jobs SET lease=?,stage=COALESCE(?,stage) WHERE id=?').run(
        now + 60000,
        typeof b.stage === 'string' && b.stage ? b.stage.slice(0, 200) : null,
        b.id,
      );
    } else if (b.action === 'fail') {
      if (b.retryable !== undefined && typeof b.retryable !== 'boolean')
        throw Error('Invalid retry flag');
      d.exec('BEGIN IMMEDIATE');
      try {
        failAttempt(d, b.id, String(b.error), b.retryable === true, now);
        d.exec('COMMIT');
      } catch (e) {
        d.exec('ROLLBACK');
        throw e;
      }
    } else if (b.action === 'complete') {
      /* names, sizes and the manifest before the expensive toolpath check */ if (
        !Array.isArray(b.files) ||
        b.files.length > 10000
      )
        throw Error('Invalid artifacts');
      const files = b.files.map((f: any) => {
        if (
          typeof f?.name !== 'string' ||
          !/^sheet-\d+(?:-\d{2,4}-(?:bores|pocket-roughing|pocket-finishing|internal-contours|outside-contours)-t\d{1,3}\.nc|-one-path-t\d{1,3}\.nc|-run-order\.json|\.(?:f3d|nc))$/.test(
            f.name,
          ) ||
          typeof f.bytes !== 'string' ||
          f.bytes.length > 100 * 1024 * 1024
        )
          throw Error('Invalid artifact');
        const bytes = Buffer.from(f.bytes, 'base64');
        if (!bytes.length) throw Error('Empty artifact');
        return { ...f, bytes };
      });
      const snapshot = JSON.parse(job.snapshot);
      validateArtifacts(snapshot, b.files, () => partMeshes(d, snapshot));
      // Screw holes never fail a job; a part without a safe hole holds it for a decision.
      const screws = computeJobScrews(d, snapshot, files);
      d.exec('BEGIN IMMEDIATE');
      try {
        for (const f of files)
          d.prepare('INSERT INTO artifacts VALUES(?,?,?,?,?,?)').run(
            crypto.randomUUID(),
            job.id,
            f.name,
            f.name.endsWith('.nc') ? 'nc' : f.name.endsWith('.json') ? 'instructions' : 'f3d',
            f.bytes,
            createHash('sha256').update(f.bytes).digest('hex'),
          );
        if (
          !d
            .prepare(
              "UPDATE jobs SET status='complete',stage='Complete',token=NULL WHERE id=? AND token=? AND status='running'",
            )
            .run(job.id, b.token).changes
        )
          throw Error('Lease expired or job cancelled');
        d.prepare('DELETE FROM settings WHERE key=?').run('job-progress:' + job.id);
        d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run('job-checks:' + job.id, '[]');
        storeJobScrews(d, job.id, screws);
        d.exec('COMMIT');
      } catch (e) {
        d.exec('ROLLBACK');
        throw e;
      }
    } else throw Error('Unknown action');
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json(
      { error: (e as Error).message },
      { status: errorStatus(e as { code?: string; errcode?: number }) },
    );
  } finally {
    d.close();
  }
}
