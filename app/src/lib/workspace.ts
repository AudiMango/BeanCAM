import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';

/** A workspace is one team's parts, settings, jobs and runner. A self-hosted install has exactly
 * one, `local`, stored where BeanCAM has always stored it. Every route resolves its workspace
 * here and opens that workspace's own database, so a hosted version can map a signed-in team
 * (and that team's runner key) to its own workspace without changing any query. */
export const LOCAL_WORKSPACE = 'local';

export class AccessError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Folder holding one workspace's database. Names are checked: they become a folder name. */
export function workspaceFolder(workspace = LOCAL_WORKSPACE) {
  const root = process.env.BEANCAM_DATA_DIR || path.join(process.cwd(), 'data');
  if (workspace === LOCAL_WORKSPACE) return root;
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(workspace)) throw new AccessError(400, 'Invalid workspace');
  return path.join(root, 'workspaces', workspace);
}

/** The workspace a browser request belongs to. Self-hosted: always the local one. */
export function requestWorkspace(_req: Request) {
  return LOCAL_WORKSPACE;
}

/** The workspace whose runner key a Fusion runner presented. Self-hosted: BEANCAM_RUNNER_KEY. */
export function runnerWorkspace(req: Request) {
  const key = process.env.BEANCAM_RUNNER_KEY;
  if (!key) throw new AccessError(503, 'Set BEANCAM_RUNNER_KEY on the server');
  const actual = Buffer.from(req.headers.get('authorization') || ''),
    expected = Buffer.from('Bearer ' + key);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    throw new AccessError(401, 'Invalid runner credential');
  return LOCAL_WORKSPACE;
}
