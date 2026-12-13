<script lang="ts">
  import { onDestroy } from 'svelte';
  import { loadProjectFont, projectFontSignature } from './project-fonts';
  import type { EmbeddedFont } from '../../../packages/document/src/embedded-font';
  import { cameraPath, drawCameraPath } from './camera-path';
  import CameraViewport from './CameraViewport.svelte';
  import {
    drawFrustum,
    previewArtwork,
    type PreviewMeta,
    type PreviewFrame,
    type ControlUpdate,
  } from './camera-preview';
  import { movieLayerView, type Project } from '../../../packages/document/src';
  import { createCameraTextures, prepareCameraFrame, drawShape } from '../../../packages/stage/src';

  let {
    project,
    exposure,
    meta,
    finish,
    failed,
    dock,
  }: {
    project: Project;
    exposure: PreviewFrame;
    meta: PreviewMeta;
    finish: (value: ControlUpdate) => void;
    failed: (message: string) => void;
    dock?: () => void;
  } = $props();
  let canvas = $state<HTMLCanvasElement>(),
    local = $state.raw<ControlUpdate>(),
    refresh = $state(0);
  const bitmapReady = () => refresh++;
  // The editor installs its own fonts. A detached document has a separate font set.
  const fonts = $derived(dock ? projectFontSignature(project.assets) : '[]');
  $effect(() => {
    const embedded: EmbeddedFont[] = JSON.parse(fonts);
    if (!embedded.length) return;
    let active = true;
    let faces: FontFace[] = [];
    void Promise.all(embedded.map(loadProjectFont))
      .then((loaded) => {
        if (!active) return;
        faces = loaded;
        for (const face of faces) document.fonts.add(face);
        refresh++;
      })
      .catch((cause) => {
        if (active) failed(String(cause));
      });
    return () => {
      active = false;
      for (const face of faces) document.fonts.delete(face);
    };
  });
  const view = $derived(
    local?.version === meta.view.version && !meta.view.disabled
      ? { ...meta.view, pose: local.pose }
      : meta.view,
  );
  function update(next: ControlUpdate) {
    if (next.version !== meta.view.version || meta.view.disabled) return;
    if (next.finish) {
      local = meta.observer ? next : undefined;
      finish(next);
    } else {
      local = next;
      if (!meta.observer) finish(next);
    }
  }

  const textures = createCameraTextures();
  const revision = $derived(exposure.revision);
  const pathPreference = 'splash.observer.cameraPath';
  function readPathPreference() {
    try {
      return localStorage.getItem(pathPreference) !== 'off';
    } catch {
      return true;
    }
  }
  let showPath = $state(readPathPreference());
  function togglePath(enabled: boolean) {
    showPath = enabled;
    try {
      localStorage.setItem(pathPreference, enabled ? 'on' : 'off');
    } catch {
      // Still allow the toggle in a preview without browser storage.
    }
  }
  // Cache the world path across playback and observer navigation. The projection
  // changes with each view, but the path only changes with the camera track.
  const cameraId = $derived(meta.observer && showPath ? meta.cameraLayerId : undefined);
  const draftCamera = $derived(meta.draft?.camera);
  const path = $derived.by(() => {
    if (!cameraId) return;
    void revision;
    const layer = project.layers.find((layer) => layer.id === cameraId);
    if (layer)
      return cameraPath(
        layer,
        draftCamera ? { frame: exposure.frame, camera: draftCamera } : undefined,
      );
  });
  $effect(() => {
    void project;
    void revision;
    void refresh;
    return textures.dispose;
  });
  let request = 0,
    prepared: ReturnType<typeof prepareCameraFrame> | undefined;
  let draw: (() => void) | undefined;
  $effect(() => {
    void project;
    void exposure;
    void refresh;
    return () => {
      prepared = undefined;
    };
  });
  // Coalesce property, playback and pointer updates. Only an exposure change
  // requires symbol expansion or new textures; movement only updates uniforms.
  $effect(() => {
    const target = canvas,
      source = project,
      at = exposure,
      preview = meta,
      guide = path,
      pose = view.pose;
    void refresh;
    if (!target) return;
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
        prepared ??= prepareCameraFrame(
          movieLayerView(previewArtwork(source, at)),
          at.frame,
          at.clocks,
          at.tracks,
          (dest, s) => drawShape(dest, s, source.assets, bitmapReady),
          textures,
        );
        const lens = prepared.render(ctx, pose, preview.draft?.depth);
        if (preview.observer) drawFrustum(ctx, lens, preview.shot, source.width, source.height);
        if (guide) drawCameraPath(ctx, lens, guide, source.width, source.height);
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
  onDestroy(() => cancelAnimationFrame(request));
</script>

<CameraViewport
  {view}
  observer={meta.observer}
  {showPath}
  {togglePath}
  bind:canvas
  {update}
  {dock}
/>
