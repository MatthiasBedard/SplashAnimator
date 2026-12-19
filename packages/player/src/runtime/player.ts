import type { MovieData } from '../movie';
import { painter } from './art';
import { loadBytes, loadImage } from './assets';
import { core } from './core';
import { linkClass, runScripts } from './movieclip';
import { stage, type Renderer, type Stage } from './stage';
import { WebGLRenderer } from './webgl';

/** Scripts of a published movie, ready to run. */
export interface MovieCode {
  /** Frame scripts by symbol number. */
  timelines?: Record<number, (clip: object) => Record<number, () => void>>;
  /** Classes by symbol number. */
  classes?: Record<number, new () => object>;
  /** Runs once before the first frame, such as the body of Main.ts. */
  main?: () => void;
}
export interface PlayerOptions {
  /** Element the movie fills. Leave it out to run without a picture, for tests and exporters. */
  container?: HTMLElement;
  /** Don't start the clock: call `step` yourself. The same steps always give the same movie. */
  manual?: boolean;
  scaleMode?: Stage['scaleMode'];
  quality?: Stage['quality'];
  /** Called when the movie is ready to play. */
  onReady?: () => void;
  onError?: (error: unknown) => void;
  onProgress?: (loaded: number, total: number) => void;
  /** Draw with something other than WebGL. */
  renderer?: (canvas: HTMLCanvasElement, stage: Stage) => Renderer;
}
export interface Player {
  readonly stage: Stage;
  readonly canvas: HTMLCanvasElement | undefined;
  /** Move on by seconds and draw. */
  step(seconds: number): void;
  destroy(): void;
}
/** Renderers to try in order. @internal */
export const renderers: ((canvas: HTMLCanvasElement, stage: Stage) => Renderer)[] = [(canvas, s) => new WebGLRenderer(canvas, s)];

/** Load a movie and play it. There is one movie per page. */
export async function play(movie: MovieData, code: () => MovieCode, options: PlayerOptions = {}): Promise<Player> {
  core.movie = movie;
  core.onError = options.onError;
  const { container } = options;
  let canvas: HTMLCanvasElement | undefined;
  if (container) {
    const total = movie.bitmaps.length + movie.fonts.length;
    let loaded = 0;
    const count = () => options.onProgress?.(++loaded, total);
    await Promise.all([
      ...movie.bitmaps.map(async ({ src }, i) => {
        painter.images[i] = await loadImage(src);
        count();
      }),
      ...movie.fonts.map(async ({ family, src }) => {
        try {
          const face = new FontFace(family, await loadBytes(src));
          document.fonts.add(await face.load());
        } catch (error) {
          core.report(error);
        }
        count();
      }),
    ]);
    canvas = document.createElement('canvas');
    canvas.style.display = 'block';
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', movie.name);
    container.append(canvas);
  }
  let renderer: Renderer | undefined;
  if (canvas) {
    let failure: unknown;
    for (const make of options.renderer ? [options.renderer] : renderers) {
      try {
        renderer = make(canvas, stage);
        break;
      } catch (error) {
        failure = error;
      }
    }
    if (!renderer) throw failure;
  }
  if (options.scaleMode) stage.scaleMode = options.scaleMode;
  if (options.quality) stage.quality = options.quality;
  stage._start(canvas, renderer);
  if (canvas) for (const start of core.start) start();
  // Script modules run now, with the stage in place but nothing on it yet.
  const { timelines = {}, classes = {}, main } = code();
  core.scripts = timelines;
  for (const [index, type] of Object.entries(classes)) linkClass(type, +index);
  stage._play(!options.manual && !!canvas, () => {
    if (main) main();
    runScripts();
  });
  options.onReady?.();
  return {
    stage,
    canvas,
    step: (seconds) => stage._step(seconds),
    destroy() {
      stage._stop();
      for (const reset of core.hooks.reset) reset();
      canvas?.remove();
      core.movie = undefined;
    },
  };
}
