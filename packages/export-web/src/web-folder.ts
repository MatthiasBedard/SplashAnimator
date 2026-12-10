export type WebFolderFiles = Map<string, string | Uint8Array>;
export type WebCanvasSizing = 'fit' | 'device' | 'shrink' | 'actual';

export function webCanvasLayout(sizing: WebCanvasSizing, width: number, height: number, audio: boolean) {
  const fit = `100cqw, calc(100cqh * ${width / height})`;
  const canvasWidth = sizing === 'fit' || sizing === 'device' ? `min(${fit})`
    : sizing === 'actual' ? `${width}px` : `min(${width}px, ${fit})`;
  return `body{height:100vh;height:100dvh;grid-template: ${audio ? 'minmax(0,1fr) auto' : 'minmax(0,1fr)'} / minmax(0,1fr)}
main.web-stage{box-sizing:border-box;width:100%;height:100%;min-height:0;overflow:auto;container-type:size;display:grid;align-items:safe center;justify-items:safe center}
main.web-stage canvas{display:block;width:${canvasWidth};height:auto;${sizing === 'device' ? `aspect-ratio:${width}/${height};` : ''}max-width:none;max-height:none}`;
}

// Embedded in the exported page. The CSS stage owns layout, while the backing
// store tracks its displayed size. A resize only repaints the current pose.
export function createWindowResolutionPainter(ctx: CanvasRenderingContext2D, stageWidth: number, stageHeight: number, maxPixels: number) {
  const canvas = ctx.canvas;
  let lastPaint: (() => void) | undefined;
  let requestedWidth = 0, requestedHeight = 0;

  function setResolution(width: number, height: number) {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    ctx.setTransform(width / stageWidth, 0, 0, height / stageHeight, 0, 0);
  }

  function repaint() {
    if (!lastPaint) return;
    try {
      lastPaint();
    } catch (error) {
      // A mask or blur can need additional scratch rasters at the larger size.
      if (canvas.width <= stageWidth || !(error instanceof Error) ||
          (error.message !== 'Mask working rasters exceed the shared 64-megapixel budget.' &&
           error.message !== 'Blur working rasters exceed the stage pixel budget.')) throw error;
      setResolution(stageWidth, stageHeight);
      lastPaint();
    }
  }

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const width = Math.max(1, Math.round(bounds.width * window.devicePixelRatio));
    const height = Math.max(1, Math.round(bounds.height * window.devicePixelRatio));
    if (width === requestedWidth && height === requestedHeight) return;
    requestedWidth = width;
    requestedHeight = height;
    const scale = Math.min(1, 16384 / width, 16384 / height, Math.sqrt(maxPixels / (width * height)));
    setResolution(Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale)));
    repaint();
  }

  function watchDisplayDensity() {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    query.addEventListener('change', watchDisplayDensity, { once: true });
    resize();
  }

  new ResizeObserver(resize).observe(canvas);
  watchDisplayDensity();
  return (paint: () => void) => {
    lastPaint = paint;
    repaint();
  };
}

export function addWebMedia(files: WebFolderFiles, path: string, dataUrl: string): string {
  const payload = dataUrl.slice(dataUrl.indexOf(',') + 1);
  files.set(path, Uint8Array.from(atob(payload), character => character.charCodeAt(0)));
  return path;
}

/** Classic scripts can load from disk. Keep JSON data escaped inside the script. */
export function webDataScript(variable: 'animation' | 'localMedia', data: unknown): string {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `globalThis.${variable} = ${json};\n`;
}

export function webPlayerScript(player: string, hasLocalMedia: boolean, websiteOnly = false): string {
  const failure = JSON.stringify('The animation could not be loaded. Open index.html from the complete export folder.');
  // Exported without the copy of its media, the page cannot play from disk.
  const diskFailure = JSON.stringify('This animation was exported for a website. Upload the export folder to a website, or export it again with “Also play when opened from disk”.');
  return `(async () => {
  const animation = globalThis.animation;
  delete globalThis.animation;
  if (!animation) throw Error('Animation data could not be loaded.');
  ${hasLocalMedia ? `if (location.protocol === 'file:') {
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'data/local-media.js';
      script.onload = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  }` : ''}
  const localMedia = globalThis.localMedia;
  delete globalThis.localMedia;
  ${player}
})().catch(() => {
  const message = document.createElement('p');
  message.className = 'asset-error';
  message.setAttribute('role', 'alert');
  message.textContent = ${websiteOnly ? `location.protocol === 'file:' ? ${diskFailure} : ${failure}` : failure};
  document.querySelector('canvas')?.replaceWith(message);
});\n`;
}
