import { nest, type NestRequest } from '../lib/nesting';

self.onmessage = (event: MessageEvent<NestRequest>) => {
  try {
    self.postMessage({
      result: nest(event.data, (result) => self.postMessage({ progress: result })),
    });
  } catch (e) {
    self.postMessage({ error: (e as Error).message });
  }
};
