/** Read a file of the movie: embedded as a data address or next to it. @internal */
export async function loadBytes(src: string): Promise<ArrayBuffer> {
  if (src.startsWith('data:')) {
    const text = atob(src.slice(src.indexOf(',') + 1)), bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    return bytes.buffer;
  }
  const answer = await fetch(src);
  if (!answer.ok) throw Error(`Could not load ${src} (${answer.status}).`);
  return answer.arrayBuffer();
}
/** @internal */
export async function loadImage(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  if (/^https?:/.test(src)) image.crossOrigin = 'anonymous';
  image.src = src;
  try {
    await image.decode();
  } catch {
    throw Error(`Could not load the picture ${src.slice(0, 80)}.`);
  }
  return image;
}
