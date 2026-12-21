import ts from 'typescript';
import types from 'virtual:splash-player-types';
import { createLanguageService, type LanguageRequest } from './service';

const service = createLanguageService(ts, types);
self.onmessage = ({ data }: MessageEvent<{ id: number; request: LanguageRequest }>) => {
  try {
    self.postMessage({ id: data.id, reply: service.request(data.request) });
  } catch (error) {
    self.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) });
  }
};
