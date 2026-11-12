import type { NestRequest, NestResult } from './nesting';
export function startNesting(request: NestRequest) {
  const worker = new Worker(new URL('../workers/nesting.ts', import.meta.url));
  let rejectTask: (reason: Error) => void;
  const timer = setTimeout(() => {
    worker.terminate();
    rejectTask(
      new Error('Nesting exceeded 60 seconds. Try fewer copies or fewer rotation choices.'),
    );
  }, 60000);
  const promise = new Promise<NestResult>((resolve, reject) => {
    rejectTask = reject;
    worker.onmessage = (e) => {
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
    cancel: () => {
      clearTimeout(timer);
      worker.terminate();
      rejectTask(new Error('Nesting cancelled.'));
    },
  };
}
