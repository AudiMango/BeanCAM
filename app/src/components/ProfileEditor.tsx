'use client';
import NumberField from './NumberField';
import { newId } from '../lib/new-id';
import { useEffect, useState, type RefObject } from 'react';
import { api } from '../lib/api-client';
import {
  cutterEnabled,
  materialKindLabels,
  materialKinds,
  materialList,
  operationFields,
  with7075From6061,
  type CamProfiles,
  type TemplateSource,
  type ToolProfile,
  type MaterialProfile,
  type OperationTemplate,
} from '../lib/cam-profiles';
import { BEAN_FEEDS_NOTE, withBeanFeeds } from '../lib/bean-feeds';
import { currentPlateStages, stageLabels, stageStrategies } from '../lib/plate-recipe';
import type { ToolCatalog } from './ToolLibraryPanel';
import { isFlatEndMill } from '../lib/tool-library';
const blankFinishing = {
  rpm: null,
  feed: null,
  plunge: null,
  ramp: null,
  stepdown: null,
  stepover: null,
};
/** `saveRef` holds this editor's save while there are unsaved changes (null otherwise); it resolves to an error message, or '' once saved. */
type Props = {
  unit?: 'mm' | 'in';
  initial: CamProfiles;
  sources: TemplateSource[];
  catalogs: ToolCatalog[];
  numbers: Record<string, Record<string, number>>;
  saved: (profiles: CamProfiles) => void;
  saveRef?: RefObject<(() => Promise<string>) | null>;
};
export default function ProfileEditor({
  unit = 'in',
  initial,
  sources,
  catalogs,
  numbers,
  saved,
  saveRef,
}: Props) {
  const [draft, D] = useState(initial),
    [tab, T] = useState('tools'),
    [toolId, TI] = useState(initial.tools[0]?.id || ''),
    [templateId, MT] = useState(initial.templates[0]?.id || ''),
    [dirty, Dirty] = useState(false),
    [busy, B] = useState(false),
    [message, SetMessage] = useState(''),
    [failed, Failed] = useState(false);
  function M(text: string, error = false) {
    SetMessage(text);
    Failed(error);
  }
  useEffect(() => {
    if (!dirty) D(initial);
  }, [initial, dirty]);
  useEffect(() => {
    if (!saveRef) return;
    saveRef.current = dirty ? save : null;
    return () => {
      saveRef.current = null;
    };
  });
  const materials = materialList(draft);
  const tool = draft.tools.find((t) => t.id === toolId) || draft.tools[0],
    template = draft.templates.find((t) => t.id === templateId) || draft.templates[0];
  function change(next: CamProfiles) {
    D(next);
    Dirty(true);
    M('');
  }
  function editTool(update: Partial<ToolProfile>) {
    if (tool)
      change({
        ...draft,
        tools: draft.tools.map((t) => (t.id === tool.id ? { ...t, ...update } : t)),
      });
  }
  function editTemplate(update: Partial<OperationTemplate>) {
    if (template)
      change({
        ...draft,
        templates: draft.templates.map((t) => (t.id === template.id ? { ...t, ...update } : t)),
      });
  }
  function editMaterial(
    tool: string,
    material: MaterialProfile['material'],
    update: Partial<MaterialProfile>,
  ) {
    const existing = draft.materials.find((p) => p.tool === tool && p.material === material);
    const profile = {
      id: existing?.id || newId(),
      tool,
      material,
      rpm: null,
      feed: null,
      plunge: null,
      ramp: null,
      stepdown: null,
      stepover: null,
      coolant: 'disabled' as const,
      // Entering values for a cutter by hand offers it to BeanCAM; untick to keep it out.
      ...(existing ? {} : { enabled: true }),
      ...existing,
      ...update,
    };
    change({
      ...draft,
      materials: [...draft.materials.filter((p) => p.id !== profile.id), profile],
    });
  }
  function importLibrary(catalog: ToolCatalog) {
    const tools = [...draft.tools],
      profiles = [...draft.materials],
      added: string[] = [];
    for (const t of catalog.tools.filter(isFlatEndMill)) {
      const id = catalog.id + ':' + t.id;
      if (tools.some((t) => t.id === id)) continue;
      let number = numbers[catalog.id]?.[t.id] || 1;
      while (tools.some((t) => t.number === number)) number++;
      tools.push({
        id,
        name: t.name,
        number,
        diameter: t.diameter,
        flutes: t.flutes || 1,
        fluteLength: t.fluteLength ?? null,
        overallLength: t.overallLength ?? null,
        shaftDiameter: t.shaftDiameter ?? null,
        bodyLength: t.bodyLength ?? null,
        shoulderLength: t.shoulderLength ?? null,
        gaugeLength: t.gaugeLength ?? null,
      });
      for (const { id: material } of materials) {
        const p = t.presets.find((p) => p.material === material);
        if (p)
          profiles.push({
            id: newId(),
            tool: id,
            material,
            rpm: p.rpm,
            feed: p.feed,
            plunge: p.plunge,
            ramp: p.ramp,
            stepdown: p.stepdown,
            stepover: p.stepover,
            coolant: ['disabled', 'flood', 'mist', 'air'].includes(p.coolant)
              ? (p.coolant as MaterialProfile['coolant'])
              : 'disabled',
          });
      }
      added.push(id);
    }
    change({
      ...draft,
      tools,
      // 7075 starts from the 6061 values only while the shop still lists both materials.
      materials: ['6061', '7075'].every((id) => materials.some((m) => m.id === id))
        ? with7075From6061(profiles, added, newId)
        : profiles,
    });
    TI(tools[0]?.id || '');
    M(
      `${added.length} flat end mill(s) copied. Only explicitly named material presets were imported (7075 uses the 6061 values); missing values stay blank. Under Material profiles, tick the cutters BeanCAM may use for each material.`,
    );
  }
  async function save() {
    B(true);
    M('');
    try {
      const body = await api('/api/profiles', draft);
      D(body.profiles);
      Dirty(false);
      saved(body.profiles);
      M('Profiles saved.');
      return '';
    } catch (e) {
      const text = (e as Error).message;
      M(text, true);
      return text;
    } finally {
      B(false);
    }
  }
  // Tool sizes and feeds stay in mm and mm/min; cutting lengths (`inches`) follow the chosen unit.
  const numeric = (
    label: string,
    value: number | null,
    onChange: (value: number | null) => void,
    optional = true,
    inches = false,
  ) => {
    const convert = inches && unit === 'in',
      displayLabel = convert ? label.replace('(mm)', '(in)') : label;
    return (
      <label key={label}>
        {displayLabel}
        <NumberField
          min="0"
          value={value}
          scale={convert ? 25.4 : 1}
          digits={convert ? 5 : /\(mm\/min\)$/.test(label) ? 1 : 3}
          allowEmpty
          placeholder={optional ? 'Unset' : 'Required'}
          onValue={onChange}
        />
      </label>
    );
  };
  return (
    <section className="profile-editor">
      <div className="section-heading">
        <h2>CAM profiles</h2>
        <span className="badge">{dirty ? 'Unsaved changes' : 'Saved'}</span>
      </div>
      <nav className="profile-tabs" aria-label="Profile sections">
        {[
          ['tools', 'Tools'],
          ['list', 'Materials'],
          ['materials', 'Material profiles'],
          ['templates', 'Operation templates'],
        ].map(([id, label]) => (
          <button key={id} aria-pressed={tab === id} onClick={() => T(id)}>
            {label}
          </button>
        ))}
      </nav>
      <fieldset disabled={busy}>
        {tab === 'tools' && (
          <>
            <div className="profile-actions">
              {catalogs.map((c) => (
                <button key={c.id} onClick={() => importLibrary(c)}>
                  Copy 4 / 5 / 6 mm tools from {c.name}
                </button>
              ))}
              <button
                onClick={() => {
                  const id = newId();
                  let number = 1;
                  while (draft.tools.some((t) => t.number === number)) number++;
                  change({
                    ...draft,
                    tools: [
                      ...draft.tools,
                      {
                        id,
                        name: 'New flat end mill',
                        number,
                        diameter: 4,
                        flutes: 1,
                        fluteLength: null,
                        overallLength: null,
                        shaftDiameter: null,
                        bodyLength: null,
                        shoulderLength: null,
                        gaugeLength: null,
                      },
                    ],
                  });
                  TI(id);
                }}
              >
                Add flat end mill
              </button>
            </div>
          </>
        )}
        {tab !== 'templates' && (
          <>
            <label>
              Tool
              <select value={tool?.id || ''} onChange={(e) => TI(e.target.value)}>
                <option value="" disabled>
                  Select tool
                </option>
                {draft.tools.map((t) => (
                  <option key={t.id} value={t.id}>
                    T{t.number} · {t.diameter} mm · {t.name}
                  </option>
                ))}
              </select>
            </label>
            {!tool && <p>No tools</p>}
          </>
        )}
        {tab === 'tools' && tool && (
          <>
            <div className="profile-grid">
              <label>
                Name
                <input value={tool.name} onChange={(e) => editTool({ name: e.target.value })} />
              </label>
              {numeric('Tool number', tool.number, (n) => editTool({ number: n ?? 0 }), false)}
              {numeric(
                'Diameter (mm)',
                tool.diameter,
                (n) => editTool({ diameter: n ?? 0 }),
                false,
              )}
              {numeric('Flutes', tool.flutes, (n) => editTool({ flutes: n ?? 0 }), false)}
              {numeric('Flute length (mm)', tool.fluteLength, (n) => editTool({ fluteLength: n }))}
              {numeric('Overall length (mm)', tool.overallLength, (n) =>
                editTool({ overallLength: n }),
              )}
              {numeric('Shaft diameter (mm)', tool.shaftDiameter, (n) =>
                editTool({ shaftDiameter: n }),
              )}
              {numeric('Body length (mm)', tool.bodyLength, (n) => editTool({ bodyLength: n }))}
              {numeric('Shoulder length (mm)', tool.shoulderLength, (n) =>
                editTool({ shoulderLength: n }),
              )}
              {numeric('Gauge length (mm)', tool.gaugeLength, (n) => editTool({ gaugeLength: n }))}
            </div>
            <button
              onClick={() => {
                const id = newId();
                let number = 1;
                while (draft.tools.some((t) => t.number === number)) number++;
                change({
                  ...draft,
                  tools: [...draft.tools, { ...tool, id, name: tool.name + ' copy', number }],
                  materials: [
                    ...draft.materials,
                    ...draft.materials
                      .filter((p) => p.tool === tool.id)
                      // One cutter of each diameter per material: the copy starts unticked.
                      .map((p) => ({ ...p, id: newId(), tool: id, enabled: false })),
                  ],
                });
                TI(id);
              }}
            >
              Duplicate tool and material profiles
            </button>
          </>
        )}
        {tab === 'list' && (
          <div className="material-profiles">
            {materials.map((m, index) => {
              const set = (update: Partial<(typeof materials)[number]>) =>
                change({
                  ...draft,
                  materialList: materials.map((v, i) => (i === index ? { ...v, ...update } : v)),
                });
              return (
                <div className="material-profile" key={m.id}>
                  <div className="profile-grid">
                    <label>
                      Name
                      <input
                        value={m.name}
                        maxLength={60}
                        onChange={(e) => set({ name: e.target.value })}
                      />
                    </label>
                    <label>
                      Type
                      <select
                        value={m.kind}
                        title="Metals mix cutters in one job. Plastics, wood and composites use one cutter for the whole job"
                        onChange={(e) =>
                          set({ kind: e.target.value as (typeof materialKinds)[number] })
                        }
                      >
                        {materialKinds.map((k) => (
                          <option key={k} value={k}>
                            {materialKindLabels[k]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <button
                    disabled={materials.length < 2}
                    title="Also removes this material's cutting values"
                    onClick={() =>
                      change({
                        ...draft,
                        materialList: materials.filter((v) => v.id !== m.id),
                        materials: draft.materials.filter((p) => p.material !== m.id),
                        templates: draft.templates.map((t) => ({
                          ...t,
                          operations: t.operations.map((o) => {
                            if (!o.materialStepdowns || !(m.id in o.materialStepdowns)) return o;
                            const rest = { ...o.materialStepdowns };
                            delete rest[m.id];
                            return { ...o, materialStepdowns: rest };
                          }),
                        })),
                      })
                    }
                  >
                    Remove material
                  </button>
                </div>
              );
            })}
            <button
              disabled={materials.length >= 40}
              onClick={() =>
                change({
                  ...draft,
                  materialList: [
                    ...materials,
                    { id: newId(), name: 'New material', kind: 'metal' },
                  ],
                })
              }
            >
              Add material
            </button>
          </div>
        )}
        {tab === 'materials' && tool && (
          <button
            title={BEAN_FEEDS_NOTE}
            onClick={() => {
              const result = withBeanFeeds(draft, newId);
              if (result.changed) change(result.profiles);
              M(
                [
                  result.changed
                    ? `${result.changed} material profile(s) set to Team 1833 values. Check them for your machine, then save.`
                    : result.skipped.length
                      ? ''
                      : 'Team 1833 values apply to single-flute 4, 5 and 6 mm tools. Add one first, or these values are already set.',
                  result.skipped.length
                    ? `Left unchanged (not single-flute): ${result.skipped.join(', ')}.`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' '),
              );
            }}
          >
            Use Team 1833 feeds and speeds
          </button>
        )}
        {tab === 'materials' && tool && (
          <div className="material-profiles">
            {materials.map(({ id: material, name }) => {
              const p = draft.materials.find((p) => p.tool === tool.id && p.material === material),
                edit = (update: Partial<MaterialProfile>) =>
                  editMaterial(tool.id, material, update);
              return (
                <div className="material-profile" key={material}>
                  <h3>{name}</h3>
                  <label
                    className="checkbox-label"
                    title="BeanCAM chooses among the ticked cutters by size: the smallest bores holes, the largest that fits does the rest"
                  >
                    <input
                      type="checkbox"
                      checked={!!p && cutterEnabled(p, tool)}
                      onChange={(e) => edit({ enabled: e.target.checked })}
                    />
                    Use this cutter for {name}
                  </label>
                  <div className="profile-grid">
                    {(
                      [
                        ['rpm', 'Spindle speed (RPM)'],
                        ['feed', 'Cutting feed (mm/min)'],
                        ['plunge', 'Plunge feed (mm/min)'],
                        ['ramp', 'Ramp feed (mm/min)'],
                        ['stepdown', 'Stepdown (mm)'],
                        ['stepover', 'Stepover (mm)'],
                      ] as const
                    ).map(([key, label]) =>
                      numeric(
                        label,
                        p?.[key] ?? null,
                        (n) => edit({ [key]: n }),
                        true,
                        key === 'stepdown' || key === 'stepover',
                      ),
                    )}
                    <label>
                      Coolant
                      <select
                        value={p?.coolant || 'disabled'}
                        onChange={(e) =>
                          edit({ coolant: e.target.value as MaterialProfile['coolant'] })
                        }
                      >
                        {['disabled', 'air', 'mist', 'flood'].map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <details>
                    <summary>Pocket wall finishing settings</summary>
                    <div className="profile-grid">
                      {(
                        [
                          ['rpm', 'Finishing spindle speed (RPM)'],
                          ['feed', 'Finishing cutting feed (mm/min)'],
                          ['plunge', 'Finishing plunge feed (mm/min)'],
                          ['ramp', 'Finishing ramp feed (mm/min)'],
                          ['stepdown', 'Finishing stepdown (mm)'],
                          ['stepover', 'Finishing stepover (mm)'],
                        ] as const
                      ).map(([key, label]) =>
                        numeric(
                          label,
                          p?.finishing?.[key] ?? null,
                          (n) =>
                            edit({ finishing: { ...blankFinishing, ...p?.finishing, [key]: n } }),
                          true,
                          key === 'stepdown' || key === 'stepover',
                        ),
                      )}
                    </div>
                  </details>
                </div>
              );
            })}
          </div>
        )}
        {tab === 'templates' && (
          <>
            <button
              onClick={() => {
                const id = newId();
                change({
                  ...draft,
                  templates: [
                    ...draft.templates,
                    {
                      id,
                      name: 'Plate operations',
                      base: sources[0]?.id || '',
                      usePlateRules: true,
                      radialStock: null,
                      operations: currentPlateStages.map((stage) => ({
                        id: newId(),
                        stage,
                        source: -1,
                        tool: '',
                        overrides: {},
                      })),
                    },
                  ],
                });
                MT(id);
              }}
            >
              Add plate recipe
            </button>
            <button
              disabled={!sources.length}
              onClick={() => {
                const id = newId();
                change({
                  ...draft,
                  templates: [
                    ...draft.templates,
                    { id, name: 'New operation template', base: sources[0].id, operations: [] },
                  ],
                });
                MT(id);
              }}
            >
              Add operation template
            </button>
            {!sources.length && <p>Upload a base Fusion template first.</p>}
            <label>
              Operation template
              <select value={template?.id || ''} onChange={(e) => MT(e.target.value)}>
                <option value="" disabled>
                  Select template
                </option>
                {draft.templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
            {template && (
              <>
                <label>
                  Template name
                  <input
                    value={template.name}
                    onChange={(e) => editTemplate({ name: e.target.value })}
                  />
                </label>
                <label>
                  Base Fusion template
                  <select
                    value={template.base}
                    onChange={(e) =>
                      editTemplate({
                        base: e.target.value,
                        operations: template.usePlateRules
                          ? template.operations.map((o) => ({
                              ...o,
                              source: -1,
                              materialStepdowns: undefined,
                              overrides: {},
                            }))
                          : [],
                      })
                    }
                  >
                    <option value="">Select a base Fusion template</option>
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                {template.usePlateRules && (
                  <>
                    <label
                      className="profile-toggle"
                      title="Pockets, through-pockets and internal cutouts"
                    >
                      <input
                        type="checkbox"
                        checked={template.pocketFinishing !== false}
                        onChange={(e) => editTemplate({ pocketFinishing: e.target.checked })}
                      />{' '}
                      Finishing pass for pockets
                    </label>
                    {template.pocketFinishing !== false ? (
                      <>
                        {numeric(
                          'Pocket roughing radial stock to leave (mm)',
                          template.radialStock ?? null,
                          (n) => editTemplate({ radialStock: n }),
                          true,
                          true,
                        )}
                      </>
                    ) : null}
                  </>
                )}
                {template.operations
                  .filter((op) => !template.usePlateRules || op.stage !== 'internal-contours')
                  .map((op, index) => {
                    const source = sources.find((s) => s.id === template.base),
                      base = source?.operations.find((s) => s.index === op.source);
                    const edit = (update: Partial<typeof op>) =>
                      editTemplate({
                        operations: template.operations.map((o) =>
                          o.id === op.id ? { ...o, ...update } : o,
                        ),
                      });
                    return (
                      <div className="material-profile" key={op.id}>
                        <h3>{op.stage ? stageLabels[op.stage] : `Operation ${index + 1}`}</h3>
                        {template.usePlateRules &&
                          template.pocketFinishing === false &&
                          ['pocket-finishing', 'internal-contours'].includes(op.stage || '') && (
                            <p>Disabled</p>
                          )}
                        {template.usePlateRules && (
                          <label>
                            Stage
                            <select
                              value={op.stage}
                              onChange={(e) =>
                                edit({
                                  stage: e.target.value as typeof op.stage,
                                  source: -1,
                                  materialStepdowns: undefined,
                                  overrides: {},
                                })
                              }
                            >
                              {currentPlateStages.map((stage) => (
                                <option key={stage} value={stage}>
                                  {stageLabels[stage]}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        <label>
                          Source operation
                          <select
                            value={op.source}
                            onChange={(e) =>
                              edit({
                                source: +e.target.value,
                                materialStepdowns: undefined,
                                overrides: {},
                              })
                            }
                          >
                            <option value={-1}>Select matching Fusion source operation</option>
                            {source?.operations
                              .filter((o) =>
                                template.usePlateRules
                                  ? o.strategy === stageStrategies[op.stage!]
                                  : ['contour2d', 'bore', 'adaptive2d'].includes(o.strategy),
                              )
                              .map((o) => (
                                <option key={o.index} value={o.index}>
                                  {o.name} · {o.strategy}
                                </option>
                              ))}
                          </select>
                        </label>
                        {!template.usePlateRules && (
                          <label>
                            Assigned tool
                            <select
                              value={op.tool}
                              onChange={(e) => edit({ tool: e.target.value })}
                            >
                              {draft.tools.map((t) => (
                                <option key={t.id} value={t.id}>
                                  T{t.number} · {t.diameter} mm · {t.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        <div className="profile-grid">
                          {(Object.keys(operationFields) as (keyof typeof operationFields)[])
                            .filter(
                              (key) =>
                                base?.parameters.includes(key) &&
                                !(
                                  template.usePlateRules &&
                                  ['pocket-roughing', 'pocket-finishing'].includes(op.stage!) &&
                                  key === 'stockToLeave'
                                ),
                            )
                            .map((key) =>
                              numeric(
                                operationFields[key],
                                op.overrides[key] ?? null,
                                (n) => {
                                  const overrides = { ...op.overrides };
                                  if (n === null) delete overrides[key];
                                  else overrides[key] = n;
                                  edit({ overrides });
                                },
                                true,
                                true,
                              ),
                            )}
                          {op.stage === 'pocket-roughing' &&
                            base?.parameters.includes('maximumStepdown') &&
                            materials.map(({ id: material, name }) =>
                              numeric(
                                `${name} maximum stepdown (mm)`,
                                op.materialStepdowns?.[material] ?? null,
                                (n) => {
                                  const next = { ...op.materialStepdowns };
                                  if (n === null) delete next[material];
                                  else next[material] = n;
                                  edit({ materialStepdowns: next });
                                },
                                true,
                                true,
                              ),
                            )}
                        </div>
                        <div className="profile-actions">
                          {!template.usePlateRules && (
                            <>
                              <button
                                disabled={index === 0}
                                onClick={() => {
                                  const ops = [...template.operations];
                                  [ops[index - 1], ops[index]] = [ops[index], ops[index - 1]];
                                  editTemplate({ operations: ops });
                                }}
                              >
                                Move up
                              </button>
                              <button
                                disabled={index === template.operations.length - 1}
                                onClick={() => {
                                  const ops = [...template.operations];
                                  [ops[index + 1], ops[index]] = [ops[index], ops[index + 1]];
                                  editTemplate({ operations: ops });
                                }}
                              >
                                Move down
                              </button>
                            </>
                          )}
                          <button
                            onClick={() =>
                              editTemplate({
                                operations: template.operations.filter((o) => o.id !== op.id),
                              })
                            }
                          >
                            Remove operation
                          </button>
                        </div>
                      </div>
                    );
                  })}
                <button
                  disabled={
                    (template.usePlateRules &&
                      currentPlateStages.every((stage) =>
                        template.operations.some((o) => o.stage === stage),
                      )) ||
                    !draft.tools.length ||
                    !sources
                      .find((s) => s.id === template.base)
                      ?.operations.some((o) =>
                        ['contour2d', 'bore', 'adaptive2d'].includes(o.strategy),
                      )
                  }
                  onClick={() => {
                    const source = sources
                      .find((s) => s.id === template.base)!
                      .operations.find((o) =>
                        ['contour2d', 'bore', 'adaptive2d'].includes(o.strategy),
                      )!;
                    editTemplate({
                      operations: [
                        ...template.operations,
                        {
                          id: newId(),
                          source: source.index,
                          tool: draft.tools[0].id,
                          ...(template.usePlateRules
                            ? {
                                stage: currentPlateStages.find(
                                  (stage) => !template.operations.some((o) => o.stage === stage),
                                )!,
                                source: -1,
                              }
                            : {}),
                          overrides: {},
                        },
                      ],
                    });
                  }}
                >
                  Add operation
                </button>
                <button
                  onClick={() => {
                    const id = newId();
                    change({
                      ...draft,
                      templates: [
                        ...draft.templates,
                        {
                          ...template,
                          id,
                          name: template.name + ' copy',
                          operations: template.operations.map((o) => ({
                            ...o,
                            id: newId(),
                            overrides: { ...o.overrides },
                          })),
                        },
                      ],
                    });
                    MT(id);
                  }}
                >
                  Duplicate template
                </button>
              </>
            )}
          </>
        )}
      </fieldset>
      <div className="profile-actions">
        <button disabled={busy || !dirty} onClick={save}>
          {busy ? 'Saving…' : 'Save profiles'}
        </button>
        <button
          disabled={busy}
          onClick={async () => {
            try {
              const body = await api('/api/profiles');
              D(body.profiles);
              Dirty(false);
              saved(body.profiles);
              M('Saved profiles reloaded.');
            } catch (e) {
              M((e as Error).message, true);
            }
          }}
        >
          Reload saved profiles
        </button>
      </div>
      <p role="status" className={failed ? 'notice error' : undefined}>
        {message}
      </p>
    </section>
  );
}
