<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import FramePickerSurface from './FramePickerSurface.svelte';
  import CameraViewport from './CameraViewport.svelte';
  import {
    observerPose,
    drawFrustum,
    detachPreview,
    type ControlUpdate,
    type PreviewState,
    type WindowPlace,
  } from './camera-preview';
  import type { CameraPrefs } from './camera-controls';
  import { defaultCamera, sceneCamera, type Camera } from '../../../packages/document/src/camera';
  import { movieLayerView, type Project } from '../../../packages/document/src';
  import { paintCameraFrame, drawShape } from '../../../packages/stage/src';

  let {
    project,
    frame,
    prefs,
    revision,
    observer,
    desktop,
    close,
    apply,
    busy,
    clocks,
    failed,
    tracks,
  }: {
    project: Project;
    frame: number;
    prefs: CameraPrefs;
    revision: number;
    observer: boolean;
    desktop: boolean;
    close: () => void;
    apply: (pose: Camera) => void;
    busy: boolean;
    clocks?: Record<string, number>;
    failed: (message: string) => void;
    tracks?: Parameters<typeof paintCameraFrame>[4];
  } = $props();
  let canvas = $state<HTMLCanvasElement>(),
    remote = $state.raw<ReturnType<typeof detachPreview>>();
  let ready = $state(false),
    refresh = $state(0),
    local = $state.raw<ControlUpdate>();
  const buffer = document.createElement('canvas');
  const shot = $derived(sceneCamera(project, frame));
  const version = $derived(
    [
      project.id,
      project.scenes?.activeId,
      ...(observer ? [] : [frame, revision, shot.layer?.id]),
    ].join('/'),
  );
  const home = $derived(observer ? observerPose(project.width) : defaultCamera);
  const view = $derived<PreviewState>({
    home,
    prefs,
    version,
    frame,
    disabled: !observer && (busy || !!shot.layer?.locked),
    pose: local?.version === version ? local.pose : observer ? home : shot.camera,
  });
  function update(next: ControlUpdate) {
    if (next.version !== version || view.disabled) return;
    if (!observer && next.finish) {
      local = undefined;
      if (JSON.stringify(shot.camera) !== JSON.stringify(next.pose)) apply(next.pose);
    } else local = next;
  }
  function detach(place: WindowPlace) {
    ready = false;
    remote = detachPreview(
      place,
      observer,
      desktop,
      (event) => {
        if (event.data.type === 'ready') ready = true;
        if (event.data.type === 'move') update(event.data.value);
      },
      (dock) => {
        remote = undefined;
        ready = false;
        if (!dock) close();
      },
      failed,
    );
  }
  const bitmapReady = () => refresh++;
  // Keep one pending paint when input or playback updates faster than the monitor.
  let request = 0,
    draw: (() => void) | undefined;
  $effect(() => {
    const target = remote ? buffer : canvas;
    if (!target || (remote && !ready)) return;
    const meta = view,
      at = frame,
      source = project,
      movies = clocks,
      prepared = tracks;
    void revision;
    void refresh;
    draw = () => {
      try {
        const ratio = Math.min(1, 960 / source.width, 720 / source.height);
        const width = Math.max(1, Math.round(source.width * ratio)),
          height = Math.max(1, Math.round(source.height * ratio));
        if (target.width !== width || target.height !== height) {
          target.width = width;
          target.height = height;
        }
        const ctx = target.getContext('2d')!;
        ctx.setTransform(width / source.width, 0, 0, height / source.height, 0, 0);
        ctx.fillStyle = source.background;
        ctx.fillRect(0, 0, source.width, source.height);
        const lens = paintCameraFrame(
          ctx,
          movieLayerView(source),
          at,
          movies,
          prepared,
          (dest, s) => drawShape(dest, s, source.assets, bitmapReady),
          observer || local?.version === version ? meta.pose : undefined,
        );
        if (observer) drawFrustum(ctx, lens, shot.camera, source.width, source.height);
        if (remote)
          remote.send({
            type: 'frame',
            view: $state.snapshot(meta),
            observer,
            image: ctx.getImageData(0, 0, width, height),
          });
      } catch (cause) {
        failed(String(cause));
      }
    };
    if (!request)
      request = requestAnimationFrame(() => {
        request = 0;
        draw?.();
      });
    return () => {
      draw = undefined;
    };
  });
  onDestroy(() => {
    cancelAnimationFrame(request);
    untrack(() => remote?.shutdown());
  });
</script>

{#if !remote}
  <FramePickerSurface title={observer ? '3D Preview' : 'Camera Preview'} {close} {detach}>
    <CameraViewport {view} bind:canvas {update} {observer} />
  </FramePickerSurface>
{/if}
