import type { Project } from '../../../packages/document/src';
import {
  bitmapDataUrlBytes, bitmapFileExtension, bitmapMimeType, sniffBitmapFormat, storeBitmap, type BitmapFormat,
} from '../../../packages/document/src/bitmap-format';

/** Longest side, in pixels, that exported images are scaled down to. */
export type WebImageSize = 'original' | '4096' | '2048' | '1024';
/** Keep each image's file, or compress it as WebP at this quality. */
export type WebImageQuality = 'original' | 'high' | 'medium' | 'low';
export type WebImageOptions = { size: WebImageSize; quality: WebImageQuality };

const webpQuality = { high: 0.9, medium: 0.8, low: 0.65 } as const;

/** The size an image is exported at: no larger than the chosen longest side. */
export function webImageSize(width: number, height: number, size: WebImageSize) {
  const limit = size === 'original' ? Infinity : Number(size);
  const scale = Math.min(1, limit / Math.max(width, height));
  return scale === 1
    ? { width, height }
    : { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function encode(image: ImageBitmap, width: number, height: number, type: string, quality?: number) {
  let blob: Blob;
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
    blob = await canvas.convertToBlob({ type, quality });
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
    blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(result => (result ? resolve(result) : reject(Error('The image could not be encoded.'))), type, quality));
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // A browser that cannot write the requested type writes a PNG instead.
  const format = sniffBitmapFormat(bytes);
  if (!format) throw Error('The image could not be encoded.');
  return { format, bytes };
}

/**
 * The project to export, with its images scaled down or compressed for the web. The saved
 * project is not changed. An image is kept as it is when it is already small enough and
 * compressing would not make it smaller.
 */
export async function prepareWebImages(project: Project, options: WebImageOptions, signal?: AbortSignal): Promise<Project> {
  if (options.size === 'original' && options.quality === 'original') return project;
  const assets = [];
  for (const asset of project.assets) {
    signal?.throwIfAborted();
    const bitmap = asset.bitmap;
    if (!bitmap?.dataUrl) {
      assets.push(asset);
      continue;
    }
    const source = bitmapDataUrlBytes(bitmap.dataUrl);
    const target = webImageSize(bitmap.width, bitmap.height, options.size);
    const scaled = target.width !== bitmap.width || target.height !== bitmap.height;
    if (!scaled && options.quality === 'original') {
      assets.push(asset);
      continue;
    }
    const image = await createImageBitmap(new Blob([source.bytes], { type: bitmapMimeType(source.format) }));
    let result: { format: BitmapFormat; bytes: Uint8Array };
    try {
      result = options.quality === 'original'
        ? await encode(image, target.width, target.height, bitmapMimeType(source.format),
          source.format === 'png' ? undefined : 0.92)
        : await encode(image, target.width, target.height, 'image/webp', webpQuality[options.quality]);
    } finally {
      image.close();
    }
    signal?.throwIfAborted();
    if (!scaled && result.bytes.length >= source.bytes.length) {
      assets.push(asset);
      continue;
    }
    const stem = asset.path.slice(0, asset.path.lastIndexOf('.'));
    assets.push({
      ...asset,
      path: `${stem}.${bitmapFileExtension(result.format)}`,
      bitmap: {
        ...bitmap,
        width: target.width,
        height: target.height,
        dataUrl: storeBitmap(result.format, result.bytes as Uint8Array<ArrayBuffer>),
      },
    });
  }
  return { ...project, assets };
}
