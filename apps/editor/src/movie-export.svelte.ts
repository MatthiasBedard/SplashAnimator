import type { WebImageQuality, WebImageSize } from './export-images';

/** Choices of the HTML and app exports, kept while the editor is open. */
export const movieExport = $state({
  player: 'splash' as 'splash' | 'animation',
  files: 'html' as 'html' | 'web-folder',
  scaleMode: 'showAll' as 'showAll' | 'noBorder' | 'exactFit' | 'noScale',
  surround: '',
  imageSize: 'original' as WebImageSize,
  imageQuality: 'original' as WebImageQuality,
  sound: '' as '' | 'wav' | 'opus',
  network: false,
  sites: '',
});

/** Addresses a movie may load from, as typed: one per line or separated by spaces. Nothing means any site. */
export function networkPlaces(sites: string): { places: string[]; wrong: string[] } {
  const typed = sites.split(/[\s,]+/).filter(Boolean);
  if (!typed.length) return { places: ['https:', 'wss:'], wrong: [] };
  const places: string[] = [], wrong: string[] = [];
  for (const site of typed) {
    const full = /^[a-z]+:\/\//i.test(site) ? site : 'https://' + site;
    const origin = /^((?:https?|wss?):\/\/(?:\*\.)?[a-z0-9.-]+(?::\d+)?)(?:\/|$)/i.exec(full)?.[1];
    if (origin) places.push(origin);
    else wrong.push(site);
  }
  return { places, wrong };
}
