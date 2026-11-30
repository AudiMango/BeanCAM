import { db, guard } from '../../../lib/store';
import { hostDenied } from '../../../lib/host-check';
import { requestWorkspace } from '../../../lib/workspace';
import { limitedText, MB } from '../../../lib/request-limit';
import { readProfiles, templateSources } from '../../../lib/profile-store';
import { validateProfiles } from '../../../lib/cam-profiles';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(req: Request) {
  const denied = hostDenied(req);
  if (denied) return denied;
  const d = db(requestWorkspace(req));
  try {
    return Response.json({ profiles: readProfiles(d), sources: templateSources(d) });
  } finally {
    d.close();
  }
}
export async function POST(req: Request) {
  const denied = hostDenied(req);
  if (denied) return denied;
  const d = db(requestWorkspace(req));
  let transaction = false;
  try {
    guard(req);
    const text = await limitedText(req, MB + 1024);
    if (text.length > MB) throw Error('Profiles exceed 1 MB');
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw Error('Invalid request.');
    }
    const next = validateProfiles(parsed, templateSources(d));
    d.exec('BEGIN IMMEDIATE');
    transaction = true;
    const current = readProfiles(d);
    if (next.revision !== current.revision) {
      d.exec('ROLLBACK');
      transaction = false;
      return Response.json(
        { error: 'Profiles were changed in another window. Reload saved profiles before saving.' },
        { status: 409 },
      );
    }
    next.revision++;
    d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(
      'cam-profiles',
      JSON.stringify(next),
    );
    d.exec('COMMIT');
    transaction = false;
    return Response.json({ profiles: next });
  } catch (e) {
    if (transaction) d.exec('ROLLBACK');
    return Response.json({ error: (e as Error).message }, { status: 400 });
  } finally {
    d.close();
  }
}
