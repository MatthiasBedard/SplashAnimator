import { invoke } from '@tauri-apps/api/core';
import { addKnownColors } from './color-names';
import { desktop } from './storage';

/** Where the user's color names file is, and how loading it went. */
export const knownColorsFile = $state<{ path: string; loaded: number; skipped: number; error: string; busy: boolean }>({
  path: '', loaded: 0, skipped: 0, error: '', busy: false,
});

/** Read `resources/known-colors.json` beside the desktop executable and add its names. */
export async function loadKnownColors() {
  if (!desktop || knownColorsFile.busy) return;
  knownColorsFile.busy = true;
  try {
    const file = await invoke<{ path: string; text: string | null; error: string | null }>('desktop_known_colors');
    knownColorsFile.path = file.path;
    knownColorsFile.error = file.error ?? '';
    knownColorsFile.loaded = knownColorsFile.skipped = 0;
    if (file.text !== null) {
      const { added, skipped } = addKnownColors(file.text);
      knownColorsFile.loaded = added;
      knownColorsFile.skipped = skipped;
    }
  } catch (error) {
    knownColorsFile.error = error instanceof Error ? error.message : String(error);
  } finally {
    knownColorsFile.busy = false;
  }
}
