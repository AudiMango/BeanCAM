import type { NestRequest, NestResult } from './nesting';
export function startNesting(request: NestRequest, onImprovement?: (result: NestResult) => void) {
  const worker = new Worker(new URL('../workers/nesting.ts', import.meta.url));
  let rejectTask: (reason: Error) => void;
  let resolveTask: (result: NestResult) => void;
  let latest: NestResult | undefined;
  const timer = setTimeout(() => {
    worker.terminate();
    rejectTask(
      new Error('Nesting exceeded 60 seconds. Try fewer copies or fewer rotation choices.'),
    );
  }, 60000);
  const promise = new Promise<NestResult>((resolve, reject) => {
    rejectTask = reject;
    resolveTask = resolve;
    worker.onmessage = (e) => {
      if (e.data.progress) {
        latest = e.data.progress;
        onImprovement?.(latest!);
        return;
      }
      clearTimeout(timer);
      worker.terminate();
      e.data.error ? reject(new Error(e.data.error)) : resolve(e.data.result);
    };
    worker.onerror = () => {
      clearTimeout(timer);
      worker.terminate();
      reject(new Error('Nesting worker failed.'));
    };
    worker.postMessage(request);
  });
  return {
    promise,
    stop: () => {
      clearTimeout(timer);
      worker.terminate();
      if (latest) resolveTask(latest);
      else rejectTask(new Error('Nesting cancelled.'));
    },
    cancel: () => {
      clearTimeout(timer);
      worker.terminate();
      rejectTask(new Error('Nesting cancelled.'));
    },
  };
}
