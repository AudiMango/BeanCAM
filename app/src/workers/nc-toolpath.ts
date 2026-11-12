import { parseToolpath, transferables, type ParseOptions } from '../lib/nc-toolpath';
type Request = { id: number; text: string; options: ParseOptions };
self.onmessage = (event: MessageEvent<Request>) => {
  const { id, text, options } = event.data;
  try {
    const result = parseToolpath(text, options);
    (self as unknown as Worker).postMessage({ id, result }, transferables(result));
  } catch (e) {
    self.postMessage({ id, error: (e as Error).message });
  }
};
