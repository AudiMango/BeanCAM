import { defaultMaterials, type CamProfiles, type MaterialProfile } from './cam-profiles';

/** FRC Team 1833 (BEAN) starting feeds and speeds: an optional preset, never applied on its own.
 * They are the team's shop values for single-flute carbide 4, 5 and 6 mm flat end mills on a
 * Sienci AltMill, cutting dry. They are starting values for that setup, not a recommendation
 * for another machine, cutter or spindle, and not a physical-cut certification.
 * Speeds are rpm, feeds mm/min, stepdown and stepover mm. */
type Diameter = 4 | 5 | 6;
type Cutting = Pick<
  MaterialProfile,
  'rpm' | 'feed' | 'plunge' | 'ramp' | 'stepdown' | 'stepover' | 'coolant'
>;
const fields = ['rpm', 'feed', 'plunge', 'ramp', 'stepdown', 'stepover', 'coolant'] as const;
const values = (
  rpm: number,
  feed: number,
  plunge: number,
  ramp: number,
  stepdown: number,
  stepover: number,
): Cutting => ({ rpm, feed, plunge, ramp, stepdown, stepover, coolant: 'disabled' });

const aluminum: Record<Diameter, Cutting> = {
  4: values(24000, 635, 127, 381, 3.429, 1.25),
  5: values(20000, 889, 254, 635, 3.429, 1.25),
  6: values(18000, 1016, 381, 825.5, 3.429, 1.8),
};
export const beanFeeds: Record<'6061' | '7075' | 'polycarbonate', Record<Diameter, Cutting>> = {
  '6061': aluminum,
  '7075': aluminum,
  polycarbonate: {
    4: values(14000, 1900, 381, 1270, 3, 1.2),
    5: values(14000, 2100, 350, 1000, 3, 1.5),
    6: values(14000, 2400, 381, 1000, 3, 1.8),
  },
};
export const BEAN_FEEDS_NOTE =
  'FRC Team 1833 starting values for single-flute carbide 4, 5 and 6 mm cutters on a Sienci AltMill, cutting dry. Check them against your own machine and cutters before cutting.';

const diameterOf = (d: number) => ([4, 5, 6] as const).find((v) => Math.abs(v - d) < 0.01);

/** Sets the Team 1833 values on every single-flute 4, 5 or 6 mm tool, for 6061, 7075 and
 * polycarbonate: existing profiles keep their id and finishing values and get the preset's
 * cutting values; missing ones are added. Other tools and materials are untouched.
 * Pure: returns new profiles, how many material profiles changed, and the tools left out
 * because they are not single-flute. */
export function withBeanFeeds(profiles: CamProfiles, newId: () => string) {
  let materials = [...profiles.materials],
    changed = 0;
  const skipped: string[] = [];
  const known = new Set((profiles.materialList || defaultMaterials).map((m) => m.id));
  for (const tool of profiles.tools) {
    const diameter = diameterOf(tool.diameter);
    if (!diameter) continue;
    if (tool.flutes !== 1) {
      skipped.push(tool.name);
      continue;
    }
    for (const material of ['6061', '7075', 'polycarbonate'] as const) {
      if (!known.has(material)) continue;
      const target = beanFeeds[material][diameter];
      const existing = materials.find((p) => p.tool === tool.id && p.material === material);
      if (!existing) {
        // Team 1833 cuts polycarbonate with its 4 or 5 mm cutter; its 6 mm values are reference.
        const enabled = !(material === 'polycarbonate' && diameter === 6);
        materials.push({ id: newId(), tool: tool.id, material, ...target, enabled });
        changed++;
      } else if (!fields.every((key) => existing[key] === target[key])) {
        materials = materials.map((p) => (p === existing ? { ...p, ...target } : p));
        changed++;
      }
    }
  }
  return { profiles: changed ? { ...profiles, materials } : profiles, changed, skipped };
}
