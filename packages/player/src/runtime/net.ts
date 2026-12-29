import { loadBytes, loadImage } from './assets';
import { BitmapData } from './bitmap';

/**
 * Read a text file. Files next to a published web folder always work; other sites need
 * "Allow network access" in the HTML export and the site's permission.
 */
export async function loadText(url: string): Promise<string> {
  return new TextDecoder().decode(await loadBytes(url));
}
/** Read a JSON file. */
export async function loadJSON<T = any>(url: string): Promise<T> {
  return JSON.parse(await loadText(url));
}
/** Read a picture: `stage.addChild(new Bitmap(await loadBitmap('hero.png')));` */
export async function loadBitmap(url: string): Promise<BitmapData> {
  const image = await loadImage(url);
  return BitmapData._of(image, image.naturalWidth, image.naturalHeight);
}
