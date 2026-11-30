import type { DatabaseSync } from 'node:sqlite';

/** claimedBy: the runner a claim was sent to, until that runner reports progress (see the runner claim). */
export type JobProgress = {
  startedAt: number;
  updatedAt: number;
  phase: string;
  sheet?: number;
  sheets?: number;
  completed?: number;
  total?: number;
  claimedBy?: string;
};

export function readJobProgress(d: DatabaseSync, id: string): JobProgress | null {
  const row = d.prepare('SELECT value FROM settings WHERE key=?').get('job-progress:' + id) as
    | { value: string }
    | undefined;
  return row ? JSON.parse(row.value) : null;
}

export function writeJobProgress(
  d: DatabaseSync,
  id: string,
  input: unknown,
  now = Date.now(),
  claimedBy?: string,
) {
  if (!input || typeof input !== 'object') throw Error('Invalid job progress');
  const p = input as Record<string, unknown>;
  if (
    typeof p.phase !== 'string' ||
    ![
      'preparing',
      'importing',
      'setup',
      'recognition',
      'toolpaths',
      'validating',
      'exporting',
      'uploading',
    ].includes(p.phase)
  )
    throw Error('Invalid progress phase');
  const next: JobProgress = {
    startedAt: readJobProgress(d, id)?.startedAt ?? now,
    updatedAt: now,
    phase: p.phase,
    ...(claimedBy ? { claimedBy } : {}),
  };
  for (const key of ['sheet', 'sheets', 'completed', 'total'] as const) {
    if (p[key] !== undefined) {
      if (
        typeof p[key] !== 'number' ||
        !Number.isSafeInteger(p[key]) ||
        p[key] < 0 ||
        p[key] > 100000
      )
        throw Error('Invalid progress count');
      next[key] = p[key];
    }
  }
  if (
    (next.completed === undefined) !== (next.total === undefined) ||
    (next.completed !== undefined && next.completed > next.total!)
  )
    throw Error('Invalid operation progress');
  if (
    (next.sheet === undefined) !== (next.sheets === undefined) ||
    (next.sheet !== undefined && (next.sheet < 1 || next.sheet > next.sheets!))
  )
    throw Error('Invalid sheet progress');
  d.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(
    'job-progress:' + id,
    JSON.stringify(next),
  );
}
