/** Download names for posted NC programs: `<Job>-sheet<n>-T<tool>_<diameter>mm-op<n>.nc`
 * (e.g. IntakeSillyBatch-sheet1-T1_4mm-op1.nc). Every sheet has its own programs, so the sheet
 * is always part of the name. Stored artifact names keep the internal
 * `sheet-…` form that validation and the toolpath viewer parse. */
const individual = /^sheet-(\d+)-(\d{2,4})-[a-z-]+-t(\d+)\.nc$/,
  onePath = /^sheet-(\d+)-one-path-t(\d+)\.nc$/;

const jobPart = (jobName: string) =>
  jobName
    .replace(/\s+/g, '')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '') || 'Job';

const mm = (n: number) => String(Number(n.toFixed(3)));

/** Cutter diameter of a tool number from the run's frozen CAM profile. */
export function toolDiameter(snapshot: any, tool: number): number | undefined {
  for (const op of snapshot?.camProfile?.operations ?? [])
    for (const c of op?.candidates ?? [op])
      if (c?.tool?.number === tool && Number.isFinite(c.tool.diameter) && c.tool.diameter > 0)
        return c.tool.diameter;
}

/** Name a CAM output for download. Non-NC outputs and unrecognised names keep their
 * stored name, prefixed with the job. */
export function outputDownloadName(fileName: string, jobName: string, snapshot: any): string {
  const job = jobPart(jobName);
  let m = individual.exec(fileName),
    op: string,
    tool: number;
  if (m) ((tool = +m[3]), (op = 'op' + +m[2]));
  else if ((m = onePath.exec(fileName))) ((tool = +m[2]), (op = 'one-path'));
  else return `${job}-${fileName.replace(/[^\w.-]+/g, '-')}`;
  const d = toolDiameter(snapshot, tool);
  return `${job}-sheet${+m[1]}-T${tool}${d ? `_${mm(d)}mm` : ''}-${op}.nc`;
}
