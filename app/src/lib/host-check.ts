import { hostname, networkInterfaces } from 'node:os';
/** DNS rebinding: another site can point its own name at this computer, and the
 * browser then sends that name as Host. Only serve this computer's own names and
 * addresses, plus BEANCAM_ALLOWED_HOSTS (comma-separated). Ports are ignored. */
export const HOST_MESSAGE = 'Open BeanCAM at this computer’s address.';
const nameOf = (host: string) => {
  const h = host.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  const colon = h.indexOf(':');
  return colon < 0 ? h : h.slice(0, colon);
};
export const requestHost = (req: Request) =>
  (req.headers.get('host') || new URL(req.url).host).toLowerCase();
export function allowedHosts() {
  const names = new Set(['localhost', '127.0.0.1', '[::1]']),
    own = hostname().toLowerCase();
  if (own)
    for (const name of [own, own.endsWith('.local') ? own.slice(0, -6) : own + '.local'])
      names.add(name);
  for (const list of Object.values(networkInterfaces()))
    for (const a of list || [])
      names.add(String(a.family).endsWith('6') ? `[${a.address.toLowerCase()}]` : a.address);
  for (const entry of (process.env.BEANCAM_ALLOWED_HOSTS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase()))
    if (entry)
      names.add(
        entry.split(':').length > 2 && !entry.startsWith('[') ? `[${entry}]` : nameOf(entry),
      );
  return names;
}
export const hostAllowed = (req: Request) => allowedHosts().has(nameOf(requestHost(req)));
/** 403 response for a request addressed to another name, else undefined. */
export function hostDenied(req: Request) {
  return hostAllowed(req) ? undefined : Response.json({ error: HOST_MESSAGE }, { status: 403 });
}
