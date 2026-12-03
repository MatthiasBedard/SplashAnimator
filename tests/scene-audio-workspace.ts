import type { BrowserContext, Page } from '@playwright/test';
import { defaultPanelLayout, PANEL_LAYOUT_KEY } from '../apps/editor/src/panel-layout';

/** Start waveform tests with the optional Scene Audio panel open. */
export async function useSceneAudioWorkspace(target: BrowserContext | Page) {
  await target.addInitScript(({ key, layout }) => {
    if (window !== window.top) return;
    const saved = localStorage.getItem(key);
    localStorage.setItem(key, JSON.stringify({ ...(saved ? JSON.parse(saved) : layout), sceneAudioVisible: true }));
  }, { key: PANEL_LAYOUT_KEY, layout: defaultPanelLayout() });
}
