import type { Locator } from '@playwright/test';

export async function openTimelineAudioMenu(surface: Locator, position?: { x: number; y: number }) {
  if (position) await surface.click({ button: 'right', position });
  else await surface.press('Shift+F10');
  await surface.page().getByRole('menuitem', { name: 'Audio', exact: true }).hover();
}
