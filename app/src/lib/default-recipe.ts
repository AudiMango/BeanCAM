import type { DatabaseSync } from 'node:sqlite';
import { validateProfiles, type OperationTemplate, type TemplateSource } from './cam-profiles';
import { currentPlateStages, stageStrategies } from './plate-recipe';
import { readProfiles, templateSources } from './profile-store';
import { putSetting, setting } from './store';

export const DEFAULT_RECIPE_ID = 'bean-plate-recipe';
export const DEFAULT_RECIPE_NAME = 'Plate recipe';

/** The plate recipe on one Fusion template: each plate stage uses the template operation with
 * that stage's strategy. Bores and pocket roughing take the first match, pocket wall finishing
 * the first contour and outside contours the last contour. Null when the template lacks a
 * stage's operation. */
export function plateRecipeFor(
  source: TemplateSource,
  radialStock: number | null = null,
): OperationTemplate | null {
  const contours = source.operations.filter((o) => o.strategy === 'contour2d');
  const pick = (stage: (typeof currentPlateStages)[number]) =>
    stage === 'pocket-finishing'
      ? contours[0]
      : stage === 'outside-contours'
        ? contours.length > 1
          ? contours[contours.length - 1]
          : undefined
        : source.operations.find((o) => o.strategy === stageStrategies[stage]);
  const operations = currentPlateStages.map((stage) => ({ stage, op: pick(stage) }));
  if (operations.some((o) => !o.op)) return null;
  return {
    id: DEFAULT_RECIPE_ID,
    name: DEFAULT_RECIPE_NAME,
    base: source.id,
    usePlateRules: true,
    // Wall finishing needs finishing feeds per tool and material; a person turns it on once
    // those are entered. Until then roughing cuts to size.
    pocketFinishing: false,
    radialStock,
    operations: operations.map(({ stage, op }) => ({
      id: `${DEFAULT_RECIPE_ID}-${stage}`,
      stage,
      source: op!.index,
      tool: '',
      overrides: {},
    })),
  };
}

/** The radial stock the template's own adaptive roughing leaves for a finishing pass, in mm, so
 * the recipe keeps the allowance the template was tested with. */
export function templateRoughingStock(xml: string): number | null {
  const at = xml.search(/<template\b[^>]*strategy="adaptive2d"/);
  if (at < 0) return null;
  const body = xml.slice(at, xml.indexOf('</template>', at));
  const value = /<parameter\b[^>]*expression="([\d.]+)\s*(in|mm)"[^>]*name="stockToLeave"/.exec(
    body,
  );
  if (!value) return null;
  const mm = Number(value[1]) * (value[2] === 'in' ? 25.4 : 1);
  return Number.isFinite(mm) && mm > 0 && mm <= 5 ? Math.round(mm * 1000) / 1000 : null;
}

/** A new install has a Fusion template but no cutting recipe, so Fusion would cut every material
 * with the template's own feeds and no program could be safety-checked. When there is no recipe
 * at all, add the plate recipe on the selected template and select it. A recipe someone made or
 * chose is never replaced. Runs inside the caller's transaction. */
export function ensureDefaultRecipe(d: DatabaseSync) {
  const saved = setting(d, 'machine');
  if (!saved) return false;
  const machine = JSON.parse(saved);
  const profiles = readProfiles(d);
  if (!machine.machining?.template || machine.machining.profile || profiles.templates.length)
    return false;
  const sources = templateSources(d);
  const source = sources.find((s) => s.id === machine.machining.template);
  const row = d
    .prepare("SELECT bytes FROM assets WHERE id=? AND kind='template'")
    .get(machine.machining.template) as { bytes: Uint8Array } | undefined;
  const radial = row ? templateRoughingStock(Buffer.from(row.bytes).toString('utf8')) : null;
  // Without the template's own allowance there is no tested value to copy: leave it to a person.
  const recipe = source && radial !== null ? plateRecipeFor(source, radial) : null;
  if (!recipe) return false;
  const next = validateProfiles({ ...profiles, templates: [recipe] }, sources);
  next.revision = profiles.revision + 1;
  putSetting(d, 'cam-profiles', JSON.stringify(next));
  putSetting(
    d,
    'machine',
    JSON.stringify({ ...machine, machining: { ...machine.machining, profile: recipe.id } }),
  );
  return true;
}
