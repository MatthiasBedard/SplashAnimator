import type { LiveStageFrame } from '../../../packages/animation/src/live-motion-stage';
import { keyAt, type Keyframe, type Project, type Vector } from '../../../packages/document/src';
import type { Matrix } from '../../../packages/geometry/src/affine';
import { transformSelectionVectors } from '../../../packages/geometry/src/stroke-transform';
import { defaultCamera, type Camera } from '../../../packages/document/src/camera';
import type { cameraRenderer } from '../../../packages/stage/src/camera-render';
import type { DepthDraft } from '../../../packages/stage/src/camera-render';
import type { prepareCameraFrame } from '../../../packages/stage/src';
import type { CameraPrefs } from './camera-controls';

export type PreviewDraft = { camera?: Camera; depth?: DepthDraft };
export type PreviewPlacement = {
  layerId: string;
  ids?: ReadonlySet<string>;
  operation?: Matrix;
  strokeOperation?: Matrix;
  edits?: ReadonlyMap<string, Vector>;
};

// Transfer only the keys that differ from the authored project. Sending
// the entire scene (including assets) on every tween frame can swamp a popup.
export function sampledPreviewKeys(sample: LiveStageFrame) {
  const sampled = new Map<string, Keyframe>();
  const changed = new Set(sample.sampledLayerIds);
  for (const layer of sample.project.layers)
    if (changed.has(layer.id)) sampled.set(layer.id, keyAt(layer, sample.frame));
  return sampled;
}

// Match the stage's temporary selection without changing authored keys, movie
// ages, or the identity of unrelated artwork in the GPU texture cache.
export function previewArtwork(
  project: Project,
  { frame, placements, sampled }: PreviewFrame,
): Project {
  if (!placements?.length && !sampled?.size) return project;
  return {
    ...project,
    layers: project.layers.map((layer) => {
      const pose = sampled?.get(layer.id);
      if (pose) {
        const keys = layer.keys.filter((item) => item.frame !== frame);
        const next = keys.findIndex((item) => item.frame > frame);
        keys.splice(next < 0 ? keys.length : next, 0, pose);
        layer = { ...layer, keys };
      }
      const placement = placements?.find((item) => item.layerId === layer.id);
      if (!placement) return layer;
      const key = keyAt(layer, frame);
      const shapes = key.shapes.map((shape) => {
        const edited = placement.edits?.get(shape.id) ?? shape;
        const op = placement.operation;
        if (!op || !placement.ids?.has(shape.id)) return edited;
        if (op[0] === 1 && op[1] === 0 && op[2] === 0 && op[3] === 1)
          return { ...edited, x: edited.x + op[4], y: edited.y + op[5] };
        const result = { ...edited };
        transformSelectionVectors([result], op, placement.strokeOperation);
        return result;
      });
      return {
        ...layer,
        keys: layer.keys.map((item) => (item === key ? { ...item, shapes } : item)),
      };
    }),
  };
}
export type PreviewFrame = {
  sampled?: ReadonlyMap<string, Keyframe>;
  placements?: PreviewPlacement[];
  revision: number;
  frame: number;
  clocks?: Record<string, number>;
  tracks?: Parameters<typeof prepareCameraFrame>[3];
};
export type PreviewMeta = {
  view: PreviewState;
  observer: boolean;
  shot: Camera;
  cameraLayerId?: string;
  pathLocked: boolean;
  draft?: PreviewDraft;
};
export type PreviewState = {
  pose: Camera;
  home: Camera;
  prefs: CameraPrefs;
  disabled: boolean;
  version: string;
  frame: number;
};
export type ControlUpdate = { pose: Camera; version: string; finish: boolean };
export type WindowPlace = { x: number; y: number; width: number; height: number };

export function observerPose(width: number): Camera {
  return {
    ...defaultCamera,
    x: -width * 1.14,
    y: -width * 0.82,
    z: -width * 1.32,
    yaw: 28,
    pitch: 18,
  };
}

export function drawFrustum(
  ctx: CanvasRenderingContext2D,
  lens: ReturnType<typeof cameraRenderer>,
  shot: Camera,
  width: number,
  height: number,
) {
  const rad = Math.PI / 180;
  const rotate = (a: number, b: number, d: number) => [
    a * Math.cos(rad * d) - b * Math.sin(rad * d),
    a * Math.sin(rad * d) + b * Math.cos(rad * d),
  ];
  function point(x: number, y: number, z: number) {
    [x, y] = rotate(x, y, shot.roll);
    [y, z] = rotate(y, z, -shot.pitch);
    [x, z] = rotate(x, z, -shot.yaw);
    const v = lens.view(width / 2 + shot.x + x, height / 2 + shot.y + y, shot.z - lens.home + z);
    return v[2] > 1 ? lens.screen(v) : undefined;
  }
  function rect(z: number, r: number, h: number) {
    return [point(-r, -h, z), point(r, -h, z), point(r, h, z), point(-r, h, z)];
  }
  function line(points: ReturnType<typeof point>[], fill = false) {
    if (points.some((p) => !p)) return;
    ctx.beginPath();
    for (const q of points) ctx.lineTo(...q!);
    if (fill) {
      ctx.closePath();
      ctx.fill();
    }
    ctx.stroke();
  }
  ctx.save();
  ctx.strokeStyle = '#ffd13b';
  ctx.lineWidth = 2 / ctx.getTransform().a;
  const r = width * 0.026;
  const span = shot.orthographic
    ? ((width / 2) * 100) / shot.zoom
    : (lens.home * Math.tan((shot.fov * rad) / 2) * 100) / shot.zoom;
  const front = rect(0, r, r),
    back = rect(-2 * r, r, r),
    frame = rect(lens.home, span, (span * height) / width);
  ctx.fillStyle = '#ffd13b22';
  line(frame, true);
  ctx.fillStyle = '#936400';
  line(back, true);
  for (let i = 0; i < 4; i++) {
    line([front[i], back[i]]);
    line([front[i], frame[i]]);
  }
  ctx.fillStyle = '#ffdc57';
  line(front, true);
  ctx.restore();
}

export function detachPreview(
  place: WindowPlace,
  observer: boolean,
  desktop: boolean,
  receive: (event: MessageEvent) => void,
  close: (dock: boolean) => void,
  error: (message: string) => void,
) {
  const session = crypto.randomUUID(),
    channel = new BroadcastChannel('preview-' + session);
  const preview = observer ? 'observer' : 'camera';
  let ended = false,
    popup: Window | null = null,
    poll: number | undefined,
    off: (() => void) | undefined;
  const invoke = (action: string) =>
    import('@tauri-apps/api/core').then((api) =>
      api.invoke('frame_picker_window', { session, action, preview, ...place }),
    );
  function dispose(dock: boolean) {
    if (ended) return;
    ended = true;
    off?.();
    clearInterval(poll);
    window.removeEventListener('pagehide', shutdown);
    channel.postMessage({ type: 'shutdown' });
    channel.close();
    if (desktop) void invoke('close').catch(() => {});
    else popup?.close();
    close(dock);
  }
  function shutdown() {
    dispose(false);
  }
  window.addEventListener('pagehide', shutdown);
  channel.onmessage = (event) => {
    if (event.data.type === 'dock') dispose(true);
    else receive(event);
  };
  if (desktop)
    void (async () => {
      const { listen } = await import('@tauri-apps/api/event');
      off = await listen<string>('frame-picker-closed', (event) => {
        if (event.payload === session) dispose(false);
      });
      if (ended) return off();
      await invoke('open');
      if (ended) await invoke('close');
    })().catch((cause) => {
      error(String(cause));
      dispose(true);
    });
  else {
    const url = new URL(location.href);
    url.hash = preview + '=' + session;
    popup = window.open(
      'about:blank',
      '_blank',
      'popup,resizable=yes,' +
        Object.entries(place)
          .map(
            ([key, n]) => (key === 'x' ? 'left' : key === 'y' ? 'top' : key) + '=' + Math.round(n),
          )
          .join(','),
    );
    if (!popup) {
      error('Allow popups to detach a preview.');
      dispose(true);
      return;
    }
    popup.location.replace(url.href);
    poll = window.setInterval(() => {
      if (popup?.closed) dispose(false);
    }, 300);
  }
  return {
    send: (data: unknown) => {
      if (!ended) channel.postMessage(data);
    },
    shutdown,
  };
}
