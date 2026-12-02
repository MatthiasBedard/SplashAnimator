/** Accessibility preferences, saved on this device and shared across the editor. */
export const ACCESSIBILITY_KEY = 'splash-accessibility-v1';
type Accessibility = { colorBlindSwatches: boolean };

function load(): Accessibility {
  try {
    const saved: unknown = JSON.parse(globalThis.localStorage?.getItem(ACCESSIBILITY_KEY) ?? 'null');
    if (saved && typeof saved === 'object')
      return { colorBlindSwatches: (saved as Partial<Accessibility>).colorBlindSwatches === true };
  } catch { /* Defaults apply when storage is unavailable. */ }
  return { colorBlindSwatches: false };
}

export const accessibility = $state<Accessibility>(load());

export function setColorBlindSwatches(on: boolean) {
  accessibility.colorBlindSwatches = on;
  try { localStorage.setItem(ACCESSIBILITY_KEY, JSON.stringify(accessibility)); }
  catch { /* The choice lasts for this session. */ }
}
