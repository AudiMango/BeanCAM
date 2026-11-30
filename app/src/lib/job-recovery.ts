import type { DatabaseSync } from 'node:sqlite';
import { insertJob } from './store';

/** Crash recovery and automatic retry. A job restarts from the beginning on a
 * new attempt (Fusion outputs publish atomically, so nothing partial survives).
 * Only runner disconnects and failures the runner marks as temporary are
 * retried automatically; geometry/validation failures would fail again. */
export const MAX_ATTEMPTS = 3;
export type Attempt = {
  at: string;
  reason: 'runner-disconnected' | 'temporary-failure' | 'failed';
  error: string;
};

export function readAttempts(d: DatabaseSync, id: string): Attempt[] {
  const row = d.prepare('SELECT value FROM settings WHERE key=?').get('job-attempts:' + id) as
    | { value: string }
    | undefined;
  return row ? JSON.parse(row.value) : [];
}

function record(d: DatabaseSync, id: string, attempt: Attempt) {
  const attempts = [...readAttempts(d, id), { ...attempt, error: attempt.error.slice(0, 500) }];
  d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(
    'job-attempts:' + id,
    JSON.stringify(attempts),
  );
  return attempts.length;
}

/** Requeue (or finally fail) a running job whose attempt ended. Caller holds the transaction. */
function endAttempt(d: DatabaseSync, id: string, attempt: Attempt, retry: boolean) {
  const done = record(d, id, attempt);
  d.prepare('DELETE FROM settings WHERE key=?').run('job-progress:' + id);
  if (retry && done < MAX_ATTEMPTS) {
    const label =
      attempt.reason === 'runner-disconnected' ? 'runner stopped responding' : 'temporary failure';
    d.prepare(
      "UPDATE jobs SET status='queued',stage=?,error=NULL,token=NULL,lease=0 WHERE id=?",
    ).run(`Requeued after ${label} (attempt ${done + 1} of ${MAX_ATTEMPTS})`, id);
    return 'queued' as const;
  }
  const error = retry ? `Stopped after ${done} attempts. Last: ${attempt.error}` : attempt.error;
  d.prepare("UPDATE jobs SET status='failed',stage=?,error=?,token=NULL WHERE id=?").run(
    attempt.reason === 'runner-disconnected' ? 'Runner disconnected' : 'Failed',
    error.slice(0, 4000),
    id,
  );
  return 'failed' as const;
}

/** Runner leases expire when Fusion or its computer stops responding. */
export function expireLeases(d: DatabaseSync, now = Date.now()) {
  // The inner query reads only the jobs_queue index (status/lease are stored after the snapshot).
  const stale = d
    .prepare(
      "SELECT id FROM jobs WHERE rowid IN (SELECT rowid FROM jobs WHERE status='running' AND lease<?)",
    )
    .all(now) as { id: string }[];
  for (const { id } of stale)
    endAttempt(
      d,
      id,
      {
        at: new Date(now).toISOString(),
        reason: 'runner-disconnected',
        error: 'The Fusion runner stopped responding.',
      },
      true,
    );
  return stale.length;
}

/** Python tracebacks name the runner computer's paths and user: keep the final exception line. */
export function conciseError(error: string) {
  if (!error.includes('Traceback (most recent call last):')) return error;
  return (
    error
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .at(-1) || 'Fusion could not finish the job.'
  );
}

/** Runner-reported failure: requeue only when the runner marks it temporary. */
export function failAttempt(
  d: DatabaseSync,
  id: string,
  error: string,
  retryable: boolean,
  now = Date.now(),
) {
  return endAttempt(
    d,
    id,
    {
      at: new Date(now).toISOString(),
      reason: retryable ? 'temporary-failure' : 'failed',
      error: conciseError(error),
    },
    retryable,
  );
}

/** Manual retry: a new job with the same frozen snapshot; the failed one stays in history. */
export function retryJob(d: DatabaseSync, id: string, now = Date.now()) {
  const job = d.prepare('SELECT name,snapshot,status FROM jobs WHERE id=?').get(id) as
    | { name: string; snapshot: string; status: string }
    | undefined;
  if (!job) throw Error('Job not found');
  if (!['failed', 'cancelled'].includes(job.status))
    throw Error('Only failed or cancelled jobs can be retried');
  if (
    d
      .prepare(
        "SELECT id FROM jobs WHERE rowid IN (SELECT rowid FROM jobs WHERE status IN ('queued','running')) AND json_extract(snapshot,'$.retryOf')=?",
      )
      .get(id)
  )
    throw Error('A retry of this job is already queued');
  const snapshot = JSON.parse(job.snapshot);
  for (const part of snapshot.parts || [])
    if (!d.prepare('SELECT id FROM parts WHERE id=?').get(part.id))
      throw Error(`Source STEP ${part.name} was removed; create a new setup instead`);
  for (const kind of ['template', 'post'])
    if (
      snapshot.machining?.[kind] &&
      !d.prepare('SELECT id FROM assets WHERE id=?').get(snapshot.machining[kind])
    )
      throw Error(
        `The ${kind === 'post' ? 'post processor' : 'CAM template'} used by this job is missing`,
      );
  const next = crypto.randomUUID();
  insertJob(d, next, job.name, { ...snapshot, retryOf: id }, new Date(now).toISOString());
  return next;
}
