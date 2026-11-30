import type { ParseOptions, Toolpath } from './nc-toolpath';
/** One background parser per viewer; requests resolve in order. */
export function createToolpathParser() {
  const worker = new Worker(new URL('../workers/nc-toolpath.ts', import.meta.url));
  const pending = new Map<number, { resolve: (p: Toolpath) => void; reject: (e: Error) => void }>();
  let next = 1;
  worker.onmessage = (e) => {
    const job = pending.get(e.data.id);
    if (!job) return;
    pending.delete(e.data.id);
    e.data.error ? job.reject(new Error(e.data.error)) : job.resolve(e.data.result);
  };
  worker.onerror = () => {
    for (const job of pending.values()) job.reject(new Error('Toolpath reader failed.'));
    pending.clear();
  };
  return {
    parse: (text: string, options: ParseOptions) =>
      new Promise<Toolpath>((resolve, reject) => {
        const id = next++;
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, text, options });
      }),
    dispose: () => {
      worker.terminate();
      for (const job of pending.values()) job.reject(new Error('Toolpath reading cancelled.'));
      pending.clear();
    },
  };
}
