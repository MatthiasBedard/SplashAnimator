import '../../../packages/document/src/insecure-context';
import { ClientCore, type CoreRequest } from './remote-client-core';

// Live sync for a tablet, off the editor's thread: see remote-client-core.ts.
const core = new ClientCore();
self.onmessage = (event: MessageEvent<{ id: number; request: CoreRequest }>) => {
  const { id, request } = event.data;
  try {
    self.postMessage({ id, ok: true, reply: core.handle(request) });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
