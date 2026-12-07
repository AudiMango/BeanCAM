'use client';
import { useEffect, useState, useMemo, useReducer, useRef } from 'react';
import { geometry, problems, thicknessTolerance } from '../lib/domain';
import type { IncludedPart } from '../lib/setup-parts';
import { DEFAULT_CUTTER_STRATEGY, type Part, type Placement, type Stock } from '../lib/model';
import { defaultScrewSettings, type ScrewSettings } from '../lib/screw-check';
import type { ScrewSummary } from '../lib/screw-workholding';
import ScrewRiskDialog from './ScrewRiskDialog';
import { camReadiness } from '../lib/cam-readiness';
import { cadThumbnail } from '../lib/cad-thumbnail';
import JobProgress from './JobProgress';
import RemoveDialog, { type Removal } from './RemoveDialog';
import type { JobProgress as Progress } from '../lib/job-progress';
import ToolLibraryPanel from './ToolLibraryPanel';
import ProfileEditor from './ProfileEditor';
import {
  emptyProfiles,
  materialList,
  resolveProfile,
  profileClearance,
  type CamProfiles,
  type TemplateSource,
} from '../lib/cam-profiles';
import type { ToolCatalog } from './ToolLibraryPanel';
import ThemeToggle from './ThemeToggle';
import Icon from './Icon';
import StepViewer from './StepViewer';
import dynamic from 'next/dynamic';
const ToolpathViewer = dynamic(() => import('./ToolpathViewer'), { ssr: false });
import { defaultRapidRates, type RapidRates } from '../lib/nc-toolpath';
import LayoutPreview from './LayoutPreview';
import ArrangementEditor from './ArrangementEditor';
import UsedSheetDialog from './UsedSheetDialog';
import { startNesting } from '../lib/nest-client';
import { effectiveGap } from '../lib/shapes';
import { layoutReducer, initialHistory } from '../lib/layout';
import { length, unitScale, inputDigits } from '../lib/units';
import NumberField from './NumberField';
import { MB, STEP_FILE_LIMIT, STEP_REQUEST_LIMIT } from '../lib/upload-limits';
import { api, request, OFFLINE } from '../lib/api-client';
/** The quantities and stock/clearance settings an automatic nest was made for. */
const nestKey = (qty: Record<string, number>, s: Stock) =>
  JSON.stringify([
    Object.entries(qty)
      .filter(([, n]) => n > 0)
      .sort(),
    s.w,
    s.h,
    s.t,
    s.gap,
    s.margin,
    s.minimumWeb || 0,
    s.rotations || [0, 90, 180, 270],
    s.operations || [],
    s.cutterStrategy || DEFAULT_CUTTER_STRATEGY,
    s.usedSheet || null,
  ]);
const isNc = (a: { name: string; kind?: string }) => a.kind === 'nc' || /\.nc$/i.test(a.name);
export default function BeanCAM() {
  const [parts, setParts] = useState<Part[]>([]),
    [saved, setSaved] = useState<any[]>([]),
    [qty, Q] = useState<Record<string, number>>({}),
    [step, T] = useState(0),
    [unit, Unit] = useState<'mm' | 'in'>('in'),
    [reviewOpen, ReviewOpen] = useState(false),
    [activeJob, ActiveJob] = useState(''),
    [phase, Phase] = useState(''),
    [viewed, View] = useState<Part | null>(null),
    [search, Search] = useState(''),
    [dragOver, DragOver] = useState(false),
    [busy, B] = useState(false),
    [msg, SetMessage] = useState(''),
    [name, N] = useState('Plate setup');
  const [previewJob, PreviewJob] = useState(''),
    [uploading, Uploading] = useState(false),
    [editorNesting, EditorNesting] = useState(false),
    [clock, Clock] = useState(0);
  const [rapid, Rapid] = useState<RapidRates>(defaultRapidRates),
    [screwSettings, ScrewSettingsDraft] = useState<ScrewSettings>(defaultScrewSettings),
    [screwJob, ScrewJob] = useState(''),
    [laterScrews, LaterScrews] = useState<string[]>([]),
    rapidLoaded = useRef(false);
  useEffect(() => {
    try {
      const value = localStorage.getItem('beancam.units');
      if (value === 'mm' || value === 'in') Unit(value);
    } catch {}
  }, []);
  function changeUnit(value: 'mm' | 'in') {
    Unit(value);
    try {
      localStorage.setItem('beancam.units', value);
    } catch {}
  }
  const [removal, RemovalItem] = useState<Removal | null>(null);
  async function removed() {
    if (!removal) return;
    if (removal.kind === 'job') {
      PS((p) => ({
        ...p,
        jobs: p.jobs.filter((j) => j.id !== removal.id),
        artifacts: p.artifacts.filter((a) => a.job !== removal.id),
      }));
      if (activeJob === removal.id) ActiveJob('');
    }
    if (removal.kind === 'setup') setSaved((p) => p.filter((s) => s.id !== removal.id));
    if (removal.kind === 'part') {
      setParts((p) => p.filter((p) => p.id !== removal.id));
      const next = { ...qty };
      delete next[removal.id];
      Q(next);
      dispatch({
        type: 'reset',
        value: { ...history.present, placed: placed.filter((p) => p.part !== removal.id) },
      });
      if (viewed?.id === removal.id) View(null);
    }
    M('Removed.');
    try {
      await Promise.all([load(), loadProcessing()]);
    } catch {
      showError('Removed successfully, but the library could not refresh. Reload the page.');
    }
  }

  const [messageError, MessageError] = useState(false),
    [dismissedIssues, DismissIssues] = useState('');
  function M(message: string) {
    SetMessage(message);
    MessageError(false);
  }
  useEffect(() => {
    if (!msg || messageError) return;
    const timer = setTimeout(() => SetMessage(''), 5000);
    return () => clearTimeout(timer);
  }, [msg, messageError]);
  function showError(message: string) {
    SetMessage(message);
    MessageError(true);
  }
  const [toolLibraries, ToolLibraries] = useState<ToolCatalog[]>([]),
    [toolNumberOverrides, ToolNumberOverrides] = useState<Record<string, Record<string, number>>>(
      {},
    );
  const [profiles, Profiles] = useState<CamProfiles>(emptyProfiles),
    [templateSources, Sources] = useState<TemplateSource[]>([]);
  const [machining, MC] = useState<{
      template: string;
      post: string;
      origin: string;
      profile?: string;
      onePathManufacturing?: boolean;
      workholding?: 'screws' | 'none';
    }>({ template: '', post: '', origin: 'lower-left-top' }),
    [processing, PS] = useState<{
      online: boolean;
      runnerOutdated?: boolean;
      connectionOnly?: boolean;
      removalAllowed?: boolean;
      assets: { id: string; name: string; kind: string }[];
      jobs: {
        id: string;
        name: string;
        status: string;
        stage: string;
        error: string | null;
        created: string;
        progress?: Progress | null;
        heartbeatAt?: number | null;
        parts: IncludedPart[];
        attempts?: { at: string; reason: string; error: string }[];
        maxAttempts?: number;
        retryOf?: string | null;
        checked?: boolean;
        checks?: string[];
        screws?: ScrewSummary;
      }[];
      artifacts: { id: string; job: string; name: string; kind?: string }[];
    }>({ online: false, removalAllowed: false, assets: [], jobs: [], artifacts: [] });
  const [history, dispatch] = useReducer(
    layoutReducer,
    {
      stock: {
        w: 24 * 25.4,
        h: 24 * 25.4,
        t: 0.25 * 25.4,
        gap: 6,
        margin: 0.5 * 25.4,
        rotations: Array.from({ length: 24 }, (_, i) => i * 15),
        cutterStrategy: DEFAULT_CUTTER_STRATEGY,
        material: '6061 aluminum',
      } as Stock,
      placed: [],
      sheetCount: 1,
    },
    initialHistory,
  );
  const { stock, placed, sheetCount } = history.present;
  const [usedSheetOpen, UsedSheetOpen] = useState(false);
  // A selected operation template owns the template choice and its "App operation" clearance rows; without one those rows go.
  useEffect(() => {
    const base = profiles.templates.find((t) => t.id === machining.profile)?.base;
    if (machining.profile && base && base !== machining.template)
      MC((m) => ({ ...m, template: base }));
    const next = machining.profile
      ? profileClearance(stock, profiles, machining.profile)
      : {
          ...stock,
          operations: (stock.operations || []).filter((o) => !o.name.startsWith('App operation: ')),
        };
    if (JSON.stringify(next.operations || []) !== JSON.stringify(stock.operations || []))
      dispatch({ type: 'stock', value: next });
  }, [machining.profile, machining.template, profiles, stock]);
  const setup = { qty, placed, stock, sheetCount, machining };
  const preferencesLoaded = useRef(false),
    polled = useRef<Record<string, string>>({});
  const nestingTask = useRef<ReturnType<typeof startNesting> | null>(null),
    stopRequested = useRef(false);
  useEffect(() => () => nestingTask.current?.cancel(), []);
  // The last automatic nest (by array identity) and the settings it was made for; any other arrangement was edited by hand.
  const lastNest = useRef<{ placed: Placement[]; key: string } | null>(null),
    configLoaded = useRef(false),
    configRevision = useRef<unknown>(undefined),
    pollError = useRef(''),
    saveProfiles = useRef<(() => Promise<string>) | null>(null);
  // Polls are light; configuration (profiles, templates, libraries, machine) comes with ?config=1 at start, after config changes and when its revision moves.
  // The poll loop keeps its first-render closure, so state is only changed through updater functions and reducer actions here.
  async function loadProcessing(config = false) {
    const sent = Date.now(),
      d = await api('/api/processing' + (config || !configLoaded.current ? '?config=1' : '')),
      received = Date.now();
    const same = (key: string, value: unknown) => {
      const text = JSON.stringify(value);
      if (polled.current[key] === text) return true;
      polled.current[key] = text;
      return false;
    };
    if (
      !same('processing', [
        d.online,
        d.runnerOutdated,
        d.connectionOnly,
        d.removalAllowed,
        d.assets,
        d.jobs,
        d.artifacts,
      ])
    )
      PS({
        online: d.online,
        runnerOutdated: d.runnerOutdated,
        connectionOnly: d.connectionOnly,
        removalAllowed: d.removalAllowed,
        assets: d.assets || [],
        jobs: d.jobs || [],
        artifacts: d.artifacts || [],
      });
    if (typeof d.serverTime === 'number') {
      const offset = d.serverTime - (sent + received) / 2;
      Clock((c) => (Math.abs(c - offset) > 1000 ? offset : c));
    }
    if (d.profiles === undefined) {
      if (d.configRevision !== configRevision.current) await loadProcessing(true);
      return;
    }
    configLoaded.current = true;
    configRevision.current = d.configRevision;
    if (!same('profiles', d.profiles)) Profiles(d.profiles || emptyProfiles);
    if (!same('sources', d.templateSources)) Sources(d.templateSources || []);
    if (!same('libraries', d.toolLibraries)) ToolLibraries(d.toolLibraries || []);
    if (!same('numbers', d.toolNumberOverrides)) ToolNumberOverrides(d.toolNumberOverrides || {});
    if (!rapidLoaded.current && d.rapidRates) {
      rapidLoaded.current = true;
      Rapid(d.rapidRates);
      if (d.screwWorkholding) ScrewSettingsDraft(d.screwWorkholding);
    }
    if (!preferencesLoaded.current) {
      preferencesLoaded.current = true;
      MC((m) => ({
        ...m,
        ...d.machine?.machining,
        post: d.machine?.machining?.post || d.defaultPost || '',
      }));
      if (d.machine) dispatch({ type: 'clearance', value: d.machine.clearance });
    }
  }
  // One poll at a time; a good poll clears the connection error it (or an action) showed.
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        await loadProcessing();
        const shown = pollError.current;
        pollError.current = '';
        SetMessage((m) => (m === OFFLINE || (!!shown && m === shown) ? '' : m));
      } catch (e) {
        if (active) {
          pollError.current = (e as Error).message;
          showError(pollError.current);
        }
      }
      if (active) timer = setTimeout(refresh, 5000);
    };
    refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  const doneMessages: Record<string, string> = {
    cancel: 'Cancelled.',
    retry: 'Queued again.',
    settings: 'Settings saved.',
    'tool-numbers': 'Tool numbers saved.',
    'rapid-rates': '',
    'screw-workholding': '',
    'approve-screws': 'Screw risk approved.',
    'cancel-screws': 'Job cancelled.',
    generate: 'CAM queued.',
  };
  async function process(body: any) {
    B(true);
    M('');
    try {
      const d = await api('/api/processing', body);
      if (d.asset && (d.asset.kind === 'template' || d.asset.kind === 'post'))
        MC((m) => ({
          ...m,
          [d.asset.kind]: d.asset.id,
          ...(d.asset.kind === 'template' ? { profile: '' } : {}),
        }));
      // A first template gets the plate recipe: select it here as the server did.
      if (d.recipe) MC((m) => ({ ...m, profile: 'bean-plate-recipe' }));
      await loadProcessing(
        body instanceof FormData ||
          ['settings', 'tool-numbers', 'rapid-rates', 'screw-workholding'].includes(body.action),
      );
      if (d.id) {
        ActiveJob(d.id);
        T(0);
      }
      M(
        d.asset
          ? `Uploaded ${d.asset.name}.`
          : d.recipe
            ? 'Settings saved. Plate recipe added.'
            : d.needsRecipe
              ? 'Settings saved. Add a plate recipe under Operation templates.'
              : (doneMessages[body instanceof FormData ? '' : body.action] ?? 'Saved.'),
      );
      return true;
    } catch (e) {
      showError((e as Error).message);
      return false;
    } finally {
      B(false);
    }
  }
  // Saves unsaved CAM profile edits first, so "Settings saved." always covers everything on the page.
  async function saveSettings() {
    if (saveProfiles.current) {
      B(true);
      M('');
      const error = await saveProfiles.current();
      B(false);
      if (error) {
        showError(error);
        return;
      }
    }
    if (
      (await process({ action: 'rapid-rates', rapid })) &&
      (await process({ action: 'screw-workholding', screws: screwSettings }))
    )
      await process({ action: 'settings', stock, machining });
  }
  async function load() {
    const d = await api('/api/workspace');
    setParts(d.parts);
    setSaved(d.setups);
  }
  useEffect(() => {
    load().catch((e) => showError(e.message));
  }, []);
  async function action(body: any) {
    B(true);
    M('');
    try {
      const d = await api('/api/workspace', body);
      await load();
      M(uploadMessage(d) ?? (body.action === 'save' ? 'Setup saved.' : 'Saved.'));
    } catch (e) {
      showError((e as Error).message);
    } finally {
      B(false);
    }
  }
  function uploadMessage(d: { added?: string[]; skipped?: string[] }) {
    if (!d.added && !d.skipped) return null;
    const added = d.added?.length || 0,
      skipped = d.skipped || [];
    return (
      [
        added ? `Added ${added} ${added === 1 ? 'part' : 'parts'}.` : '',
        skipped.length
          ? `Already in the library: ${skipped.map((n) => n.replace(/\.(step|stp)$/i, '')).join(', ')}.`
          : '',
      ]
        .filter(Boolean)
        .join(' ') || null
    );
  }
  const geo = useMemo(() => Object.fromEntries(parts.map((p) => [p.id, geometry(p)])), [parts]);
  const warnings = useMemo(() => {
    try {
      return problems({ qty, placed, stock, sheetCount }, parts, geo);
    } catch (e) {
      return [(e as Error).message];
    }
  }, [qty, placed, stock, sheetCount, parts, geo]);
  const materialOptions = materialList(profiles).map((m) => m.name);
  const workholding = machining.workholding === 'none' ? 'none' : 'screws';
  const readiness = camReadiness(setup, parts, processing.assets, true, geo);
  if (machining.profile) {
    try {
      resolveProfile(
        profiles,
        machining.profile,
        stock.material,
        templateSources,
        stock.cutterStrategy,
        machining.onePathManufacturing === true,
        workholding,
      );
    } catch (e) {
      readiness.push({ area: 'settings', message: (e as Error).message });
    }
  }
  const layoutIssues = camReadiness(setup, parts, processing.assets, false, geo);
  const selectedParts = parts.filter((p) => (qty[p.id] || 0) > 0);
  const selectedThicknesses = selectedParts.map((p) => geo[p.id].t);
  const commonThickness =
    selectedThicknesses.length &&
    Math.max(...selectedThicknesses) - Math.min(...selectedThicknesses) <=
      thicknessTolerance(Boolean(machining.profile))
      ? selectedThicknesses[0]
      : null;
  const currentJob = processing.jobs.find((j) => j.id === activeJob);
  const onePathAvailable = (() => {
    try {
      if (!machining.profile) return false;
      const p = resolveProfile(
        profiles,
        machining.profile,
        stock.material,
        templateSources,
        stock.cutterStrategy,
        false,
        workholding,
      );
      return (
        workholding === 'screws' &&
        !!p.recipe &&
        new Set(p.operations.flatMap((o) => (o.candidates || [o]).map((c) => c.tool.number)))
          .size === 1
      );
    } catch {
      return false;
    }
  })();
  // An arrangement short of (or beyond) the requested copies is re-nested by Create CAM, so its layout warnings are not shown.
  const countsMatch =
    selectedParts.every((p) => placed.filter((c) => c.part === p.id).length === qty[p.id]) &&
    placed.every((c) => (qty[c.part] || 0) > 0);
  const visibleIssues =
    step === 0 && selectedParts.length
      ? Array.from(
          new Set([
            ...readiness.map((i) => i.message),
            ...(placed.length && countsMatch ? warnings : []),
          ]),
        )
      : [];
  const issuesKey = JSON.stringify(visibleIssues);
  const arrangementCurrent = placed.length > 0 && !warnings.length && countsMatch;
  async function createCAM(queue = true) {
    const checks = queue ? readiness : layoutIssues;
    if (checks.length) {
      if (visibleIssues.length) {
        M('');
        DismissIssues('');
      } else showError(checks.map((i) => i.message).join(' '));
      return;
    }
    // Queue a hand-edited arrangement as is, or the last automatic one while its settings still apply; never silently re-nest hand edits with layout warnings.
    const automatic = !!lastNest.current && placed === lastNest.current.placed;
    if (
      queue &&
      arrangementCurrent &&
      (!automatic || lastNest.current!.key === nestKey(qty, stock))
    )
      return submit(setup);
    if (queue && placed.length && !automatic && countsMatch) {
      M('');
      DismissIssues('');
      return;
    }
    B(true);
    Phase('arranging');
    stopRequested.current = false;
    M('Arranging parts…');
    const key = nestKey(qty, stock);
    let arranged: typeof setup;
    try {
      const running = startNesting(
        {
          parts: parts.map((p) => ({ id: p.id, shape: geo[p.id] })),
          qty,
          stock,
        },
        (result) => M(`Arranging parts… ${result.search.iterations} layouts tried.`),
      );
      nestingTask.current = running;
      const result = await running.promise;
      nestingTask.current = null;
      const stopped = stopRequested.current;
      stopRequested.current = false;
      arranged = { ...setup, placed: result.placed, sheetCount: result.sheetCount };
      lastNest.current = { placed: result.placed, key };
      dispatch({ type: 'arrange', placed: result.placed, sheetCount: result.sheetCount });
      if (result.unplaced.length)
        throw Error(
          stock.usedSheet
            ? `${result.unplaced.length} ${result.unplaced.length === 1 ? 'copy does' : 'copies do'} not fit the used sheet. Use fewer copies or a full sheet.`
            : `${result.unplaced.length} copies cannot fit the stock. Increase stock size.`,
        );
      const errors = problems(arranged, parts, geo);
      if (errors.length) throw Error(errors.join(' '));
      if (stopped) {
        M('Arranging stopped. Layout kept.');
        return;
      }
      if (!queue) {
        M(
          `Layout ready: ${result.placed.length} ${result.placed.length === 1 ? 'copy' : 'copies'} on ${result.sheetCount} ${result.sheetCount === 1 ? 'sheet' : 'sheets'}.`,
        );
        return;
      }
    } catch (e) {
      const message = (e as Error).message;
      if (message === 'Nesting cancelled.') M('');
      else showError(message);
      return;
    } finally {
      nestingTask.current = null;
      Phase('');
      B(false);
    }
    return submit(arranged);
  }
  async function submit(arranged: typeof setup) {
    B(true);
    Phase('submitting');
    try {
      const body = await api('/api/processing', { action: 'generate', name, setup: arranged });
      ActiveJob(body.id);
      await loadProcessing();
      T(0);
      M('CAM queued.');
    } catch (e) {
      showError((e as Error).message);
    } finally {
      Phase('');
      B(false);
    }
  }
  function stockValue(k: 'w' | 'h' | 't', n: number) {
    if (Number.isFinite(n) && n > 0 && n <= 10000) {
      M('');
      dispatch({ type: 'stock', value: { ...stock, [k]: n } });
    }
  }
  function changeStock(next: Stock) {
    M('');
    dispatch({ type: 'stock', value: next });
  }
  /** A quantity change keeps the other parts' placements (one undo step); extra copies of this part are unplaced. */
  function changeQty(id: string, n: number) {
    Q({ ...qty, [id]: n });
    let kept = 0;
    const next = placed.filter((c) => c.part !== id || kept++ < n);
    if (next.length !== placed.length)
      dispatch({ type: 'commit', value: { ...history.present, placed: next } });
  }
  const count = Object.values(qty).reduce((a, b) => a + b, 0);
  function reopen(item: { name: string; json: string }) {
    try {
      const d = JSON.parse(item.json);
      preferencesLoaded.current = true;
      Q(d.qty);
      dispatch({
        type: 'reset',
        value: {
          placed: d.placed,
          stock: d.stock,
          sheetCount:
            d.sheetCount || Math.max(1, ...d.placed.map((p: { sheet: number }) => p.sheet)),
        },
      });
      if (
        d.machining &&
        (['template', 'post'] as const).every((k) =>
          processing.assets.some((a) => a.id === d.machining[k] && a.kind === k),
        )
      )
        MC(d.machining);
      N(item.name);
      T(0);
      M('Setup opened.');
    } catch {
      showError('This saved setup could not be opened.');
    }
  }
  async function upload(files: File[]) {
    if (busy || !files.length) return;
    // Non-STEP and over-limit files are reported without uploading; the rest go up in batches under the server's per-upload limit.
    const step = files.filter((f) => /\.(step|stp)$/i.test(f.name)),
      tooBig = step.filter((f) => f.size > STEP_FILE_LIMIT),
      batches: File[][] = [];
    let size = 0;
    for (const f of step.filter((f) => f.size <= STEP_FILE_LIMIT)) {
      const last = batches.at(-1);
      if (!last || last.length >= 30 || size + f.size > STEP_REQUEST_LIMIT - MB) {
        batches.push([f]);
        size = f.size;
      } else {
        last.push(f);
        size += f.size;
      }
    }
    B(true);
    Uploading(true);
    M('');
    const added: string[] = [],
      skipped: string[] = [],
      errors = [
        ...files.filter((f) => !step.includes(f)).map((f) => `${f.name} is not a STEP file.`),
        ...tooBig.map((f) => `${f.name} is over 20 MB.`),
      ];
    try {
      for (const batch of batches) {
        const form = new FormData();
        for (const f of batch) form.append('files', f);
        try {
          const d = await api('/api/workspace', form);
          added.push(...(d.added || []));
          skipped.push(...(d.skipped || []));
          for (const f of d.failed || [])
            errors.push(String(f.error).includes(f.name) ? f.error : `${f.name}: ${f.error}`);
        } catch (e) {
          errors.push(
            `${batch.length === 1 ? batch[0].name : `${batch.length} files`} not uploaded: ${(e as Error).message}`,
          );
        }
      }
    } finally {
      try {
        await load();
      } catch (e) {
        errors.push((e as Error).message);
      }
      const text = [uploadMessage({ added, skipped }), ...new Set(errors)]
        .filter(Boolean)
        .join(' ');
      if (errors.length) showError(text);
      else M(text || 'Nothing to upload.');
      Uploading(false);
      B(false);
    }
  }
  const thumbnails = useMemo(
    () => Object.fromEntries(parts.map((p) => [p.id, cadThumbnail(p.meshes)])),
    [parts],
  );
  const matchesSearch = (item: { name: string; parts?: IncludedPart[] }) =>
    [item.name, ...(item.parts || []).map((p) => p.name)].some((n) =>
      n.toLowerCase().includes(search.toLowerCase()),
    );
  const visibleSaved = saved.filter(matchesSearch);
  const queue = processing.jobs
    .filter((j) => ['queued', 'running'].includes(j.status))
    .sort(
      (a, b) =>
        a.created.localeCompare(b.created) ||
        processing.jobs.indexOf(b) - processing.jobs.indexOf(a),
    );
  const waiting = queue.filter((j) => j.status === 'queued');
  const completed = processing.jobs.filter((j) => j.status === 'complete');
  const completedVisible = completed.filter(matchesSearch);
  const queueVisible = queue.filter(matchesSearch);
  const runnerLabel = !processing.online
    ? 'Offline'
    : processing.runnerOutdated
      ? 'Add-in needs update'
      : queue.some((j) => j.status === 'running')
        ? 'Busy'
        : 'Ready';
  function partList(included: IncludedPart[]) {
    return (
      <ul className="included-parts" aria-label="Included parts and quantities">
        {included.map((p) => (
          <li key={p.id}>
            <span>{p.name.replace(/\.(step|stp)$/i, '')}</span>
            <strong>× {p.quantity}</strong>
          </li>
        ))}
      </ul>
    );
  }
  const statusLabel: Record<string, string> = {
    queued: 'Queued',
    running: 'Running',
    complete: 'Done',
    failed: 'Failed',
    cancelled: 'Cancelled',
  };
  /** The last line of a failure, without a Python exception name. */
  const failureText = (error: string) =>
    (
      error
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .at(-1) || error
    ).replace(/^[A-Z][A-Za-z]*(Error|Exception|Review)?: /, '');
  // Only the current-job panel announces errors; cards in lists stay quiet.
  function failure(j: { error: string | null }, alert = false) {
    if (!j.error) return null;
    const text = failureText(j.error);
    return (
      <>
        <p className="job-error" role={alert ? 'alert' : undefined}>
          {text}
        </p>
        {j.error.trim().includes('\n') && (
          <details>
            <summary>Details</summary>
            <pre>{j.error}</pre>
          </details>
        )}
      </>
    );
  }
  const attemptLabel = {
    'runner-disconnected': 'Runner stopped responding',
    'temporary-failure': 'Temporary failure',
    failed: 'Failed',
  } as Record<string, string>;
  function attemptHistory(j: (typeof processing.jobs)[number]) {
    const attempts = j.attempts || [];
    if (!attempts.some((a) => a.reason !== 'failed')) return null;
    return (
      <>
        {['queued', 'running'].includes(j.status) && (
          <p>
            Attempt {attempts.length + 1} of {j.maxAttempts || 3}
          </p>
        )}
        <details>
          <summary>Previous attempts ({attempts.length})</summary>
          <ol className="attempt-list">
            {attempts.map((a, i) => (
              <li key={i}>
                <strong>{attemptLabel[a.reason] || a.reason}</strong> ·{' '}
                {new Date(a.at).toLocaleString()}
                {!(
                  i === attempts.length - 1 &&
                  j.error &&
                  failureText(a.error) === failureText(j.error)
                ) && <p>{failureText(a.error)}</p>}
              </li>
            ))}
          </ol>
        </details>
      </>
    );
  }
  function retryButton(j: (typeof processing.jobs)[number]) {
    return (
      ['failed', 'cancelled'].includes(j.status) && (
        <button
          disabled={
            busy ||
            processing.jobs.some(
              (k) => k.retryOf === j.id && ['queued', 'running'].includes(k.status),
            )
          }
          onClick={() => process({ action: 'retry', id: j.id })}
        >
          Retry
        </button>
      )
    );
  }
  // A finished job whose NC fails today's check is "Do not run": its NC files stay hidden, as they do until the check has run.
  function badge(j: (typeof processing.jobs)[number]) {
    const flagged = !!j.checks?.length,
      held = !flagged && j.status === 'complete' && !!j.screws?.held;
    return (
      <span className={`badge ${flagged ? 'failed' : held ? 'queued' : j.status}`}>
        {flagged ? 'Do not run' : held ? 'Review screws' : statusLabel[j.status] || j.status}
      </span>
    );
  }
  async function download(a: { id: string; name: string }) {
    try {
      const response = await request('/api/processing?download=' + encodeURIComponent(a.id)),
        blob = await response.blob(),
        url = URL.createObjectURL(blob),
        link = document.createElement('a');
      const sent = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') || '');
      link.href = url;
      link.download = sent?.[1] || a.name;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      showError((e as Error).message);
    }
  }
  function outputs(j: (typeof processing.jobs)[number], alert = false) {
    if (j.status !== 'complete') return null;
    const hold = !!j.checks?.length || j.checked === false || !!j.screws?.held,
      files = processing.artifacts.filter((a) => a.job === j.id && !(hold && isNc(a)));
    return (
      <>
        {!!j.checks?.length && (
          <p className="job-error" role={alert ? 'alert' : undefined}>
            {j.checks[0]}
          </p>
        )}
        {j.checked === false && <p role="status">Checking files…</p>}
        {j.screws?.held && <button onClick={() => ScrewJob(j.id)}>Review screws</button>}
        {j.screws?.status === 'unchecked' && <p>Screw holes not checked.</p>}
        <button onClick={() => PreviewJob(j.id)}>View toolpaths</button>
        {files.length > 0 && (
          <details className="job-files">
            <summary>Files ({files.length})</summary>
            {files.map((a) => (
              <a
                className="download"
                key={a.id}
                href={'/api/processing?download=' + encodeURIComponent(a.id)}
                onClick={
                  isNc(a)
                    ? (e) => {
                        e.preventDefault();
                        download(a);
                      }
                    : undefined
                }
              >
                {a.name}
              </a>
            ))}
          </details>
        )}
      </>
    );
  }
  const canRemove = processing.removalAllowed !== false;
  // Open the screw review for a newly held job once; "Decide later" leaves its button on the job.
  const heldJobs = processing.jobs.filter((j) => j.status === 'complete' && j.screws?.held),
    heldKey = heldJobs.map((j) => j.id).join('|');
  useEffect(() => {
    const held = heldKey ? heldKey.split('|') : [];
    if (!screwJob && held.includes(activeJob) && !laterScrews.includes(activeJob))
      ScrewJob(activeJob);
    if (screwJob && !held.includes(screwJob)) ScrewJob('');
  }, [heldKey, laterScrews, screwJob, activeJob]);
  const heldJob = heldJobs.find((j) => j.id === screwJob);
  function jobCard(j: (typeof processing.jobs)[number]) {
    return (
      <article key={j.id}>
        <div className="job-title">
          <h3>{j.name}</h3>
          {badge(j)}
        </div>
        <p>
          Submitted {new Date(j.created).toLocaleString()}
          {j.status === 'queued'
            ? ` · Queue position ${waiting.findIndex((item) => item.id === j.id) + 1}`
            : ''}
        </p>
        {!['queued', 'running', 'complete'].includes(j.status) &&
          j.stage &&
          j.stage.toLowerCase() !== j.status && <p role="status">{j.stage}</p>}
        {partList(j.parts)}
        {attemptHistory(j)}
        {failure(j)}
        {retryButton(j)}
        {['queued', 'running'].includes(j.status) && (
          <button disabled={busy} onClick={() => process({ action: 'cancel', id: j.id })}>
            Cancel job
          </button>
        )}
        {outputs(j)}
        {canRemove && !['queued', 'running'].includes(j.status) && (
          <button
            disabled={busy}
            onClick={() =>
              RemovalItem({
                kind: 'job',
                id: j.id,
                name: j.name,
                files: processing.artifacts.filter((a) => a.job === j.id).map((a) => a.name),
              })
            }
          >
            Remove job
          </button>
        )}
        <JobProgress job={j} offset={clock} />
      </article>
    );
  }

  return (
    <>
      {removal && (
        <RemoveDialog
          key={removal.kind + removal.id}
          item={removal}
          close={() => RemovalItem(null)}
          removed={removed}
        />
      )}{' '}
      {usedSheetOpen && (
        <UsedSheetDialog
          unit={unit}
          allowance={stock.usedSheet?.allowance}
          close={() => UsedSheetOpen(false)}
          apply={(sheet) => {
            changeStock({ ...stock, ...sheet });
            UsedSheetOpen(false);
          }}
        />
      )}
      {heldJob && !previewJob && (
        <ScrewRiskDialog
          key={heldJob.id}
          name={heldJob.name}
          screws={heldJob.screws!}
          busy={busy}
          view={() => PreviewJob(heldJob.id)}
          later={() => {
            LaterScrews((ids) => [...ids, heldJob.id]);
            ScrewJob('');
          }}
          decide={(approve) =>
            process(
              approve
                ? { action: 'approve-screws', id: heldJob.id, acknowledged: true }
                : { action: 'cancel-screws', id: heldJob.id },
            )
          }
        />
      )}
      {previewJob && (
        <ToolpathViewer
          key={previewJob}
          job={previewJob}
          library={parts}
          units={unit}
          close={() => PreviewJob('')}
        />
      )}
      <header className="app-header topbar">
        <div className="brand">
          <img className="brand-logo" src="/brand/bean-logo.png" alt="BEAN team logo" />
          <span className="brand-wordmark">
            BEAN<span className="brand-light">CAM</span>
          </span>
        </div>
        <nav aria-label="Main navigation">
          <button
            disabled={busy}
            aria-current={step === 0 ? 'page' : undefined}
            onClick={() => T(0)}
          >
            <Icon name="create" />
            Create CAM
          </button>
          <button
            disabled={busy}
            aria-current={step === 4 ? 'page' : undefined}
            onClick={() => {
              Search('');
              T(4);
            }}
          >
            <Icon name="queue" />
            Queue <span className="count">{queue.length}</span>
          </button>
          <button
            disabled={busy}
            aria-current={step === 5 ? 'page' : undefined}
            onClick={() => {
              Search('');
              T(5);
            }}
          >
            <Icon name="check" />
            Completed <span className="count">{completed.length}</span>
          </button>
          <button
            disabled={busy}
            aria-current={step === 3 ? 'page' : undefined}
            onClick={() => {
              Search('');
              T(3);
            }}
          >
            <Icon name="file" />
            Saved <span className="count">{saved.length + parts.length}</span>
          </button>
        </nav>
        <div className="header-utilities">
          <span
            className={`fusion-status ${processing.online ? 'online' : 'offline'}`}
            title={
              processing.runnerOutdated
                ? 'Install the current BeanCAM add-in in Fusion; this one cannot generate the waiting jobs'
                : processing.online
                  ? 'The Fusion runner is connected'
                  : 'Start the BeanCAM add-in in Fusion'
            }
          >
            <i aria-hidden="true" />
            Fusion {runnerLabel.toLowerCase()}
          </span>
          <ThemeToggle />
          <button
            className="icon-button"
            disabled={busy}
            aria-label="Settings"
            title="Settings"
            aria-current={step === 2 ? 'page' : undefined}
            onClick={() => T(2)}
          >
            <Icon name="settings" />
          </button>
        </div>
      </header>
      <main className="app-main">
        <div className="title">
          <div>
            <h1 tabIndex={-1}>
              {step === 0
                ? 'Create CAM'
                : step === 2
                  ? 'Machine settings'
                  : step === 4
                    ? 'Queue'
                    : step === 5
                      ? 'Completed'
                      : 'Saved files'}
            </h1>
          </div>
          {step === 0 && (
            <button disabled={busy} onClick={() => action({ action: 'save', name, setup })}>
              Save setup
            </button>
          )}
        </div>
        {step === 0 && currentJob && (
          <section className="current-generation" aria-live="polite">
            <div className="section-heading">
              <h2>{currentJob.name}</h2>
              {badge(currentJob)}
            </div>
            {currentJob.status === 'queued' && (
              <p>Queue position {waiting.findIndex((j) => j.id === currentJob.id) + 1}</p>
            )}
            {partList(currentJob.parts)}
            {attemptHistory(currentJob)}
            {failure(currentJob, true)}
            {retryButton(currentJob)}
            {['queued', 'running'].includes(currentJob.status) && (
              <button
                disabled={busy}
                onClick={() => process({ action: 'cancel', id: currentJob.id })}
              >
                Cancel job
              </button>
            )}
            {outputs(currentJob, true)}
            <JobProgress job={currentJob} offset={clock} />
          </section>
        )}
        {step === 0 && (
          <>
            <div className="create-grid">
              <div>
                <section className="parts-panel">
                  <div className="section-heading">
                    <div>
                      <h2>
                        Parts library <span className="count">{parts.length}</span>
                      </h2>
                    </div>
                  </div>
                  <div
                    className={`upload-zone ${dragOver ? 'drag-over' : ''}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      DragOver(true);
                    }}
                    onDragLeave={() => DragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      DragOver(false);
                      upload(Array.from(e.dataTransfer.files));
                    }}
                  >
                    <span className="upload-icon" aria-hidden="true">
                      ↑
                    </span>
                    <div>
                      <strong>{uploading ? 'Processing…' : 'Drop STEP files here'}</strong>
                      <p>.step / .stp · Up to 20 MB per file</p>
                    </div>
                    <label className="browse-button">
                      Browse files
                      <input
                        type="file"
                        hidden
                        multiple
                        accept=".step,.stp"
                        disabled={busy}
                        onChange={(e) => {
                          upload(Array.from(e.target.files || []));
                          e.target.value = '';
                        }}
                      />
                    </label>
                  </div>
                  <div className="table-scroll">
                    <table className="parts-table">
                      <thead>
                        <tr>
                          <th>Select</th>
                          <th>Part</th>
                          <th>Size ({unit})</th>
                          <th>Qty</th>
                        </tr>
                      </thead>
                      <tbody>
                        {parts.map((p) => {
                          const g = geo[p.id],
                            selected = (qty[p.id] || 0) > 0;
                          return (
                            <tr key={p.id} className={selected ? 'selected-row' : ''}>
                              <td>
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${p.name}`}
                                  checked={selected}
                                  disabled={busy}
                                  onChange={(e) => changeQty(p.id, e.target.checked ? 1 : 0)}
                                />
                              </td>
                              <td>
                                <div className="part-cell">
                                  <button
                                    className="cad-thumbnail"
                                    tabIndex={-1}
                                    aria-hidden="true"
                                    onClick={() => View(p)}
                                  >
                                    {thumbnails[p.id] ? (
                                      <img
                                        className="part-thumbnail isometric-thumbnail"
                                        src={
                                          'data:image/svg+xml,' +
                                          encodeURIComponent(thumbnails[p.id])
                                        }
                                        alt={`Isometric view of ${p.name}`}
                                      />
                                    ) : (
                                      <span className="thumbnail-fallback">3D</span>
                                    )}
                                    <span className="cad-thumbnail-label">3D</span>
                                  </button>
                                  <div>
                                    <strong>
                                      <button className="part-preview-name" onClick={() => View(p)}>
                                        {p.name.replace(/\.(step|stp)$/i, '')}
                                      </button>
                                    </strong>
                                  </div>
                                </div>
                              </td>
                              <td>
                                {length(g.w, unit)} × {length(g.h, unit)}
                                <small>{length(g.t, unit, unit === 'in' ? 3 : 2)} thick</small>
                              </td>
                              <td>
                                <input
                                  className="quantity"
                                  aria-label={`Quantity ${p.name}`}
                                  type="number"
                                  min="0"
                                  max="100"
                                  value={qty[p.id] || 0}
                                  disabled={busy}
                                  onChange={(e) =>
                                    changeQty(
                                      p.id,
                                      Math.max(
                                        0,
                                        Math.min(100, Math.floor(Number(e.target.value) || 0)),
                                      ),
                                    )
                                  }
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {!parts.length && (
                      <div className="empty-state">
                        <strong>No parts yet</strong>
                      </div>
                    )}
                  </div>
                  <div className="table-footer">
                    {count} {count === 1 ? 'copy' : 'copies'} selected
                  </div>
                </section>
              </div>
              <div className="stock-panel">
                <section>
                  <div className="section-heading">
                    <h2>Stock setup</h2>
                    <label className="unit-control">
                      Units
                      <select
                        aria-label="Stock units"
                        value={unit}
                        onChange={(e) => changeUnit(e.target.value as 'mm' | 'in')}
                      >
                        <option value="mm">mm</option>
                        <option value="in">in</option>
                      </select>
                    </label>
                  </div>
                  <label>
                    Setup name
                    <input value={name} onChange={(e) => N(e.target.value)} />
                  </label>
                  <fieldset disabled={busy || editorNesting} className="stock-fields">
                    {(['w', 'h', 't'] as const).map((k, i) => (
                      <label key={k}>
                        {['Width', 'Height', 'Thickness'][i]} ({unit})
                        <NumberField
                          min="0.001"
                          max="10000"
                          disabled={k !== 't' && !!stock.usedSheet}
                          title={
                            k !== 't' && stock.usedSheet
                              ? 'Measured from the photo of the used sheet'
                              : undefined
                          }
                          value={stock[k]}
                          scale={unitScale(unit)}
                          digits={inputDigits(unit)}
                          valid={(n) => n > 0 && n <= 10000}
                          onValue={(n) => {
                            if (n !== null) stockValue(k, n);
                          }}
                        />
                      </label>
                    ))}
                    <label>
                      Material
                      <select
                        aria-label="Material"
                        value={stock.material}
                        disabled={busy || editorNesting}
                        onChange={(e) => changeStock({ ...stock, material: e.target.value })}
                      >
                        {!materialOptions.includes(stock.material) && (
                          <option value={stock.material} disabled>
                            {stock.material || 'Select material'}
                          </option>
                        )}
                        {materialOptions.map((material) => (
                          <option key={material} value={material}>
                            {material}
                          </option>
                        ))}
                      </select>
                    </label>
                  </fieldset>
                  <div className="used-sheet-row">
                    <button
                      disabled={busy || editorNesting}
                      title="Trace a partly used sheet from a photo so parts are placed on what is left of it"
                      onClick={() => UsedSheetOpen(true)}
                    >
                      {stock.usedSheet ? 'Retake used sheet photo' : 'Used sheet from a photo'}
                    </button>
                    {stock.usedSheet && (
                      <button
                        disabled={busy || editorNesting}
                        title="Forget the traced outline and treat the stock as a full rectangle of this size"
                        onClick={() => changeStock({ ...stock, usedSheet: undefined })}
                      >
                        Use a full sheet
                      </button>
                    )}
                  </div>
                  {profiles.templates.find((p) => p.id === machining.profile)?.usePlateRules && (
                    <label>
                      Cutter strategy
                      <select
                        aria-label="Cutter strategy"
                        disabled={
                          busy ||
                          editorNesting ||
                          !profiles.templates.find((p) => p.id === machining.profile)?.usePlateRules
                        }
                        value={stock.cutterStrategy || DEFAULT_CUTTER_STRATEGY}
                        onChange={(e) =>
                          changeStock({
                            ...stock,
                            cutterStrategy: e.target.value as Stock['cutterStrategy'],
                          })
                        }
                      >
                        <option
                          value="minimise-tool-changes"
                          title="The smallest cutter turned on for this material does every operation"
                        >
                          Smallest cutter only
                        </option>
                        <option
                          value="maximum-diameter"
                          title="Metals: the smallest cutter bores holes and the largest that fits does the rest. Plastics, wood and composites: one cutter for the whole job, the largest that fits"
                        >
                          Largest cutter that fits
                        </option>
                      </select>
                    </label>
                  )}
                  {profiles.templates.find((p) => p.id === machining.profile)?.usePlateRules && (
                    <label>
                      Hold parts with
                      <select
                        aria-label="Hold parts with"
                        disabled={busy || editorNesting}
                        value={workholding}
                        onChange={(e) =>
                          MC({
                            ...machining,
                            workholding: e.target.value as 'screws' | 'none',
                            ...(e.target.value === 'none' ? { onePathManufacturing: false } : {}),
                          })
                        }
                      >
                        <option
                          value="screws"
                          title="The program stops after the holes are bored so you can screw each part down; BeanCAM checks the screws clear every later cut"
                        >
                          Screws through bored holes
                        </option>
                        <option
                          value="none"
                          title="Vacuum, tape or a fixture. No screw stop and no screw check; parts are cut free"
                        >
                          My own method
                        </option>
                      </select>
                    </label>
                  )}
                  {(onePathAvailable || machining.onePathManufacturing) && (
                    <label
                      className="checkbox-label"
                      title="Adds a same-tool NC file with pauses between groups; parks at machine home after bores for screws"
                    >
                      <input
                        type="checkbox"
                        checked={machining.onePathManufacturing === true}
                        disabled={busy || (!onePathAvailable && !machining.onePathManufacturing)}
                        onChange={(e) =>
                          MC({ ...machining, onePathManufacturing: e.target.checked })
                        }
                      />
                      One path manufacturing
                    </label>
                  )}
                  {commonThickness !== null &&
                    Math.abs(commonThickness - stock.t) >
                      thicknessTolerance(Boolean(machining.profile)) && (
                      <button
                        disabled={busy || editorNesting}
                        onClick={() => stockValue('t', commonThickness)}
                      >
                        Use part thickness ({length(commonThickness, unit, inputDigits(unit))}{' '}
                        {unit})
                      </button>
                    )}
                  <button
                    className="primary"
                    disabled={busy || editorNesting}
                    onClick={() => createCAM()}
                  >
                    {phase === 'arranging'
                      ? 'Arranging parts…'
                      : phase === 'submitting'
                        ? 'Queuing CAM…'
                        : 'Create CAM'}
                  </button>
                  {nestingTask.current && (
                    <button
                      onClick={() => {
                        stopRequested.current = true;
                        nestingTask.current?.stop();
                      }}
                    >
                      Stop arranging
                    </button>
                  )}
                </section>
              </div>
            </div>
            <LayoutPreview
              parts={parts}
              placed={placed}
              stock={stock}
              sheets={sheetCount}
              geo={geo}
              busy={busy || editorNesting}
              canPreview={count > 0}
              preview={() => createCAM(false)}
              unit={unit}
            />
            {(count > 0 || placed.length > 0) && (
              <details
                className="optional-layout"
                open={reviewOpen}
                onToggle={(e) => ReviewOpen(e.currentTarget.open)}
              >
                <summary>Adjust arrangement</summary>
                <fieldset disabled={busy}>
                  <ArrangementEditor
                    parts={parts}
                    qty={qty}
                    history={history}
                    dispatch={dispatch}
                    disabled={busy}
                    unit={unit}
                    onNesting={EditorNesting}
                    nested={(arranged, q, s) => {
                      lastNest.current = { placed: arranged, key: nestKey(q, s) };
                    }}
                  />
                </fieldset>
              </details>
            )}
          </>
        )}
        <div hidden={step !== 2}>
          <ProfileEditor
            unit={unit}
            initial={profiles}
            sources={templateSources}
            catalogs={toolLibraries}
            numbers={toolNumberOverrides}
            saveRef={saveProfiles}
            saved={(p) => {
              Profiles(p);
              loadProcessing(true).catch((e) => showError(e.message));
            }}
          />
        </div>
        {step === 2 && (
          <>
            <details className="source-library">
              <summary>Import or inspect a Fusion tool library</summary>
              <ToolLibraryPanel
                overrides={toolNumberOverrides}
                saveNumbers={(library, numbers) =>
                  process({ action: 'tool-numbers', library, numbers })
                }
                catalogs={toolLibraries}
                material={stock.material}
                busy={busy}
                upload={process}
                useDiameter={(tool) => {
                  const operations = stock.operations || [];
                  const name = tool.name + ' · T' + tool.number;
                  changeStock({
                    ...stock,
                    operations: [
                      ...operations.filter((o) => !o.name.startsWith('Library outside:')),
                      {
                        name: 'Library outside: ' + name,
                        diameter: tool.diameter,
                        radialAllowance: 0,
                        leadReach: 0,
                        external: true,
                      },
                    ],
                  });
                  M('Outside clearance updated.');
                }}
              />
            </details>
            <section className="settings-panel">
              <h2>Fusion</h2>
              <label>
                Use operation template
                <select
                  value={machining.profile || ''}
                  onChange={(e) => {
                    const p = profiles.templates.find((p) => p.id === e.target.value);
                    MC({
                      ...machining,
                      profile: p?.id || '',
                      template: p?.base || machining.template,
                    });
                    if (p) changeStock(profileClearance(stock, profiles, p.id));
                  }}
                >
                  <option value="">None (use the Fusion template as is)</option>
                  {profiles.templates.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {(['template', 'post'] as const).map((kind) => (
                <div key={kind}>
                  <label>
                    {kind === 'template' ? 'Fusion CAM template' : 'Router post processor'}
                    <select
                      value={machining[kind]}
                      onChange={(e) =>
                        MC({
                          ...machining,
                          [kind]: e.target.value,
                          ...(kind === 'template' ? { profile: '' } : {}),
                        })
                      }
                    >
                      <option value="">Select {kind}</option>
                      {processing.assets
                        .filter((a) => a.kind === kind)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    {kind === 'template' ? 'Upload Fusion CAM template' : 'Upload post processor'}
                    <input
                      type="file"
                      accept={kind === 'post' ? '.cps' : '.f3dhsm-template'}
                      disabled={busy}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          const f = new FormData();
                          f.append('file', file);
                          f.append('kind', kind);
                          process(f);
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              ))}
              <h3>Toolpath viewer timing</h3>
              {(['xy', 'z'] as const).map((k) => (
                <label key={k}>
                  {k === 'xy' ? 'X / Y rapid' : 'Z rapid'} ({unit === 'in' ? 'in/min' : 'mm/min'})
                  <NumberField
                    min="1"
                    value={rapid[k]}
                    scale={unitScale(unit)}
                    digits={1}
                    valid={(n) => n > 0}
                    onValue={(n) => {
                      if (n !== null) Rapid({ ...rapid, [k]: n });
                    }}
                  />
                </label>
              ))}
              <h3>Screw workholding</h3>
              {(
                [
                  ['headDiameter', 'Screw head diameter', (n: number) => n >= 0.5 && n <= 50],
                  ['headHeight', 'Screw head height', (n: number) => n >= 0 && n <= 50],
                  ['clearance', 'Extra clearance', (n: number) => n >= 0 && n <= 25],
                ] as const
              ).map(([k, label, valid]) => (
                <label key={k}>
                  {label} ({unit})
                  <NumberField
                    min="0"
                    value={screwSettings[k]}
                    scale={unitScale(unit)}
                    digits={inputDigits(unit)}
                    valid={valid}
                    onValue={(n) => {
                      if (n !== null) ScrewSettingsDraft({ ...screwSettings, [k]: n });
                    }}
                  />
                </label>
              ))}
              <h3>Nesting & cutter clearance</h3>
              {(['gap', 'margin', 'minimumWeb'] as const).map((k, i) => (
                <label key={k}>
                  {['Minimum part spacing', 'Stock edge margin', 'Additional material web'][i]} (
                  {unit})
                  <NumberField
                    min="0"
                    value={stock[k] || 0}
                    scale={unitScale(unit)}
                    digits={inputDigits(unit)}
                    valid={(n) => n >= 0 && n <= 1000}
                    onValue={(n) => {
                      if (n !== null) changeStock({ ...stock, [k]: n });
                    }}
                  />
                </label>
              ))}
              <label>
                Allowed rotation step
                <select
                  value={(stock.rotations || [0, 90, 180, 270])[1] || 90}
                  onChange={(e) => {
                    const n = +e.target.value;
                    changeStock({
                      ...stock,
                      rotations: Array.from({ length: 360 / n }, (_, i) => i * n),
                    });
                  }}
                >
                  {[90, 45, 30, 15].map((n) => (
                    <option key={n} value={n}>
                      {n}°
                    </option>
                  ))}
                </select>
              </label>
              {(stock.operations || []).map((o, index) => (
                <fieldset className="operation-settings" key={index}>
                  <label>
                    Operation name
                    <input
                      disabled={o.name.startsWith('App operation: ')}
                      value={o.name}
                      onChange={(e) =>
                        changeStock({
                          ...stock,
                          operations: stock.operations!.map((v, i) =>
                            i === index ? { ...v, name: e.target.value } : v,
                          ),
                        })
                      }
                    />
                  </label>
                  {(['diameter', 'radialAllowance', 'leadReach'] as const).map((k, i) => (
                    <label key={k}>
                      {['Cutter diameter', 'Radial allowance', 'Extra outward lead reach'][i]} (
                      {k === 'diameter' ? 'mm' : unit})
                      <NumberField
                        min="0"
                        disabled={k === 'diameter' && o.name.startsWith('App operation: ')}
                        value={o[k]}
                        scale={k === 'diameter' ? 1 : unitScale(unit)}
                        digits={k === 'diameter' ? 3 : inputDigits(unit)}
                        valid={(n) => n >= 0 && n <= 1000}
                        onValue={(n) => {
                          if (n !== null)
                            changeStock({
                              ...stock,
                              operations: stock.operations!.map((v, j) =>
                                j === index ? { ...v, [k]: n } : v,
                              ),
                            });
                        }}
                      />
                    </label>
                  ))}
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      disabled={o.name.startsWith('App operation: ')}
                      checked={o.external}
                      onChange={(e) =>
                        changeStock({
                          ...stock,
                          operations: stock.operations!.map((v, i) =>
                            i === index ? { ...v, external: e.target.checked } : v,
                          ),
                        })
                      }
                    />
                    Reserves clearance outside the part
                  </label>
                  <button
                    disabled={o.name.startsWith('App operation: ')}
                    onClick={() =>
                      changeStock({
                        ...stock,
                        operations: stock.operations!.filter((_, i) => i !== index),
                      })
                    }
                  >
                    Remove operation
                  </button>
                </fieldset>
              ))}
              <button
                disabled={(stock.operations || []).length >= 30}
                onClick={() =>
                  changeStock({
                    ...stock,
                    operations: [
                      ...(stock.operations || []),
                      {
                        name: 'Outside contour',
                        diameter: 0,
                        radialAllowance: 0,
                        leadReach: 0,
                        external: true,
                      },
                    ],
                  })
                }
              >
                Add tool / operation
              </button>
              {effectiveGap(stock) > stock.gap && (
                <p>
                  Parts will be spaced {length(effectiveGap(stock), unit, unit === 'in' ? 3 : 2)}{' '}
                  {unit} apart.
                </p>
              )}
              <button className="primary" disabled={busy} onClick={saveSettings}>
                Save settings
              </button>
            </section>
          </>
        )}

        {[3, 4, 5].includes(step) && (
          <div className="library-filters">
            <label>
              Search{' '}
              {step === 4 ? 'queued jobs' : step === 5 ? 'completed setups' : 'files and setups'}
              <input
                type="search"
                value={search}
                placeholder="Setup name or part number…"
                onChange={(e) => Search(e.target.value)}
              />
            </label>
          </div>
        )}
        {step === 4 && (
          <section aria-label="Fusion job queue">
            {queueVisible.map(jobCard)}
            {!queueVisible.length && (
              <p>{queue.length ? 'No matching queued jobs.' : 'No jobs waiting or processing.'}</p>
            )}
          </section>
        )}
        {step === 5 && (
          <section aria-label="Completed setups">
            {completedVisible.map(jobCard)}
            {!completedVisible.length && (
              <p>
                {completed.length ? 'No matching completed setups.' : 'No completed setups yet.'}
              </p>
            )}
          </section>
        )}
        {step === 3 && (
          <>
            <section>
              <div className="section-heading">
                <h2>
                  Saved setups <span className="count">{saved.length}</span>
                </h2>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Setup</th>
                      <th>Stock ({unit})</th>
                      <th>Parts / quantity</th>
                      <th>Copies</th>
                      <th>Saved</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleSaved.map((item) => {
                      let d;
                      try {
                        d = JSON.parse(item.json);
                      } catch {
                        return null;
                      }
                      return (
                        <tr key={item.id}>
                          <td>
                            <strong>{item.name}</strong>
                          </td>
                          <td>
                            {length(d.stock.w, unit)} × {length(d.stock.h, unit)} ×{' '}
                            {length(d.stock.t, unit, unit === 'in' ? 3 : 2)}
                            <small>{d.stock.material}</small>
                          </td>
                          <td>{partList(item.parts || [])}</td>
                          <td>
                            {Object.values(d.qty as Record<string, number>).reduce(
                              (a, b) => a + b,
                              0,
                            )}
                          </td>
                          <td>{new Date(item.updated).toLocaleString()}</td>
                          <td>
                            <button disabled={busy} onClick={() => reopen(item)}>
                              Open setup
                            </button>
                            {canRemove && (
                              <button
                                disabled={busy}
                                onClick={() =>
                                  RemovalItem({ kind: 'setup', id: item.id, name: item.name })
                                }
                              >
                                Remove
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {!visibleSaved.length && (
                  <div className="empty-state">
                    <strong>{search ? 'No matching setups' : 'No saved setups yet'}</strong>
                  </div>
                )}
              </div>
            </section>
            {processing.jobs.some(
              (j) => ['failed', 'cancelled'].includes(j.status) && matchesSearch(j),
            ) && (
              <section>
                <h2>Failed or cancelled jobs</h2>
                {processing.jobs
                  .filter((j) => ['failed', 'cancelled'].includes(j.status) && matchesSearch(j))
                  .map(jobCard)}
              </section>
            )}
            <section>
              <h2>Original STEP files</h2>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Filename</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parts
                      .filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
                      .map((p) => (
                        <tr key={p.id}>
                          <td>
                            <button className="part-preview-name" onClick={() => View(p)}>
                              {p.name}
                            </button>
                          </td>
                          <td>
                            <a
                              className="download"
                              href={'/api/processing?part=' + encodeURIComponent(p.id)}
                            >
                              Download STEP
                            </a>
                            {canRemove && (
                              <button
                                disabled={busy}
                                onClick={() =>
                                  RemovalItem({ kind: 'part', id: p.id, name: p.name })
                                }
                              >
                                Remove
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                {!parts.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
                  .length && (
                  <p>{search ? 'No matching STEP files.' : 'No STEP files uploaded.'}</p>
                )}
              </div>
            </section>
          </>
        )}
        <div className="toast-stack" aria-live="polite" aria-label="Notifications">
          {msg && (
            <div
              className={`toast-banner ${messageError ? 'toast-error' : ''}`}
              role={messageError ? 'alert' : 'status'}
            >
              <div>
                {messageError && <strong>Unable to complete action</strong>}
                <p>{msg}</p>
              </div>
              <button aria-label="Dismiss notification" onClick={() => M('')}>
                ×
              </button>
            </div>
          )}
          {visibleIssues.length > 0 && issuesKey !== dismissedIssues && (
            <div className="toast-banner toast-error" role="alert">
              <div>
                <strong>Check your setup</strong>
                <ul>
                  {visibleIssues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
                {readiness.some((i) => i.area === 'settings') && (
                  <button onClick={() => T(2)}>Open settings</button>
                )}
              </div>
              <button aria-label="Dismiss setup errors" onClick={() => DismissIssues(issuesKey)}>
                ×
              </button>
            </div>
          )}
        </div>
        <footer>
          <span>BeanCAM by Team 1833 · 0.2.0-alpha.1</span>
        </footer>
      </main>
      {viewed && <StepViewer key={viewed.id} part={viewed} close={() => View(null)} unit={unit} />}
    </>
  );
}
