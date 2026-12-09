import '../../../packages/document/src/insecure-context';
import type { Project } from '../../../packages/document/src';
import { encodeProjectRevision } from '../../../packages/document/src/storage';

// Turns a project snapshot (its JSON text) into the files of one autosave revision,
// so parsing, checking and formatting never run on the editor's thread.
self.onmessage = (event: MessageEvent<{ id: number; snapshot: string }>) => {
  const { id, snapshot } = event.data;
  try {
    const encoded = encodeProjectRevision(JSON.parse(snapshot) as Project, true);
    self.postMessage({ id, ok: true, encoded });
  } catch (error) {
    self.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
