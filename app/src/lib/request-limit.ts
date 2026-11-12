/** Request bodies are read with a byte limit, so an oversized upload is refused
 * as it arrives instead of after the whole thing is held in memory. */
import { MB } from './upload-limits';
export { MB, STEP_FILE_LIMIT, STEP_REQUEST_LIMIT } from './upload-limits';

export async function readBody(req: Request, limit: number, tooLarge: string) {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw Error(tooLarge);
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0,
    expired = false;
  // Keep the runner's existing long upload window; ordinary uploads have a shorter budget.
  const timer = setTimeout(
    () => {
      expired = true;
      void reader.cancel().catch(() => {});
    },
    limit > 55_000_000 ? 600_000 : 120_000,
  );
  timer.unref();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (expired) throw Error('Upload timed out. Try again.');
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw Error(tooLarge);
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks, size);
}
export async function limitedForm(req: Request, limit: number, tooLarge: string) {
  const body = await readBody(req, limit, tooLarge);
  return new Response(body, {
    headers: { 'content-type': req.headers.get('content-type') || '' },
  }).formData();
}
export async function limitedText(req: Request, limit = 5 * MB) {
  const body = await readBody(req, limit, 'Request is too large.');
  try {
    return body.toString('utf8');
  } catch {
    throw Error('Request is too large.');
  }
} // over the longest possible string
export async function limitedJson(req: Request, limit = 5 * MB) {
  const text = await limitedText(req, limit);
  try {
    return JSON.parse(text);
  } catch {
    throw Error('Invalid request.');
  }
}
