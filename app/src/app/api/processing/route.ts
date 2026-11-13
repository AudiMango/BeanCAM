import { readJobProgress } from '../../../lib/job-progress';
import { expireLeases, readAttempts, retryJob, MAX_ATTEMPTS } from '../../../lib/job-recovery';
import { readProfiles, templateSources, templateOperations } from '../../../lib/profile-store';
import { resolveProfile, profileClearance } from '../../../lib/cam-profiles';
import { isFlatEndMill, readToolLibrary, readToolLibraries } from '../../../lib/tool-library';
import { readRapidRates, writeRapidRates } from '../../../lib/rapid-rates';
import { db, parts, guard, insertJob, jobList, setting } from '../../../lib/store';
import {
  approveScrews,
  cancelScrews,
  jobScrewsHeld,
  readScrewSettings,
  screwSummary,
  writeScrewSettings,
} from '../../../lib/screw-workholding';
import { ensureDefaultRecipe } from '../../../lib/default-recipe';
import { outputDownloadName } from '../../../lib/output-names';
import { DEFAULT_CUTTER_STRATEGY } from '../../../lib/model';
import { hostDenied } from '../../../lib/host-check';
import { requestWorkspace } from '../../../lib/workspace';
import { jobChecks } from '../../../lib/job-artifacts';
import { limitedForm, limitedJson, MB } from '../../../lib/request-limit';
import { problems, geometry, validSetup } from '../../../lib/domain';
import { createHash } from 'node:crypto';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const digest = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const assetMissing = (d: ReturnType<typeof db>, m: any, kind: 'post' | 'template') =>
  typeof m[kind] !== 'string' ||
  !d.prepare('SELECT id FROM assets WHERE id=? AND kind=?').get(m[kind], kind);
const selectAsset = {
  template: 'Select a Fusion CAM template in Machine settings.',
  post: 'Select a router post processor in Machine settings.',
};
/** Changes whenever anything sent with ?config=1 changes (assets never change once stored). */
const configRevision = (d: ReturnType<typeof db>) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        d.prepare('SELECT id,hash FROM assets ORDER BY id').all(),
        d
          .prepare(
            "SELECT key,value FROM settings WHERE key IN ('cam-profiles','tool-number-overrides','machine','rapid-rates','default-post','screw-workholding') ORDER BY key",
          )
          .all(),
      ]),
    )
    .digest('hex')
    .slice(0, 16);
const flagged = 'This output failed the safety check. Do not run it.';
/** Programs made straight from a Fusion template cannot be safety-checked (unknown cutter
 * shapes), so they are refused unless the server owner opts in. */
const uncheckedAllowed = () => process.env.BEANCAM_ALLOW_UNCHECKED === 'true';
const needsRecipe =
  'Choose an operation template in Settings. Programs made without one cannot be safety-checked.';
const held = 'Review this job’s screws and workholding risks, then approve or cancel it.';
const inTransaction = <T>(d: ReturnType<typeof db>, work: () => T) => {
  d.exec('BEGIN IMMEDIATE');
  try {
    const value = work();
    d.exec('COMMIT');
    return value;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
};
/** Light 5 s poll: queue, outputs and a configRevision; machine/CAM configuration only with ?config=1. */
export async function GET(req: Request) {
  const denied = hostDenied(req);
  if (denied) return denied;
  const d = db(requestWorkspace(req));
  try {
    d.exec('BEGIN IMMEDIATE');
    try {
      expireLeases(d);
      d.exec('COMMIT');
    } catch (e) {
      d.exec('ROLLBACK');
      throw e;
    }
    const u = new URL(req.url),
      id = u.searchParams.get('download'),
      part = u.searchParams.get('part');
    if (id || part) {
      try {
        guard(req);
      } catch (e) {
        return Response.json({ error: (e as Error).message }, { status: 400 });
      }
      const a: any = id
        ? d.prepare('SELECT * FROM artifacts WHERE id=?').get(id)
        : d.prepare('SELECT * FROM parts WHERE id=?').get(part);
      if (
        !a ||
        (id &&
          (
            d.prepare('SELECT status FROM jobs WHERE id=?').get(a.job) as
              | { status: string }
              | undefined
          )?.status !== 'complete')
      )
        return Response.json({ error: 'File not found' }, { status: 404 });
      // Flagged NC is never offered as a download; the toolpath viewer reads it inline (view=1) to show the problem.
      const view = !!id && a.kind === 'nc' && u.searchParams.get('view') === '1';
      if (id && a.kind === 'nc' && !view && jobChecks(d, a.job).length)
        return Response.json({ error: flagged }, { status: 409 });
      if (id && a.kind === 'nc' && !view && jobScrewsHeld(d, a.job))
        return Response.json({ error: held }, { status: 409 });
      // Outputs download under the job's name; stored names keep the form the checks parse.
      const owner = id
        ? (d.prepare('SELECT name,snapshot FROM jobs WHERE id=?').get(a.job) as {
            name: string;
            snapshot: string;
          })
        : null;
      const file = (
        owner && !view ? outputDownloadName(a.name, owner.name, JSON.parse(owner.snapshot)) : a.name
      ).replace(/[^a-zA-Z0-9_.-]/g, '_');
      return new Response(a.bytes, {
        headers: view
          ? {
              'Content-Type': 'text/plain; charset=utf-8',
              'Content-Disposition': `inline; filename="${file}"`,
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store',
            }
          : {
              'Content-Type': 'application/octet-stream',
              'Content-Disposition': `attachment; filename="${file}"`,
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': 'no-store',
            },
      });
    }
    const checked = (job: string) => setting(d, 'job-checks:' + job),
      jobs = jobList(d),
      complete = new Set(jobs.filter((j) => j.status === 'complete').map((j) => j.id));
    // Jobs completed before checks were stored: check the oldest one per poll.
    const unchecked = jobs.filter((j) => complete.has(j.id) && checked(j.id) === undefined).at(-1);
    if (unchecked) jobChecks(d, unchecked.id);
    const config =
      u.searchParams.get('config') === '1'
        ? {
            rapidRates: readRapidRates(d),
            defaultPost: setting(d, 'default-post') || '',
            profiles: readProfiles(d),
            templateSources: templateSources(d),
            machine: JSON.parse(setting(d, 'machine') || 'null'),
            toolNumberOverrides: JSON.parse(setting(d, 'tool-number-overrides') || '{}'),
            toolLibraries: readToolLibraries(d),
            screwWorkholding: readScrewSettings(d),
          }
        : {};
    const active = d.prepare('SELECT id FROM runners WHERE seen>?').all(Date.now() - 30000) as {
      id: string;
    }[];
    return Response.json({
      ...config,
      configRevision: configRevision(d),
      serverTime: Date.now(),
      removalAllowed: process.env.BEANCAM_LOCAL_DELETE === 'true',
      jobs: jobs.map(({ lease, ...job }) => {
        const progress = readJobProgress(d, job.id);
        if (progress) delete progress.claimedBy;
        const checks = complete.has(job.id) ? checked(job.id) : undefined;
        return {
          ...job,
          progress,
          heartbeatAt: job.status === 'running' && lease > 0 ? lease - 60000 : null,
          attempts: readAttempts(d, job.id),
          maxAttempts: MAX_ATTEMPTS,
          ...(complete.has(job.id)
            ? {
                checked: checks !== undefined,
                checks: checks === undefined ? [] : JSON.parse(checks),
                screws: screwSummary(d, job.id),
              }
            : {}),
        };
      }),
      assets: d.prepare('SELECT id,name,kind FROM assets').all(),
      artifacts: (
        d.prepare('SELECT id,job,name,kind FROM artifacts').all() as { job: string }[]
      ).filter((a) => complete.has(a.job)),
      connectionOnly:
        !!active.length && active.every((r) => setting(d, 'runner-mode:' + r.id) === 'true'),
      online: !!active.length,
      // A connected add-in too old for the waiting jobs (see the runner claim).
      runnerOutdated: active.some(
        (r) => Number(setting(d, 'runner-outdated:' + r.id) || 0) > Date.now() - 30000,
      ),
    });
  } finally {
    d.close();
  }
}
export async function POST(req: Request) {
  const denied = hostDenied(req);
  if (denied) return denied;
  const d = db(requestWorkspace(req));
  try {
    guard(req);
    if (req.headers.get('content-type')?.includes('multipart/form-data')) {
      const f = await limitedForm(req, 6 * MB, 'Configuration file exceeds 5 MB'),
        file = f.get('file'),
        kind = f.get('kind');
      if (!(file instanceof File) || !['template', 'post', 'tools'].includes(String(kind)))
        throw Error('Choose a CAM template or post');
      if (file.size > 5 * 1024 * 1024) throw Error('Configuration file exceeds 5 MB');
      if (
        (kind === 'post' && !file.name.endsWith('.cps')) ||
        (kind === 'template' && !file.name.endsWith('.f3dhsm-template'))
      )
        throw Error('Wrong file type');
      if (kind === 'tools' && !/\.(tools|json)$/i.test(file.name))
        throw Error('Choose a Fusion .tools or .json library');
      const b = Buffer.from(await file.arrayBuffer());
      if (kind === 'tools') readToolLibrary(b);
      if (kind === 'template' && !templateOperations(b.toString('utf8')).length)
        throw Error('This is not a Fusion CAM template.');
      if (kind === 'post' && !/function\s+onOpen\s*\(/.test(b.toString('utf8')))
        throw Error('This is not a Fusion post processor.');
      const asset = { id: crypto.randomUUID(), kind: String(kind), name: file.name };
      d.prepare('INSERT INTO assets VALUES(?,?,?,?,?)').run(
        asset.id,
        asset.name,
        asset.kind,
        b,
        digest(b),
      );
      return Response.json({ ok: true, asset });
    }
    const b = await limitedJson(req);
    if (b.action === 'rapid-rates') {
      writeRapidRates(d, b.rapid);
      return Response.json({ ok: true });
    }
    if (b.action === 'screw-workholding') {
      writeScrewSettings(d, b.screws);
      return Response.json({ ok: true });
    }
    if (b.action === 'approve-screws' || b.action === 'cancel-screws') {
      if (typeof b.id !== 'string') throw Error('Choose a job');
      inTransaction(d, () =>
        b.action === 'approve-screws'
          ? approveScrews(d, b.id, b.acknowledged === true)
          : cancelScrews(d, b.id),
      );
      return Response.json({ ok: true });
    }
    if (b.action === 'tool-numbers') {
      const asset: any = d
        .prepare("SELECT bytes FROM assets WHERE id=? AND kind='tools'")
        .get(b.library);
      if (!asset) throw Error('Tool library not found');
      const tools = readToolLibrary(asset.bytes).filter(isFlatEndMill);
      const numbers = b.numbers;
      if (!numbers || typeof numbers !== 'object') throw Error('Enter tool numbers');
      const values = tools.map((t) => numbers[t.id]);
      if (
        values.some((n) => !Number.isInteger(n) || n < 1 || n > 999) ||
        new Set(values).size !== values.length
      )
        throw Error('Use unique whole tool numbers from 1 to 999');
      const row: any = d
        .prepare("SELECT value FROM settings WHERE key='tool-number-overrides'")
        .get();
      const all = row ? JSON.parse(row.value) : {};
      all[b.library] = Object.fromEntries(tools.map((t) => [t.id, numbers[t.id]]));
      d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(
        'tool-number-overrides',
        JSON.stringify(all),
      );
      return Response.json({ ok: true });
    }
    if (b.action === 'settings') {
      validSetup({ qty: {}, placed: [], stock: b.stock });
      const m = b.machining;
      if (!m || m.origin !== 'lower-left-top') throw Error('Unsupported origin');
      for (const kind of ['post', 'template'] as const)
        if (assetMissing(d, m, kind)) throw Error(selectAsset[kind]);
      if (b.stock.operations?.some((o: any) => o.external && o.diameter <= 0))
        throw Error('Enter an outside cutter diameter');
      const recipe = inTransaction(d, () => {
        d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(
          'machine',
          JSON.stringify({
            machining: m,
            clearance: {
              gap: b.stock.gap,
              margin: b.stock.margin,
              minimumWeb: b.stock.minimumWeb || 0,
              cutterStrategy: b.stock.cutterStrategy || DEFAULT_CUTTER_STRATEGY,
              rotations: b.stock.rotations || [0, 90, 180, 270],
              operations: b.stock.operations || [],
            },
          }),
        );
        // A first template gets the plate recipe, so cutting values come from the profiles.
        return ensureDefaultRecipe(d);
      });
      // Tell the person when cutting values still have no recipe to go through.
      const selected = JSON.parse(setting(d, 'machine')!).machining.profile;
      return Response.json({ ok: true, recipe, needsRecipe: !selected && !uncheckedAllowed() });
    }
    if (b.action === 'generate') {
      validSetup(b.setup);
      const m = b.setup.machining;
      if (!m || m.origin !== 'lower-left-top')
        throw Error('Choose the supported lower-left stock-top origin');
      for (const kind of ['template', 'post'] as const)
        if (assetMissing(d, m, kind)) throw Error(selectAsset[kind]);
      if (m.workholding !== undefined && !['screws', 'none'].includes(m.workholding))
        throw Error('Choose how parts are held');
      if (m.onePathManufacturing && !m.profile)
        throw Error('Select a mapped plate recipe for one path manufacturing');
      const profile = m.profile
        ? resolveProfile(
            readProfiles(d),
            m.profile,
            b.setup.stock.material,
            templateSources(d),
            b.setup.stock.cutterStrategy,
            m.onePathManufacturing === true,
            m.workholding === 'none' ? 'none' : 'screws',
          )
        : null;
      if (!profile && !uncheckedAllowed()) throw Error(needsRecipe);
      if (profile && profile.base !== m.template)
        throw Error('Operation profile does not match selected base template');
      if (profile)
        b.setup.stock = profileClearance(b.setup.stock, readProfiles(d), m.profile, profile);
      const library = parts(d),
        geo = Object.fromEntries(
          library
            .filter(
              (p) => b.setup.qty[p.id] > 0 || b.setup.placed.some((q: any) => q.part === p.id),
            )
            .map((p) => [p.id, geometry(p)]),
        );
      const errors = problems(b.setup, library, geo);
      if (errors.length) throw Error(errors.join(' '));
      const id = crypto.randomUUID();
      const snapshot = {
        ...b.setup,
        camProfile: profile,
        schema: 1,
        parts: library
          .filter((p) => b.setup.qty[p.id] > 0)
          .map((p) => ({ id: p.id, name: p.name, geometry: geo[p.id] })),
      };
      insertJob(
        d,
        id,
        String(b.name || 'Plate setup').slice(0, 100),
        snapshot,
        new Date().toISOString(),
      );
      return Response.json({ id });
    }
    if (b.action === 'retry') {
      if (typeof b.id !== 'string') throw Error('Choose a job to retry');
      const old = d
        .prepare("SELECT json_extract(snapshot,'$.camProfile') AS profile FROM jobs WHERE id=?")
        .get(b.id) as { profile: string | null } | undefined;
      if (old && old.profile === null && !uncheckedAllowed()) throw Error(needsRecipe);
      d.exec('BEGIN IMMEDIATE');
      try {
        const id = retryJob(d, b.id);
        d.exec('COMMIT');
        return Response.json({ id });
      } catch (e) {
        d.exec('ROLLBACK');
        throw e;
      }
    }
    if (b.action === 'cancel') {
      const result = d
        .prepare(
          "UPDATE jobs SET status='cancelled',stage='Cancelled',token=NULL WHERE id=? AND status IN ('queued','running')",
        )
        .run(b.id);
      if (!result.changes) throw Error('Job cannot be cancelled');
      d.prepare('DELETE FROM settings WHERE key=?').run('job-progress:' + b.id);
      return Response.json({ ok: true });
    }
    throw Error('Unknown action');
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  } finally {
    d.close();
  }
}
