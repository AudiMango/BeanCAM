import {
  plateRecipe,
  plateStages,
  stageStrategies,
  preferredDiameters,
  type PlateStage,
} from './plate-recipe';
import { DEFAULT_CUTTER_STRATEGY, type Stock, type CutterStrategy } from './model';
export const materials = ['polycarbonate', '6061', '7075'] as const;
export type Material = (typeof materials)[number];
export type ToolProfile = {
  id: string;
  name: string;
  number: number;
  diameter: number;
  flutes: number;
  fluteLength: number | null;
  overallLength: number | null;
  shaftDiameter: number | null;
  bodyLength: number | null;
  shoulderLength: number | null;
  gaugeLength: number | null;
};
export type FinishingProfile = {
  rpm: number | null;
  feed: number | null;
  plunge: number | null;
  ramp: number | null;
  stepdown: number | null;
  stepover: number | null;
};
export type MaterialProfile = {
  id: string;
  tool: string;
  material: Material;
  rpm: number | null;
  feed: number | null;
  plunge: number | null;
  ramp: number | null;
  stepdown: number | null;
  stepover: number | null;
  coolant: 'disabled' | 'flood' | 'mist' | 'air';
  finishing?: FinishingProfile;
};
export const operationFields = {
  stockToLeave: 'Radial stock to leave (mm)',
  verticalStockToLeave: 'Axial stock to leave (mm)',
  maximumStepdown: 'Maximum stepdown (mm)',
  maximumStepover: 'Maximum stepover (mm)',
} as const;
export type OperationProfile = {
  id: string;
  source: number;
  tool: string;
  stage?: PlateStage;
  materialStepdowns?: Partial<Record<Material, number>>;
  overrides: Partial<Record<keyof typeof operationFields, number>>;
};
export type OperationTemplate = {
  id: string;
  name: string;
  base: string;
  usePlateRules?: boolean;
  pocketFinishing?: boolean;
  radialStock?: number | null;
  operations: OperationProfile[];
};
export type CamProfiles = {
  revision: number;
  tools: ToolProfile[];
  materials: MaterialProfile[];
  templates: OperationTemplate[];
};
export type TemplateSource = {
  id: string;
  name: string;
  operations: { index: number; name: string; strategy: string; parameters: string[] }[];
};
export const emptyProfiles: CamProfiles = { revision: 0, tools: [], materials: [], templates: [] };
/** The team tool library has no 7075 presets. Team direction (2026-11-05): cut 7075 with the
 * same values as 6061. Adds a copy of each listed tool's 6061 profile as 7075 when that tool has
 * no 7075 profile; an existing 7075 profile is never replaced. Pure: returns a new list. */
export function with7075From6061(
  profiles: MaterialProfile[],
  tools: string[],
  id: () => string,
): MaterialProfile[] {
  const next = [...profiles];
  for (const tool of tools) {
    const source = profiles.find((p) => p.tool === tool && p.material === '6061');
    if (!source || profiles.some((p) => p.tool === tool && p.material === '7075')) continue;
    next.push({
      ...structuredClone(source),
      id: id(),
      material: '7075',
    });
  }
  return next;
}
export function materialKey(name: string): Material | null {
  return /7075/.test(name)
    ? '7075'
    : /6061/.test(name)
      ? '6061'
      : /polycarbonate/i.test(name)
        ? 'polycarbonate'
        : null;
}
export function profileClearance(
  stock: Stock,
  config: CamProfiles,
  id: string,
  resolved?: ReturnType<typeof resolveProfile>,
): Stock {
  const template = config.templates.find((t) => t.id === id);
  if (!template) return stock;
  const existing = stock.operations || [];
  const operations = template.operations
    .filter(
      (op) =>
        !(
          template.usePlateRules &&
          (op.stage === 'internal-contours' ||
            (template.pocketFinishing === false && op.stage === 'pocket-finishing'))
        ),
    )
    .flatMap((op) => {
      const diameters = template.usePlateRules
        ? preferredDiameters(
            materialKey(stock.material) || '',
            op.stage || 'internal-contours',
            stock.cutterStrategy || DEFAULT_CUTTER_STRATEGY,
          )
        : [];
      // Job planning already resolved the material's eligible cutters. Its first
      // choice is the largest still offered to Fusion (5/4 mm or 4 mm-only PC),
      // not merely a physical tool that happens to exist in the shared library.
      const tool =
        resolved?.operations.find((o) => o.id === op.id)?.tool ||
        (template.usePlateRules
          ? config.tools.find((t) => Math.abs(t.diameter - diameters[0]) < 0.01)
          : config.tools.find((t) => t.id === op.tool));
      if (!tool) return [];
      const name = 'App operation: ' + op.id;
      const previous = existing.find((o) => o.name === name);
      return [
        {
          name,
          diameter: tool.diameter,
          radialAllowance:
            template.usePlateRules &&
            template.pocketFinishing === false &&
            op.stage === 'pocket-roughing'
              ? 0
              : Math.max(
                  previous?.radialAllowance || 0,
                  op.overrides.stockToLeave || 0,
                  op.stage === 'pocket-roughing' ? template.radialStock || 0 : 0,
                ),
          leadReach: previous?.leadReach || 0,
          external: true,
        },
      ];
    });
  return {
    ...stock,
    operations: [...existing.filter((o) => !o.name.startsWith('App operation: ')), ...operations],
  };
}
function label(v: unknown) {
  if (typeof v !== 'string' || !v.trim() || v.length > 150)
    throw Error('Enter a name or identifier under 150 characters');
}
function number(v: unknown, min: number, max: number, nullable = false) {
  if (nullable && v === null) return;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
    throw Error(`Enter a number between ${min} and ${max}`);
}
export function validateProfiles(input: CamProfiles, sources: TemplateSource[]): CamProfiles {
  if (!input || !Number.isInteger(input.revision) || input.revision < 0)
    throw Error('Invalid profile revision');
  for (const key of ['tools', 'materials', 'templates'] as const) {
    if (!Array.isArray(input[key]) || input[key].length > 300) throw Error('Too many profiles');
    const ids = new Set();
    for (const item of input[key]) {
      label(item.id);
      if (ids.has(item.id)) throw Error('Duplicate profile identifier');
      ids.add(item.id);
    }
  }
  const numbers = new Set();
  for (const t of input.tools) {
    label(t.name);
    number(t.number, 1, 999);
    number(t.flutes, 1, 20);
    if (!Number.isInteger(t.number) || !Number.isInteger(t.flutes) || numbers.has(t.number))
      throw Error('Tools need unique whole tool numbers and whole flute counts');
    numbers.add(t.number);
    number(t.diameter, 0.01, 100);
    for (const key of [
      'fluteLength',
      'overallLength',
      'shaftDiameter',
      'bodyLength',
      'shoulderLength',
      'gaugeLength',
    ] as const)
      number(t[key], 0.01, 1000, true);
    if (t.fluteLength !== null && t.overallLength !== null && t.fluteLength > t.overallLength)
      throw Error('Flute length cannot exceed overall length');
  }
  const pairs = new Set();
  for (const p of input.materials) {
    if (!input.tools.some((t) => t.id === p.tool) || !materials.includes(p.material))
      throw Error('Select a tool and material');
    const pair = p.tool + ':' + p.material;
    if (pairs.has(pair)) throw Error('Only one profile per tool and material');
    pairs.add(pair);
    for (const key of ['rpm', 'feed', 'plunge', 'ramp', 'stepdown', 'stepover'] as const)
      number(p[key], 0.001, key === 'rpm' ? 100000 : 100000, true);
    if (p.finishing) {
      for (const key of ['rpm', 'feed', 'plunge', 'ramp', 'stepdown', 'stepover'] as const)
        number(p.finishing[key], 0.001, 100000, true);
    }
    if (!['disabled', 'flood', 'mist', 'air'].includes(p.coolant)) throw Error('Select coolant');
  }
  for (const t of input.templates) {
    label(t.name);
    if (t.pocketFinishing !== undefined && typeof t.pocketFinishing !== 'boolean')
      throw Error('Pocket finishing must be enabled or disabled');
    const source = sources.find((s) => s.id === t.base);
    if (!source && !(t.usePlateRules && t.base === ''))
      throw Error('Choose a base Fusion template');
    if (t.radialStock !== undefined) number(t.radialStock, 0, 100, true);
    if (!Array.isArray(t.operations) || t.operations.length > 100)
      throw Error('Invalid operation list');
    const ids = new Set();
    for (const op of t.operations) {
      label(op.id);
      if (ids.has(op.id)) throw Error('Duplicate operation identifier');
      ids.add(op.id);
      const base = source?.operations.find((s) => s.index === op.source);
      if (t.usePlateRules) {
        if (!plateStages.includes(op.stage!)) throw Error('Choose an operation stage');
        if (op.source !== -1 && (!base || base.strategy !== stageStrategies[op.stage!]))
          throw Error('Source strategy does not match operation stage');
      }
      if (
        (!base && !(t.usePlateRules && op.source === -1)) ||
        (!t.usePlateRules && !input.tools.some((tool) => tool.id === op.tool))
      )
        throw Error('Select a source operation and tool');
      if (op.materialStepdowns !== undefined) {
        if (
          op.stage !== 'pocket-roughing' ||
          !base?.parameters.includes('maximumStepdown') ||
          !op.materialStepdowns ||
          typeof op.materialStepdowns !== 'object' ||
          Array.isArray(op.materialStepdowns)
        )
          throw Error('Material stepdowns require a mapped pocket roughing operation');
        for (const [material, depth] of Object.entries(op.materialStepdowns)) {
          if (!materials.includes(material as Material))
            throw Error('Unsupported stepdown material');
          number(depth, 0.001, 1000);
        }
      }
      if (!op.overrides || typeof op.overrides !== 'object')
        throw Error('Invalid operation settings');
      for (const [key, value] of Object.entries(op.overrides)) {
        if (!(key in operationFields) || !base?.parameters.includes(key))
          throw Error(`Unsupported operation setting: ${key}`);
        number(value, 0, 1000);
        if (key.startsWith('maximum') && value === 0)
          throw Error('Cutting depth and width must be greater than zero');
      }
    }
  }
  // Return only supported fields; ignore arbitrary submitted properties.
  return {
    revision: input.revision,
    tools: input.tools.map((t) => ({
      id: t.id,
      name: t.name,
      number: t.number,
      diameter: t.diameter,
      flutes: t.flutes,
      fluteLength: t.fluteLength,
      overallLength: t.overallLength,
      shaftDiameter: t.shaftDiameter,
      bodyLength: t.bodyLength,
      shoulderLength: t.shoulderLength,
      gaugeLength: t.gaugeLength,
    })),
    materials: input.materials.map((p) => ({
      id: p.id,
      tool: p.tool,
      material: p.material,
      rpm: p.rpm,
      feed: p.feed,
      plunge: p.plunge,
      ramp: p.ramp,
      stepdown: p.stepdown,
      stepover: p.stepover,
      coolant: p.coolant,
      ...(p.finishing ? { finishing: { ...p.finishing } } : {}),
    })),
    templates: input.templates.map((t) => ({
      id: t.id,
      name: t.name,
      base: t.base,
      ...(t.usePlateRules
        ? {
            usePlateRules: true,
            pocketFinishing: t.pocketFinishing !== false,
            radialStock: t.radialStock ?? null,
          }
        : {}),
      operations: t.operations.map((o) => ({
        id: o.id,
        source: o.source,
        tool: o.tool,
        ...(o.stage ? { stage: o.stage } : {}),
        ...(o.materialStepdowns ? { materialStepdowns: { ...o.materialStepdowns } } : {}),
        overrides: { ...o.overrides },
      })),
    })),
  };
}
export function resolveProfile(
  config: CamProfiles,
  id: string,
  material: string,
  sources: TemplateSource[],
  cutterStrategy: CutterStrategy = DEFAULT_CUTTER_STRATEGY,
  onePathManufacturing = false,
) {
  if (!['minimise-tool-changes', 'maximum-diameter'].includes(cutterStrategy))
    throw Error('Invalid cutter strategy');
  const template = config.templates.find((t) => t.id === id);
  if (!template) throw Error('Saved operation template no longer exists');
  const key = materialKey(material);
  if (!key) throw Error('Choose Polycarbonate, 6061 or 7075 for this operation template');
  const source = sources.find((s) => s.id === template.base);
  if (!source) throw Error('Select a base Fusion template for this recipe');
  if (!template.operations.length) throw Error('Add at least one operation to the template');
  if (template.usePlateRules && !template.operations.some((o) => o.stage === 'bores'))
    throw Error('A bore stage is required before installing screw workholding');
  const active = template.operations.filter(
    (op) =>
      !(
        template.usePlateRules &&
        (op.stage === 'internal-contours' ||
          (template.pocketFinishing === false && op.stage === 'pocket-finishing'))
      ),
  );
  if (
    template.usePlateRules &&
    template.pocketFinishing !== false &&
    active.some((o) => o.stage === 'pocket-roughing') &&
    !active.some((o) => o.stage === 'pocket-finishing')
  )
    throw Error('Add a pocket finishing stage or turn off Finishing pass for pockets');
  if (template.usePlateRules) {
    if (new Set(active.map((o) => o.stage)).size !== active.length)
      throw Error('Use one source operation per BEAN recipe stage');
    for (const stage of ['pocket-roughing', 'outside-contours'])
      if (!active.some((o) => o.stage === stage))
        throw Error('Add the required ' + stage + ' stage for automatic geometry recognition');
  }
  const ordered = template.usePlateRules
    ? [...active].sort((a, b) => plateStages.indexOf(a.stage!) - plateStages.indexOf(b.stage!))
    : active;
  const resolveTool = (tool: ToolProfile | undefined, stage: PlateStage | undefined) => {
    if (!tool) throw Error('Add the required 4, 5 and 6 mm tool profiles');
    const profile = config.materials.find((p) => p.tool === tool.id && p.material === key);
    if (!profile) throw Error(`Add a ${key} material profile for ${tool.name}`);
    const cutting = stage === 'pocket-finishing' ? profile.finishing : profile;
    if (
      !cutting ||
      Object.values({
        rpm: cutting.rpm,
        feed: cutting.feed,
        plunge: cutting.plunge,
        ramp: cutting.ramp,
        stepdown: cutting.stepdown,
        stepover: cutting.stepover,
        fluteLength: tool.fluteLength,
        overallLength: tool.overallLength,
        shaftDiameter: tool.shaftDiameter,
        bodyLength: tool.bodyLength,
        shoulderLength: tool.shoulderLength,
        gaugeLength: tool.gaugeLength,
      }).some((v) => v == null)
    )
      throw Error(
        `Complete ${stage === 'pocket-finishing' ? 'pocket finishing settings' : 'cutting values and tool geometry'} for ${tool.name} / ${key}`,
      );
    if (cutting.stepover! > tool.diameter) throw Error(`Stepover exceeds ${tool.name}'s diameter`);
    const resolved = { ...profile, ...cutting };
    return { tool: { ...tool }, profile: resolved };
  };
  const singleTool =
    template.usePlateRules && key === 'polycarbonate' && cutterStrategy === 'maximum-diameter';
  // An optional 5 mm profile must be complete for every active stage. Existing
  // 4 mm-only configurations remain usable; never invent cutting values.
  let singleDiameters = [4];
  if (singleTool) {
    const five = config.tools.find((t) => Math.abs(t.diameter - 5) < 0.01);
    if (five) {
      try {
        for (const op of ordered) resolveTool(five, op.stage);
        singleDiameters = [5, 4];
      } catch {
        // The approved 4 mm profiles are still required and checked below.
      }
    }
  }
  const operations = ordered.map((op) => {
    const base = source.operations.find((s) => s.index === op.source);
    if (!base) throw Error('Map every recipe stage to a matching base Fusion operation');
    const strategy = base.strategy;
    if (strategy === 'pocket_new')
      throw Error('2D Pocket is not used. Select 2D Adaptive Clearing for pocket roughing');
    if (!['contour2d', 'bore', 'adaptive2d'].includes(strategy))
      throw Error(`App tool overrides do not support ${strategy}`);
    const overrides = { ...op.overrides };
    if (op.stage === 'pocket-roughing' && op.materialStepdowns?.[key] !== undefined)
      overrides.maximumStepdown = op.materialStepdowns[key];
    if (template.usePlateRules && op.stage === 'pocket-roughing') {
      if (
        template.pocketFinishing !== false &&
        (template.radialStock == null || template.radialStock <= 0)
      )
        throw Error('Set the pocket roughing radial stock allowance');
      if (!base.parameters.includes('stockToLeave'))
        throw Error('Adaptive source must support radial stock to leave');
      overrides.stockToLeave = template.pocketFinishing === false ? 0 : template.radialStock!;
      if (!base.parameters.includes('verticalStockToLeave'))
        throw Error('Adaptive source must support axial stock to leave');
      overrides.verticalStockToLeave = 0;
    }
    // Bored holes are cut to size (team direction, 2026-11-05).
    if (template.usePlateRules && op.stage === 'bores' && base.parameters.includes('stockToLeave'))
      overrides.stockToLeave = 0;
    if (
      template.usePlateRules &&
      ['pocket-finishing', 'internal-contours', 'outside-contours'].includes(op.stage!)
    ) {
      if (!base.parameters.includes('stockToLeave'))
        throw Error('Finishing contour source must support stock to leave');
      overrides.stockToLeave = 0;
    }
    const diameters = singleTool
      ? singleDiameters
      : template.usePlateRules
        ? preferredDiameters(key, op.stage!, cutterStrategy)
        : [];
    const candidates = template.usePlateRules
      ? diameters.map((d) =>
          resolveTool(
            config.tools.find((t) => Math.abs(t.diameter - d) < 0.01),
            op.stage,
          ),
        )
      : [
          resolveTool(
            config.tools.find((t) => t.id === op.tool),
            undefined,
          ),
        ];
    return {
      ...op,
      strategy,
      ...candidates[0],
      ...(template.usePlateRules ? { candidates } : {}),
      overrides,
    };
  });
  if (
    onePathManufacturing &&
    (!template.usePlateRules ||
      (!singleTool &&
        new Set(operations.flatMap((o) => (o.candidates || [o]).map((c) => c.tool.number))).size !==
          1))
  )
    throw Error('One path manufacturing requires one cutter throughout a mapped BEAN recipe');
  return {
    revision: config.revision,
    id: template.id,
    name: template.name,
    base: template.base,
    material: key,
    ...(template.usePlateRules
      ? {
          recipe: plateRecipe,
          cutterStrategy,
          geometrySelection: 'plate-brep-v1',
          boreMaxDiameter: 7.5,
          pocketFinishing: template.pocketFinishing !== false,
          featureFit: 'fusion-planar-offset-v1',
          entryFit: 'minimum-helix-v1',
          entryFallback: '4mm-quarter-helix-v1',
          ...(singleTool ? { singleTool: 'polycarbonate-5-or-4-v1' } : {}),
        }
      : {}),
    output: {
      split: 'operation-and-tool',
      ...(onePathManufacturing ? { combined: 'same-tool-pauses-v1' } : {}),
    },
    operations,
  };
}
