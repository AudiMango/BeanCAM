export type IncludedPart = { id: string; name: string; quantity: number };
// Job snapshots own their names; older saved setups fall back to the parts library.
export function setupParts(
  setup: {
    qty: Record<string, number>;
    parts?: { id: string; name: string }[];
    includedParts?: IncludedPart[];
  },
  fallback: { id: string; name: string }[] = [],
): IncludedPart[] {
  const names = new Map(
    [...fallback, ...(setup.parts || []), ...(setup.includedParts || [])].map((p) => [
      p.id,
      p.name,
    ]),
  );
  return Object.entries(setup.qty)
    .filter(([, n]) => n > 0)
    .map(([id, quantity]) => ({ id, name: names.get(id) || id, quantity }));
}
