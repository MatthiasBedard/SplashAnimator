import { frameStandardLibrary } from './frame-standard-library';
import { createFrameLanguageService, type FrameLanguageRequest } from './language-service';
const service = createFrameLanguageService(frameStandardLibrary);
self.onmessage = (event: MessageEvent) => {
  const { id, request } = event.data ?? {};
  if (!Number.isSafeInteger(id) || id < 1) return;
  try {
    self.postMessage({ id, result: service.request(request as FrameLanguageRequest) });
  } catch (error) {
    self.postMessage({
      id,
      error: error instanceof Error ? error.message : 'Source language request failed.',
    });
  }
};
