import { HostCore, type HostRequest } from './remote-host-core';

// Live sync for the PC, off the editor's thread: see remote-host-core.ts.
const core = new HostCore();
self.onmessage = (event: MessageEvent<{ id: number; request: HostRequest }>) => {
  const { id, request } = event.data;
  try {
    self.postMessage({ id, ok: true, reply: core.handle(request) });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
