'use client';
import { useEffect, useId, useState } from 'react';
import type { JobProgress as Progress } from '../lib/job-progress';

/** `offset` is server time minus browser time: progress and heartbeat times come from the server clock. */
export default function JobProgress({
  job,
  offset = 0,
}: {
  job: {
    name: string;
    status: string;
    stage: string;
    progress?: Progress | null;
    heartbeatAt?: number | null;
  };
  offset?: number;
}) {
  const labelId = useId(),
    [now, setNow] = useState<number | null>(null);
  const running = job.status === 'running';
  useEffect(() => {
    if (!running) return;
    const tick = () => setNow(Date.now() + offset);
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [running, offset]);
  if (!running) return null;
  const p = job.progress,
    determinate =
      p?.phase === 'toolpaths' &&
      typeof p.total === 'number' &&
      p.total > 0 &&
      typeof p.completed === 'number';
  const seconds = p && now !== null ? Math.max(0, Math.floor((now - p.startedAt) / 1000)) : null;
  const stale = !!job.heartbeatAt && now !== null && now - job.heartbeatAt > 30000;
  return (
    <div className="job-progress">
      <p id={labelId} role="status">
        {job.stage}
      </p>
      <progress
        aria-labelledby={labelId}
        max={determinate ? p.total : 1}
        {...(determinate ? { value: p.completed } : {})}
      />
      <div className="job-progress-meta">
        <span>
          {determinate
            ? `${p.completed} of ${p.total} toolpaths done`
            : p?.phase === 'toolpaths'
              ? 'Calculating toolpaths'
              : 'Starting Fusion…'}
        </span>
        {seconds !== null && (
          <span>
            Elapsed {Math.floor(seconds / 60)}m {seconds % 60}s
          </span>
        )}
      </div>
      {stale && <p className="job-progress-stale">Waiting for Fusion to respond…</p>}
    </div>
  );
}
