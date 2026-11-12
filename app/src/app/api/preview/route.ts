import { db } from '../../../lib/store';
import { hostDenied } from '../../../lib/host-check';
import { requestWorkspace } from '../../../lib/workspace';
import { workMatrix } from '../../../lib/placement';
import { readRapidRates } from '../../../lib/rapid-rates';
import { jobChecks } from '../../../lib/job-artifacts';
import { jobScrews } from '../../../lib/screw-workholding';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Tool = {
  number: number;
  name: string;
  diameter: number;
  fluteLength: number | null;
  overallLength: number | null;
  shaftDiameter: number | null;
};
/** Frozen layout, placements and output metadata for a completed job's toolpath viewer. */
export async function GET(req: Request) {
  const denied = hostDenied(req);
  if (denied) return denied;
  const d = db(requestWorkspace(req));
  try {
    const id = new URL(req.url).searchParams.get('job');
    const job: any = d
      .prepare("SELECT name,snapshot FROM jobs WHERE id=? AND status='complete'")
      .get(id || '');
    if (!job) return Response.json({ error: 'Completed job not found' }, { status: 404 });
    const s = JSON.parse(job.snapshot);
    const library = new Set(
      (d.prepare('SELECT id FROM parts').all() as { id: string }[]).map((p) => p.id),
    );
    const geometry = new Map<string, any>((s.parts || []).map((p: any) => [p.id, p.geometry]));
    const tools = new Map<number, Tool>();
    for (const op of s.camProfile?.operations || [])
      for (const c of [op, ...(op.candidates || [])])
        if (c?.tool && Number.isFinite(c.tool.number) && !tools.has(c.tool.number))
          tools.set(c.tool.number, {
            number: c.tool.number,
            name: String(c.tool.name || ''),
            diameter: c.tool.diameter,
            fluteLength: c.tool.fluteLength ?? null,
            overallLength: c.tool.overallLength ?? null,
            shaftDiameter: c.tool.shaftDiameter ?? null,
          });
    return Response.json({
      name: job.name,
      stock: { w: s.stock.w, h: s.stock.h, t: s.stock.t, material: s.stock.material || '' },
      placed: s.placed,
      placements: s.placed.flatMap((p: any) => {
        const g = geometry.get(p.part);
        return g?.axes
          ? [{ id: p.id, part: p.part, sheet: p.sheet, matrix: workMatrix(p, g, s.stock.t) }]
          : [];
      }),
      parts: (s.parts || []).map((p: any) => ({
        id: p.id,
        name: p.name,
        w: p.geometry.w,
        h: p.geometry.h,
        t: p.geometry.t,
        path: p.geometry.path,
        available: library.has(p.id),
        ...(library.has(p.id) ? {} : { triangles: p.geometry.triangles || [] }),
      })),
      tools: [...tools.values()].sort((a, b) => a.number - b.number),
      rapidRates: readRapidRates(d),
      files: d
        .prepare(
          "SELECT id,name,kind FROM artifacts WHERE job=? AND kind IN ('nc','instructions') ORDER BY name",
        )
        .all(id),
      // Stored at completion; computed once (and stored) for jobs completed before that.
      checks: jobChecks(d, id!, s),
      screws: jobScrews(d, id!),
    });
  } finally {
    d.close();
  }
}
