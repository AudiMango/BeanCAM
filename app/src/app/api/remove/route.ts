import { timingSafeEqual } from 'node:crypto';
import { db, guard } from '../../../lib/store';
import { hostDenied } from '../../../lib/host-check';
import { requestWorkspace } from '../../../lib/workspace';
import { limitedJson } from '../../../lib/request-limit';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(req: Request) {
  const denied = hostDenied(req);
  if (denied) return denied;
  const d = db(requestWorkspace(req));
  let transaction = false;
  try {
    guard(req);
    const b = await limitedJson(req, 64 * 1024);
    if (b.confirmed !== true)
      return Response.json(
        { error: 'Check the confirmation box before removing.' },
        { status: 400 },
      );
    if (process.env.BEANCAM_LOCAL_DELETE !== 'true') {
      const expected = process.env.BEANCAM_ADMIN_KEY,
        supplied = req.headers.get('x-beancam-admin-key') || '';
      if (!expected)
        return Response.json(
          { error: 'Admin deletion is not configured on this server.' },
          { status: 403 },
        );
      const a = Buffer.from(expected),
        s = Buffer.from(supplied);
      if (a.length !== s.length || !timingSafeEqual(a, s))
        return Response.json(
          { error: 'An admin key is required to remove stored files.' },
          { status: 403 },
        );
    }
    if (typeof b.id !== 'string' || !['job', 'setup', 'part'].includes(b.kind))
      return Response.json({ error: 'Invalid removal request.' }, { status: 400 });
    d.exec('BEGIN IMMEDIATE');
    transaction = true;
    const table = b.kind === 'job' ? 'jobs' : b.kind === 'setup' ? 'setups' : 'parts';
    const row = d
      .prepare(`SELECT ${b.kind === 'job' ? 'id,status' : 'id'} FROM ${table} WHERE id=?`)
      .get(b.id);
    if (!row) return Response.json({ error: 'This item was already removed.' }, { status: 404 });
    if (b.kind === 'job') {
      if (['queued', 'running'].includes(String(row.status)))
        return Response.json({ error: 'Cancel the job before removing it.' }, { status: 409 });
      d.prepare('DELETE FROM artifacts WHERE job=?').run(b.id);
      d.prepare('DELETE FROM settings WHERE key IN (?,?,?,?,?)').run(
        ...['progress', 'attempts', 'summary', 'checks', 'screws'].map((k) => `job-${k}:${b.id}`),
      );
    }
    if (b.kind === 'part') {
      const uses = (value: unknown) => {
        const s = JSON.parse(String(value));
        return (
          Number(s.qty?.[b.id] || 0) > 0 ||
          (s.placed || []).some((p: { part: string }) => p.part === b.id)
        );
      };
      if (
        d
          .prepare('SELECT json FROM setups')
          .all()
          .some((s) => uses(s.json))
      )
        return Response.json(
          { error: 'Remove saved setups using this STEP file first.' },
          { status: 409 },
        );
      if (
        d
          .prepare(
            "SELECT snapshot FROM jobs WHERE rowid IN (SELECT rowid FROM jobs WHERE status IN ('queued','running'))",
          )
          .all()
          .some((j) => uses(j.snapshot))
      )
        return Response.json(
          { error: 'Cancel active jobs using this STEP file first.' },
          { status: 409 },
        );
    }
    d.prepare(`DELETE FROM ${table} WHERE id=?`).run(b.id);
    d.exec('COMMIT');
    transaction = false;
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : 'Removal failed.' },
      { status: 400 },
    );
  } finally {
    if (transaction) d.exec('ROLLBACK');
    d.close();
  }
}
