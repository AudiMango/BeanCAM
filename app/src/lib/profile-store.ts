import type { DatabaseSync } from 'node:sqlite';
import { emptyProfiles, type CamProfiles, type TemplateSource } from './cam-profiles';
const decode = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
/** Operations of a .f3dhsm-template: each <template …>…</template> and its <parameter … name="…"> keys.
 * Scans with indexOf so malformed files (unclosed tags) take linear time. */
export function templateOperations(xml: string): TemplateSource['operations'] {
  const operations: TemplateSource['operations'] = [];
  for (let at = 0; ; ) {
    const start = xml.indexOf('<template', at);
    if (start < 0) break;
    const head = start + 9;
    if (!/\s/.test(xml[head] || '')) {
      at = head;
      continue;
    }
    const gt = xml.indexOf('>', head);
    if (gt < 0) break;
    const close = xml.indexOf('</template>', gt);
    if (close < 0) break;
    const tag = xml.slice(head, gt);
    if (tag.length < 2) {
      at = head;
      continue;
    }
    const attr = (name: string) => decode(new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] || ''),
      body = xml.slice(gt + 1, close),
      parameters: string[] = [];
    for (let p = 0; ; ) {
      const open = body.indexOf('<parameter', p);
      if (open < 0) break;
      const from = open + 10;
      if (!/\s/.test(body[from] || '')) {
        p = from;
        continue;
      }
      const end = body.indexOf('>', from),
        text = body.slice(from, end < 0 ? body.length : end),
        name = /^[\s\S]*\bname="([^"]+)"/.exec(text);
      if (name) parameters.push(decode(name[1]));
      p = end < 0 ? body.length : end;
    }
    operations.push({
      index: operations.length,
      name: attr('description'),
      strategy: attr('strategy'),
      parameters,
    });
    at = close + 11;
  }
  return operations;
}
const parsed = new Map<string, TemplateSource['operations']>();
/** Stored templates never change, so each is parsed once per server process (keyed by id and hash). */
export function templateSources(d: DatabaseSync): TemplateSource[] {
  return (
    d.prepare("SELECT id,name,hash FROM assets WHERE kind='template'").all() as {
      id: string;
      name: string;
      hash: string;
    }[]
  ).map((row) => {
    const key = row.id + ':' + row.hash;
    let operations = parsed.get(key);
    if (!operations) {
      operations = templateOperations(
        Buffer.from(
          (d.prepare('SELECT bytes FROM assets WHERE id=?').get(row.id) as { bytes: Uint8Array })
            .bytes,
        ).toString('utf8'),
      );
      parsed.set(key, operations);
    }
    return { id: row.id, name: row.name, operations };
  });
}
export function readProfiles(d: DatabaseSync): CamProfiles {
  const row: any = d.prepare("SELECT value FROM settings WHERE key='cam-profiles'").get();
  return row ? JSON.parse(row.value) : structuredClone(emptyProfiles);
}
