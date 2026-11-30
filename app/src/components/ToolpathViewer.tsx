'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Part, Placement } from '../lib/model';
import { createToolpathParser } from '../lib/toolpath-client';
import {
  createToolpathScene,
  stageColors,
  type SceneScrews,
  type ToolpathScene,
} from '../lib/toolpath-scene';
import {
  sheetOutputs,
  buildTimeline,
  locate,
  pauseBetween,
  screwInstallTime,
  advancePlaybackTime,
  formatDuration,
  type OutputFile,
  type ProgramFile,
  type RunGroup,
  type SheetOutputs,
} from '../lib/toolpath-timeline';
import { moveLabels, MOVE_RAPID, type RapidRates, type Toolpath } from '../lib/nc-toolpath';
import { rotated } from '../lib/shapes';
import { stageLabels, type PlateStage } from '../lib/plate-recipe';
import type { StageView } from '../lib/three-stage';
import { api, request } from '../lib/api-client';
import type { JobScrews } from '../lib/screw-workholding';
import { screwSelected } from '../lib/screw-selection';

type Tool = {
  number: number;
  name: string;
  diameter: number;
  fluteLength: number | null;
  overallLength: number | null;
  shaftDiameter: number | null;
};
type Data = {
  name: string;
  stock: { w: number; h: number; t: number; material: string };
  placed: Placement[];
  placements: { id: string; part: string; sheet: number; matrix: number[] }[];
  parts: {
    id: string;
    name: string;
    w: number;
    h: number;
    t: number;
    available: boolean;
    triangles?: number[][];
  }[];
  tools: Tool[];
  rapidRates: RapidRates;
  files: OutputFile[];
  checks?: string[];
  screws?: JobScrews;
};
type Loaded = { key: string; entries: { file: ProgramFile; path: Toolpath }[]; failures: string[] };
/** Viewer reads use view=1: they still load NC that today's check flags (plain downloads of it are refused). */
const viewUrl = (id: string) => '/api/processing?download=' + encodeURIComponent(id) + '&view=1';
const speeds = [1, 2, 5, 10, 20, 50, 100, 200];
const stageName = (stage: string) => stageLabels[stage as PlateStage] || 'Other operations';

export default function ToolpathViewer({
  job,
  library,
  units,
  close,
}: {
  job: string;
  library: Part[];
  units: 'mm' | 'in';
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    host = useRef<HTMLDivElement>(null),
    scene = useRef<ToolpathScene | null>(null);
  const parser = useRef<ReturnType<typeof createToolpathParser> | null>(null),
    texts = useRef(new Map<string, string[]>()),
    parsed = useRef(new Map<string, Toolpath>());
  const [data, Data] = useState<Data | null>(null),
    [outputs, Outputs] = useState<SheetOutputs[]>([]),
    [error, ErrorText] = useState(''),
    [status, Status] = useState('Loading…');
  const [sheet, Sheet] = useState(0),
    [mode, Mode] = useState<'one-path' | 'individual'>('individual'),
    [loaded, Loaded] = useState<Loaded | null>(null),
    [sceneError, SceneError] = useState('');
  const [time, SetTime] = useState(0),
    [playing, Playing] = useState(false),
    [speed, Speed] = useState(10),
    [notice, Notice] = useState('');
  const [hidden, Hidden] = useState<Record<string, boolean>>({}),
    [display, Display] = useState({
      rapids: true,
      remaining: true,
      parts: true,
      stock: true,
      screws: true,
    });
  const timeRef = useRef(0);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal();
    parser.current = createToolpathParser();
    return () => {
      parser.current?.dispose();
      element?.close();
      previous?.focus();
    };
  }, []);
  // Job layout, outputs and run orders.
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      const d = await api('/api/preview?job=' + encodeURIComponent(job), undefined, {
        signal: controller.signal,
      });
      const runOrders: Record<number, { groups?: RunGroup[] }> = {};
      for (const f of (d.files as OutputFile[]).filter((f) => f.kind === 'instructions')) {
        const n = Number(/^sheet-(\d+)/.exec(f.name)?.[1]);
        if (n)
          try {
            runOrders[n] = await api(viewUrl(f.id), undefined, { signal: controller.signal });
          } catch (e) {
            if ((e as Error).name === 'AbortError')
              throw e; /* Older or unreadable run order: fall back to file names. */
          }
      }
      const sheets = sheetOutputs(d.files, runOrders);
      if (!sheets.length) throw new Error('This job has no NC files to view.');
      Data(d);
      Outputs(sheets);
      Sheet(sheets[0].sheet);
      Mode(sheets[0].onePath ? 'one-path' : 'individual');
    })().catch((e) => {
      if (e.name !== 'AbortError') {
        ErrorText(e.message);
        Status('');
      }
    });
    return () => controller.abort();
  }, [job]);
  const current = outputs.find((s) => s.sheet === sheet);
  const files = useMemo(
    () =>
      !current
        ? []
        : mode === 'one-path' && current.onePath
          ? [current.onePath]
          : current.individual,
    [current, mode],
  );
  const loadKey = files.map((f) => f.id).join('|');
  // Read and parse the selected programs in the background worker.
  useEffect(() => {
    if (!data || !files.length || !parser.current) return;
    let cancelled = false;
    Loaded(null);
    Playing(false);
    Notice('');
    (async () => {
      const entries: Loaded['entries'] = [],
        failures: string[] = [];
      for (const [i, file] of files.entries()) {
        if (cancelled) return;
        Status(`Reading ${file.name}${files.length > 1 ? ` (${i + 1} of ${files.length})` : ''}…`);
        try {
          let path = parsed.current.get(file.id);
          if (!path) {
            const text = await (await request(viewUrl(file.id))).text();
            texts.current.set(file.id, text.split(/\r?\n/));
            path = await parser.current!.parse(text, { rapid: data.rapidRates, stock: data.stock });
            parsed.current.set(file.id, path);
          }
          entries.push({ file, path });
        } catch (e) {
          failures.push(`${file.name}: ${(e as Error).message}`);
        }
      }
      if (cancelled) return;
      Status('');
      timeRef.current = 0;
      SetTime(0);
      Loaded({ key: loadKey, entries, failures });
    })();
    return () => {
      cancelled = true;
    };
  }, [data, loadKey]);
  const timeline = useMemo(
    () => (loaded?.key === loadKey ? buildTimeline(loaded.entries) : null),
    [loaded, loadKey],
  );
  const total = timeline?.total || 0;
  // Screw holes of this sheet, shown from the screw-installation stop onward.
  const screws = data?.screws?.status === 'checked' ? data.screws : null;
  const sheetHoles = useMemo(
    () => screws?.sheets.find((s) => s.sheet === sheet)?.holes || [],
    [screws, sheet],
  );
  const screwFrom = useMemo(
    () => (timeline ? screwInstallTime(timeline.programs) : null),
    [timeline],
  );
  const sceneScrews: SceneScrews | null =
    screws && screwFrom !== null && sheetHoles.length
      ? {
          from: screwFrom,
          headDiameter: screws.settings.headDiameter,
          headHeight: screws.settings.headHeight,
          holes: sheetHoles,
          plans: screws.parts
            .filter((p) => p.sheet === sheet)
            .map((p) => ({
              placement: p.placement,
              supportRadius: p.plan?.supportRadius,
            })),
        }
      : null;
  const partName = (placement: string) => {
    const part = data?.placed.find((p) => p.id === placement)?.part;
    return (data?.parts.find((p) => p.id === part)?.name || 'Part').replace(/\.(step|stp)$/i, '');
  };
  /** Jumps to the first move of an NC line in the loaded programs. */
  function seekLine(file: string, line: number) {
    const index = timeline?.programs.findIndex((p) => p.file.name === file) ?? -1;
    if (!timeline || index < 0) return;
    const p = timeline.programs[index],
      seg = p.path.lines.indexOf(line - 1);
    if (seg >= 0) {
      Playing(false);
      seek(p.offset + p.path.startTimes[seg]);
    }
  }
  // Scene for the selected sheet and program set.
  useEffect(() => {
    const container = host.current;
    if (!container || !data || !timeline?.programs.length) return;
    SceneError('');
    const onSheet = data.placements.filter((p) => p.sheet === sheet),
      meshes = new Map(library.map((p) => [p.id, p.meshes]));
    const parts = [...new Set(onSheet.map((p) => p.part))]
      .filter((id) => meshes.has(id))
      .map((id) => ({
        meshes: meshes.get(id)!,
        matrices: onSheet.filter((p) => p.part === id).map((p) => p.matrix),
        placements: onSheet.filter((p) => p.part === id).map((p) => p.id),
      }));
    // Parts removed from the library since generation: extrude their saved outline.
    const extrusions = data.parts
      .filter((p) => !meshes.has(p.id) && p.triangles?.length)
      .map((p) => ({
        triangles: p.triangles!,
        t: p.t,
        placements: data.placed
          .filter((q) => q.sheet === sheet && q.part === p.id)
          .map((q) => q.id),
        matrices: data.placed
          .filter((q) => q.sheet === sheet && q.part === p.id)
          .map((q) => {
            const r = rotated({ w: p.w, h: p.h, triangles: p.triangles }, q.rot),
              a = (q.rot * Math.PI) / 180,
              co = Math.cos(a),
              si = Math.sin(a);
            return [
              co,
              -si,
              0,
              q.x - r.minX,
              si,
              co,
              0,
              q.y - r.minY,
              0,
              0,
              1,
              -data.stock.t,
              0,
              0,
              0,
              1,
            ];
          }),
      }));
    const view = createToolpathScene(container, {
      stock: data.stock,
      parts,
      extrusions,
      programs: timeline.programs,
      tools: data.tools,
      screws: sceneScrews,
      onPick: (t) => seek(t),
      onLost: () => SceneError('3D graphics were interrupted. Close and reopen the viewer.'),
    });
    if (!view) {
      SceneError('3D graphics are unavailable in this browser.');
      return;
    }
    scene.current = view;
    toolNumber.current = -1;
    view.setOptions(display);
    timeline.programs.forEach((p, i) => view.setVisible(i, !hidden[p.file.id]));
    view.setTime(timeRef.current);
    updateTool(timeRef.current);
    return () => {
      view.dispose();
      scene.current = null;
    };
  }, [timeline, sheet, data, library, sceneScrews?.from]);
  useEffect(() => {
    scene.current?.setOptions(display);
  }, [display]);
  useEffect(() => {
    timeline?.programs.forEach((p, i) => scene.current?.setVisible(i, !hidden[p.file.id]));
  }, [hidden, timeline]);
  const toolNumber = useRef(-1);
  function updateTool(t: number) {
    const at = timeline && locate(timeline.programs, t);
    if (!at || !data) return;
    const path = timeline!.programs[at.program].path,
      number = path.tools[at.segment];
    if (number === toolNumber.current) return;
    toolNumber.current = number;
    const tool = data.tools.find((x) => x.number === number),
      diameter = tool?.diameter || path.headerTools[number] || 0,
      flute = tool?.fluteLength || diameter * 3;
    scene.current?.setTool(
      diameter
        ? {
            diameter,
            fluteLength: flute,
            shankDiameter: tool?.shaftDiameter || diameter,
            length: tool?.overallLength || flute + 25,
          }
        : null,
    );
  }
  function seek(t: number) {
    const next = Math.max(0, Math.min(total || t, t));
    timeRef.current = next;
    SetTime(next);
    scene.current?.setTime(next);
    updateTool(next);
  }
  // Playback: advance by estimated machine time × speed; stop at program pauses.
  useEffect(() => {
    if (!playing || !timeline) return;
    let last = performance.now(),
      frame = 0;
    const tick = (now: number) => {
      const previous = timeRef.current;
      let next = advancePlaybackTime(previous, now - last, speed, total);
      last = now;
      const stop = pauseBetween(timeline.markers, previous, next);
      if (stop) {
        next = stop.time;
        Notice(stop.label);
      }
      seek(next);
      if (stop || next >= total) {
        Playing(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, timeline]);
  function togglePlay() {
    if (!timeline) return;
    if (!playing && timeRef.current >= total - 1e-6) seek(0);
    Notice('');
    Playing(!playing);
  }
  // Step one NC line: forward shows the next line completed, back the previous one.
  function step(direction: 1 | -1) {
    if (!timeline) return;
    Playing(false);
    const at = locate(timeline.programs, timeRef.current);
    if (!at) return;
    const programs = timeline.programs;
    const lastOfLine = (path: Toolpath, s: number) => {
      while (s < path.segmentCount - 1 && path.lines[s + 1] === path.lines[s]) s++;
      return s;
    };
    const firstOfLine = (path: Toolpath, s: number) => {
      while (s > 0 && path.lines[s - 1] === path.lines[s]) s--;
      return s;
    };
    const endOf = (p: number, s: number) => programs[p].offset + programs[p].path.endTimes[s];
    let program = at.program,
      path = programs[program].path,
      seg = at.segment;
    if (direction > 0) {
      const done = at.local >= path.endTimes[seg] - 1e-9;
      if (done && seg === lastOfLine(path, seg)) {
        if (seg < path.segmentCount - 1) seg++;
        else if (program < programs.length - 1) {
          program++;
          path = programs[program].path;
          seg = 0;
        } else return;
      }
      seek(endOf(program, lastOfLine(path, seg)));
    } else {
      const first = firstOfLine(path, seg);
      if (first > 0) seek(endOf(program, first - 1));
      else if (program > 0) seek(endOf(program - 1, programs[program - 1].path.segmentCount - 1));
      else seek(0);
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,select,textarea')) return;
      if (e.key === ' ' && (e.target as HTMLElement)?.closest('button,summary,a,[role=button]'))
        return;
      if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        step(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        step(-1);
      }
    };
    const element = dialog.current;
    element?.addEventListener('keydown', key);
    return () => element?.removeEventListener('keydown', key);
  });
  // Readout for the current move.
  const at = timeline ? locate(timeline.programs, time) : null,
    program = at && timeline ? timeline.programs[at.program] : null,
    path = program?.path;
  const seg = at?.segment ?? 0,
    lineIndex = path ? path.lines[seg] : 0,
    sourceLines = program ? texts.current.get(program.file.id) : undefined;
  const section = path ? path.sectionList[path.sections[seg]] : undefined,
    kind = path ? path.kinds[seg] : 0,
    toolNo = path ? path.tools[seg] : 0;
  const toolInfo = data?.tools.find((t) => t.number === toolNo),
    diameter = toolInfo?.diameter || path?.headerTools[toolNo];
  const length = (mm: number) =>
    units === 'in' ? `${(mm / 25.4).toFixed(4)} in` : `${mm.toFixed(3)} mm`;
  const rate = (mmPerMin: number) =>
    units === 'in' ? `${(mmPerMin / 25.4).toFixed(1)} in/min` : `${Math.round(mmPerMin)} mm/min`;
  const stageRuns = useMemo(() => {
    const runs: { stage: string; time: number; count: number; program: number }[] = [];
    for (const m of timeline?.markers || [])
      if (m.kind === 'section') {
        const last = runs.at(-1);
        if (last && last.stage === m.stage && last.program === m.program) last.count++;
        else runs.push({ stage: m.stage || 'other', time: m.time, count: 1, program: m.program });
      }
    return runs;
  }, [timeline]);
  const warnings = useMemo(
    () => new Set((timeline?.programs || []).flatMap((p) => p.path.warnings)),
    [timeline],
  );
  // Only stock-related warnings matter to the operator; G53/home gaps are expected.
  const stockWarnings = [...warnings].filter((w) => /stock/.test(w));
  const setView = (view: StageView) => scene.current?.setView(view);
  return (
    <dialog
      ref={dialog}
      className="toolpath-viewer"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      aria-labelledby="toolpath-viewer-title"
    >
      <div className="viewer-header">
        <div>
          <h2 id="toolpath-viewer-title">{data?.name || 'Toolpaths'}</h2>
        </div>
        <button aria-label="Close toolpath viewer" onClick={close}>
          ×
        </button>
      </div>
      {outputs.length > 1 && (
        <nav className="sheet-tabs" aria-label="Sheets">
          {outputs.map((s) => (
            <button
              key={s.sheet}
              aria-pressed={s.sheet === sheet}
              onClick={() => {
                Sheet(s.sheet);
                Mode(s.onePath ? 'one-path' : 'individual');
              }}
            >
              Sheet {s.sheet}
            </button>
          ))}
        </nav>
      )}
      <div className="toolpath-body">
        <div className="toolpath-main">
          <div className="toolpath-stage">
            <div
              className="toolpath-canvas"
              ref={host}
              title="Drag to rotate · Right-drag to pan · Scroll to zoom · Click a path to jump there"
            />
            <div className="cad-view-controls">
              <button onClick={() => scene.current?.fit()} title="Frame the parts being machined">
                Fit
              </button>
              <button onClick={() => scene.current?.fitSheet()} title="Frame the whole stock sheet">
                Sheet
              </button>
              <button onClick={() => setView('top')}>Top</button>
              <button onClick={() => setView('iso')}>3D</button>
            </div>

            {(status || error || sceneError) && (
              <p
                className={`toolpath-status ${error || sceneError ? 'toolpath-error' : ''}`}
                role={error || sceneError ? 'alert' : 'status'}
              >
                {error || sceneError || status}
              </p>
            )}
            {notice && (
              <div className="toolpath-notice" role="status">
                <strong>Program pause</strong>
                <span>{notice}</span>
                <button
                  onClick={() => {
                    Notice('');
                    Playing(true);
                  }}
                >
                  Resume
                </button>
              </div>
            )}
          </div>
          <div className="toolpath-timeline">
            <div className="toolpath-transport">
              <button
                className="primary"
                aria-label={playing ? 'Pause' : 'Play'}
                title="Play / pause (space) · ← → step one line"
                onClick={togglePlay}
                disabled={!timeline}
              >
                {playing ? '❚❚' : '▶'}
              </button>
              <span className="toolpath-time">
                <strong>{formatDuration(time)}</strong> / {formatDuration(total)}
              </span>
              <label>
                Speed
                <select value={speed} onChange={(e) => Speed(Number(e.target.value))}>
                  {speeds.map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="toolpath-scrub">
              <div className="toolpath-markers" aria-hidden="true">
                {stageRuns.map((r, i) => (
                  <span
                    key={'s' + i}
                    className="marker-section"
                    style={{
                      left: `${total ? (r.time / total) * 100 : 0}%`,
                      background: stageColors[r.stage] || stageColors.other,
                    }}
                  />
                ))}
                {timeline?.markers
                  .filter((m) => m.kind === 'pause')
                  .map((m, i) => (
                    <span
                      key={'p' + i}
                      className="marker-pause"
                      title={m.label}
                      style={{ left: `${total ? (m.time / total) * 100 : 0}%` }}
                    />
                  ))}
              </div>
              <input
                type="range"
                aria-label="Toolpath timeline"
                min={0}
                max={total || 1}
                step="any"
                value={time}
                disabled={!timeline}
                onChange={(e) => {
                  Playing(false);
                  seek(e.target.valueAsNumber);
                }}
              />
            </div>
          </div>
          <section className="toolpath-readout" aria-label="Current move">
            {path && at ? (
              <>
                <div className="readout-row">
                  <span>
                    <i style={{ background: stageColors[section?.stage || 'other'] }} />
                    {stageName(section?.stage || 'other')}
                  </span>
                  <span>
                    T{toolNo}
                    {diameter ? ` · ${diameter} mm` : ''}
                  </span>
                  <span>
                    {kind === MOVE_RAPID
                      ? 'Rapid'
                      : path.feeds[seg]
                        ? rate(path.feeds[seg])
                        : moveLabels[kind]}
                  </span>
                </div>
                <details className="readout-details">
                  <summary>Details</summary>
                  <p>
                    {program!.file.name} · X {length(at.point[0])} · Y {length(at.point[1])} · Z{' '}
                    {length(at.point[2])}
                  </p>
                  <ol className="readout-code" start={Math.max(0, lineIndex - 2) + 1}>
                    {(sourceLines || [])
                      .slice(Math.max(0, lineIndex - 2), lineIndex + 3)
                      .map((text, i) => {
                        const n = Math.max(0, lineIndex - 2) + i;
                        return (
                          <li key={n} className={n === lineIndex ? 'current' : ''}>
                            <code>{text || ' '}</code>
                          </li>
                        );
                      })}
                  </ol>
                </details>
              </>
            ) : (
              timeline && <p>No moves</p>
            )}
          </section>
        </div>
        <div className="toolpath-side" role="complementary" aria-label="Toolpath details">
          {!!data?.checks?.length && (
            <section className="toolpath-alert" role="alert">
              <h3>Do not run this output</h3>
              {data.checks.map((c) => (
                <p key={c}>{c}</p>
              ))}
            </section>
          )}

          {current &&
            ((current.onePath && current.individual.length > 0) ||
              (timeline?.programs.length || 0) > 1 ||
              !!loaded?.failures.length) && (
              <section>
                <h3>Programs</h3>
                {current.onePath && current.individual.length > 0 && (
                  <div className="toolpath-mode" role="radiogroup" aria-label="Program set">
                    <label>
                      <input
                        type="radio"
                        checked={mode === 'one-path'}
                        onChange={() => Mode('one-path')}
                      />
                      One-path program
                    </label>
                    <label>
                      <input
                        type="radio"
                        checked={mode === 'individual'}
                        onChange={() => Mode('individual')}
                      />
                      Individual files ({current.individual.length})
                    </label>
                  </div>
                )}

                {(timeline?.programs.length || 0) > 1 && (
                  <ul className="toolpath-files">
                    {timeline!.programs.map((p) => (
                      <li key={p.file.id}>
                        <label className="checkbox-label">
                          <input
                            type="checkbox"
                            checked={!hidden[p.file.id]}
                            onChange={(e) => Hidden({ ...hidden, [p.file.id]: !e.target.checked })}
                          />
                          {p.file.name}
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
                {loaded?.failures.map((f) => (
                  <p key={f} className="notice">
                    {f}
                  </p>
                ))}
              </section>
            )}
          <section>
            <h3>Operations</h3>
            <ul className="toolpath-sections">
              {[
                ...stageRuns.map((r) => ({
                  time: r.time,
                  pause: '',
                  stage: r.stage,
                  count: r.count,
                })),
                ...(timeline?.markers
                  .filter((m) => m.kind === 'pause')
                  .map((m) => ({ time: m.time, pause: m.label, stage: '', count: 0 })) || []),
              ]
                .sort((a, b) => a.time - b.time || (a.pause ? -1 : 1))
                .map((r, i) => (
                  <li key={i}>
                    <button
                      onClick={() => {
                        Playing(false);
                        seek(r.time);
                      }}
                    >
                      {r.pause ? (
                        <>
                          <i className="pause-swatch" />
                          Pause: {r.pause}
                        </>
                      ) : (
                        <>
                          <i style={{ background: stageColors[r.stage] || stageColors.other }} />
                          {stageName(r.stage)}
                          {r.count > 1 ? ` · ${r.count} features` : ''}
                        </>
                      )}
                      <small>{formatDuration(r.time)}</small>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
          {data?.screws && !data.screws.notNeeded && (
            <section aria-labelledby="toolpath-screws">
              <h3 id="toolpath-screws">Screws</h3>
              {!screws ? (
                <p className="notice">
                  Screw holes not checked.{' '}
                  {data.screws.status === 'unchecked' ? data.screws.reason : ''}
                </p>
              ) : !sheetHoles.length ? (
                <p>No bored holes on this sheet.</p>
              ) : (
                <>
                  <p className="screw-legend">
                    <span>
                      <i className="screw-swatch" /> Selected screws ·{' '}
                      {sheetHoles.filter(screwSelected).length}
                    </span>
                    <span>
                      <i className="no-go-swatch" aria-hidden="true">
                        ✕
                      </i>{' '}
                      No-go · {sheetHoles.filter((h) => !h.safe).length}
                    </span>
                  </p>
                  {!!sheetHoles.filter((h) => screwSelected(h) && !h.safe).length && (
                    <p className="notice">
                      Red screws are selected no-go fallbacks; the collision risk remains.
                    </p>
                  )}
                  {screws.selectionVersion && (
                    <ul className="toolpath-sections" aria-label="Screw placement by part">
                      {screws.parts
                        .filter((p) => p.sheet === sheet)
                        .map((p) => (
                          <li key={p.placement}>
                            {p.name.replace(/\.(step|stp)$/i, '')} · {p.plan?.selected ?? 0} screws
                            {!!p.plan?.issues.length && <small>{p.plan.issues.join(' ')}</small>}
                          </li>
                        ))}
                    </ul>
                  )}
                  {screwFrom !== null && (
                    <button
                      className="text-button"
                      onClick={() => {
                        Playing(false);
                        seek(screwFrom);
                      }}
                    >
                      Go to screw installation
                    </button>
                  )}
                  {sheetHoles.some((h) => !h.safe) && (
                    <ul className="toolpath-sections no-go-holes" aria-label="No-go holes">
                      {sheetHoles
                        .filter((h) => !h.safe)
                        .map((h, i) => (
                          <li key={i}>
                            <button
                              disabled={!h.conflict}
                              onClick={() =>
                                h.conflict && seekLine(h.conflict.file, h.conflict.line)
                              }
                            >
                              <i className="no-go-swatch" aria-hidden="true">
                                ✕
                              </i>
                              {screwSelected(h) ? 'Selected no-go' : 'No-go'}:{' '}
                              {partName(h.placement)} · X {length(h.x)} · Y {length(h.y)}
                              <small>
                                {h.counterbored
                                  ? 'Counterbore · do not install a screw'
                                  : h.conflict
                                    ? `${h.conflict.rapid ? 'Rapid' : stageName(h.conflict.stage)} · line ${h.conflict.line}`
                                    : 'Not checked'}
                              </small>
                            </button>
                          </li>
                        ))}
                    </ul>
                  )}
                </>
              )}
            </section>
          )}
          <section>
            <h3>Show</h3>
            {(['rapids', 'parts', 'screws'] as const)
              .filter((k) => k !== 'screws' || sceneScrews)
              .map((k) => (
                <label key={k} className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={display[k]}
                    onChange={(e) => Display({ ...display, [k]: e.target.checked })}
                  />
                  {{ rapids: 'Rapid moves', parts: 'Parts', screws: 'Screws' }[k]}
                </label>
              ))}
          </section>
          {stockWarnings.length > 0 && (
            <section>
              {stockWarnings.map((w) => (
                <p key={w} className="notice">
                  {w}
                </p>
              ))}
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}
