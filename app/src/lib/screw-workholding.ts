import type { DatabaseSync } from 'node:sqlite';
import {
  defaultScrewSettings,
  screwCheck,
  validScrewSettings,
  type ScrewCheck,
  type ScrewSettings,
} from './screw-check';
import { putSetting, setting } from './store';

/** Screw head size and extra clearance used by the screw check (mm). */
export function readScrewSettings(d: DatabaseSync): ScrewSettings {
  const saved = setting(d, 'screw-workholding');
  return saved ? { ...defaultScrewSettings, ...JSON.parse(saved) } : { ...defaultScrewSettings };
}
export function writeScrewSettings(d: DatabaseSync, input: unknown) {
  putSetting(d, 'screw-workholding', JSON.stringify(validScrewSettings(input)));
}

export type ScrewDecision = { at: string };
export type JobScrews = ScrewCheck & { approval?: ScrewDecision; cancelled?: ScrewDecision };
const key = (job: string) => 'job-screws:' + job;
const UNCHECKED: JobScrews = {
  status: 'unchecked',
  reason: 'This job was made before Fusion reported its bored holes.',
};

/** Checks a completing job's screw holes with today's settings. Never throws: a screw check
 * that cannot run is stored as unchecked and never fails the job. */
export function computeJobScrews(
  d: DatabaseSync,
  snapshot: any,
  files: { name: string; bytes: Uint8Array }[],
): JobScrews {
  try {
    return screwCheck(
      snapshot,
      files
        .filter((f) => f.name.endsWith('.nc') || f.name.endsWith('-run-order.json'))
        .map((f) => ({ name: f.name, text: Buffer.from(f.bytes).toString('utf8') })),
      readScrewSettings(d),
    );
  } catch (e) {
    return {
      status: 'unchecked',
      reason: `The screw check could not run (${(e as Error).message}).`,
    };
  }
}
export function storeJobScrews(d: DatabaseSync, job: string, value: JobScrews) {
  putSetting(d, key(job), JSON.stringify(value));
}
export function jobScrews(d: DatabaseSync, job: string): JobScrews {
  const saved = setting(d, key(job));
  return saved ? JSON.parse(saved) : UNCHECKED;
}
/** A complete job with a risky or insufficient screw plan waits for one acknowledgement. */
export const screwsHeld = (s: JobScrews) =>
  s.status === 'checked' && s.unsafe.length > 0 && !s.approval && !s.cancelled;
export function jobScrewsHeld(d: DatabaseSync, job: string) {
  return screwsHeld(jobScrews(d, job));
}
/** What the queue shows of a completed job's screws; the viewer reads the hole list. */
export function screwSummary(d: DatabaseSync, job: string) {
  const s = jobScrews(d, job);
  return s.status === 'checked'
    ? { status: s.status, held: screwsHeld(s), unsafe: s.unsafe, approved: !!s.approval }
    : { status: s.status, held: false, unsafe: [], approved: false };
}

function heldJob(d: DatabaseSync, job: string) {
  const row = d.prepare('SELECT status FROM jobs WHERE id=?').get(job) as
    | { status: string }
    | undefined;
  if (row?.status !== 'complete') throw Error('Completed job not found.');
  const screws = jobScrews(d, job);
  if (!screwsHeld(screws)) throw Error('This job is not waiting for a screw-risk decision.');
  return screws;
}
/** Releases held programs. The acknowledgement is kept with the job. */
export function approveScrews(d: DatabaseSync, job: string, acknowledged: boolean) {
  if (!acknowledged) throw Error('Acknowledge the screw collision risk before approving.');
  storeJobScrews(d, job, { ...heldJob(d, job), approval: { at: new Date().toISOString() } });
}
/** Cancels a held job. Its record and files stay; its programs are never offered. */
export function cancelScrews(d: DatabaseSync, job: string) {
  const screws = heldJob(d, job);
  d.prepare(
    "UPDATE jobs SET status='cancelled',stage='Cancelled',error=? WHERE id=? AND status='complete'",
  ).run('Cancelled: screw workholding risk', job);
  storeJobScrews(d, job, { ...screws, cancelled: { at: new Date().toISOString() } });
}
