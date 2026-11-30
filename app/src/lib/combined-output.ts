import { isDeepStrictEqual } from 'node:util';
/** Validate the optional alternative program independently of the split-file contract. */
export function validateCombined(
  snapshot: any,
  run: any,
  files: { name: string; bytes: string }[],
  sheet: number,
): string | undefined {
  const enabled = snapshot.camProfile?.output?.combined === 'same-tool-pauses-v1';
  if (!enabled) {
    if (run.combined !== undefined) throw Error('Unexpected combined program');
    return;
  }
  const groups = run.groups,
    tools = new Set(groups.map((g: any) => g.tool));
  if (tools.size !== 1) throw Error('Combined program contains a tool change');
  const tool = groups[0].tool,
    name = `sheet-${sheet}-one-path-t${tool}.nc`;
  const expected = {
    file: name,
    tool,
    groups: groups.map((g: any) => g.sequence),
    pauseBetweenGroups: true,
    parkAfterBores: true,
    machineHome: { x: 0, y: 0, z: 0 },
  };
  if (!isDeepStrictEqual(run.combined, expected))
    throw Error('Combined program plan differs from frozen output policy');
  const file = files.find((f) => f.name === name);
  if (!file || typeof file.bytes !== 'string') throw Error('Missing combined program');
  const text = Buffer.from(file.bytes, 'base64').toString('utf8');
  const clean = text.replace(/\([^)]*\)/g, '').replace(/;[^\n]*/g, '');
  const words = [...clean.matchAll(/\b([GMT])\s*(\d+(?:\.\d+)?)/gi)];
  const codes = (letter: string, n: number) =>
    words.filter((w) => w[1].toUpperCase() === letter && Number(w[2]) === n);
  if (
    codes('M', 0).length !== groups.length - 1 ||
    codes('M', 30).length !== 1 ||
    codes('M', 6).length > 1 ||
    codes('G', 28).length ||
    codes('G', 30).length
  )
    throw Error('Invalid combined stops, homes or program ends');
  if (words.some((w) => w[1].toUpperCase() === 'T' && Number(w[2]) !== tool))
    throw Error('Unexpected tool in combined program');
  const boundaries = [...text.matchAll(/\(BEANCAM PAUSE AFTER ([a-z-]+)\)/gi)];
  if (boundaries.length !== groups.length - 1) throw Error('Missing combined group boundaries');
  for (let i = 0; i < boundaries.length; i++) {
    const match = boundaries[i];
    if (match[1] !== groups[i].stage) throw Error('Combined group order differs');
    const end = i + 1 < boundaries.length ? boundaries[i + 1].index : text.length;
    const block = text.slice(match.index, end).replace(/\([^)]*\)/g, '');
    const pause = block.search(/\bM0(?:\s|$)/m);
    if (pause < 0) throw Error('Missing combined pause');
    const before = block.slice(0, pause),
      after = block.slice(pause);
    const homeZ = /G53\s+G0\s+Z0(?:\s|$)/m,
      homeXY = /G53\s+G0\s+X0\s+Y0(?:\s|$)/m;
    if (!homeZ.test(before) || !homeZ.test(after) || !/\bM5\b/.test(before))
      throw Error('Combined pause lacks Z retract or spindle stop');
    const xy = before.search(homeXY);
    if (groups[i].stage === 'bores' ? xy < 0 || before.search(homeZ) > xy : xy >= 0)
      throw Error('Invalid screw-installation park');
    const resumed = after.slice(after.search(homeZ));
    if (!/\bG0\s+X-?\d/.test(resumed) || !/\bM[34]\b/.test(resumed))
      throw Error('Combined resume lacks raised return or spindle start');
  }
  return name;
}
