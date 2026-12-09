import { expandAnimationPaint } from '../packages/export-web/src/compact-paint';

/** The compiled animation data of an exported HTML page, expanded as the player sees it. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function htmlPayload(html: string): any {
  const data = JSON.parse(html.slice(html.indexOf('const p=') + 8, html.indexOf(',c=document.querySelector')));
  expandAnimationPaint(data);
  return data;
}
