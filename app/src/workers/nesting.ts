import { nest } from '../lib/nesting';
import type { NestRequest } from '../lib/nesting';
self.onmessage = (event: MessageEvent<NestRequest>) => {
  try {
    self.postMessage({ result: nest(event.data) });
  } catch (e) {
    self.postMessage({ error: (e as Error).message });
  }
};
