<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { loadProjectFont, projectFontSignature } from './project-fonts';
  import type { EmbeddedFont } from '../../../packages/document/src/embedded-font';
  import { centerView, dollyView, orbitView } from './camera-controls';
  import {
    sampleSpatial,
    type CameraCurve,
    type CameraPoint,
  } from '../../../packages/document/src/camera';
  import {
    beginCurveDrag,
    canvasPoint,
    curveSegments,
    drawHandles,
    previewCurve,
    type CurveEdit,
  } from './camera-curve-editor';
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
    applyCurve,
    failed,
    dock,
  }: {
    project: Project;
    exposure: PreviewFrame;
    meta: PreviewMeta;
    finish: (value: ControlUpdate) => void;
    applyCurve: (value: CurveEdit) => void | Promise<void>;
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
  const centerPreference = 'splash.observer.centerSelection';
  function readPreference(key: string, fallback: boolean) {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : value === 'on';
    } catch {
      return fallback;
    }
  }
  function savePreference(key: string, enabled: boolean) {
    try {
      localStorage.setItem(key, enabled ? 'on' : 'off');
    } catch {
      // Still allow the toggle in a preview without browser storage.
    }
  }
  let showPath = $state(readPreference(pathPreference, true));
  let centerSelection = $state(readPreference(centerPreference, false));
  function toggleCenter(enabled: boolean) {
    centerSelection = enabled;
    savePreference(centerPreference, enabled);
  }
  function togglePath(enabled: boolean) {
    showPath = enabled;
    if (!enabled) {
      editing = false;
      cancelPath();
    }
    savePreference(pathPreference, enabled);
  }
  // Cache the world path across playback and observer navigation. The projection
  // changes with each view, but the path only changes with the camera track.
  const cameraId = $derived(meta.observer && showPath ? meta.cameraLayerId : undefined);
  const draftCamera = $derived(meta.draft?.camera);
  const pathLayer = $derived(
    cameraId ? project.layers.find((layer) => layer.id === cameraId) : undefined,
  );
  let editing = $state(false);
  let chosen = $state.raw<{ frame: number; start: number; layer: string }>();
  let drag = $state.raw<ReturnType<typeof beginCurveDrag>>();
  let orbit = $state.raw<{
    pointer: number;
    initial: PreviewMeta['view'];
    pivot: CameraPoint;
    base: PreviewMeta['view']['pose'];
    x: number;
    y: number;
  }>();
  let drawing: Parameters<typeof beginCurveDrag>[0] | undefined;
  let pending = $state(false);
  let draft = $state.raw<{ start: number; revision: number; curve: CameraCurve }>();
  const segments = $derived.by(() => {
    void revision;
    return editing && pathLayer ? curveSegments(pathLayer) : [];
  });
  const index = $derived.by(() => {
    if (chosen?.layer === cameraId && chosen?.frame === exposure.frame) {
      const n = segments.findIndex((s) => s.start === chosen?.start);
      if (n >= 0) return n;
    }
    for (let i = segments.length - 1; i >= 0; i--)
      if (segments[i].start <= exposure.frame) return i;
    return 0;
  });
  const segment = $derived(segments[index]);
  const pivot = $derived(
    segment && pathLayer
      ? sampleSpatial(pathLayer.keys, (segment.start + segment.end) / 2).camera
      : undefined,
  );
  let centered: CameraPoint | undefined;
  $effect(() => {
    if (!centerSelection || !pivot || !meta.observer) {
      centered = undefined;
      return;
    }
    // Keep the path under the pointer until the edit has been applied.
    if (drag || pending || centered === pivot) return;
    const point = pivot;
    untrack(() => {
      const pose = centerView(view.pose, point, centered);
      centered = point;
      update({ pose, version: view.version, finish: true });
    });
  });
  const bend = $derived(
    draft && draft.revision === revision && draft.start === segment?.start
      ? draft.curve
      : undefined,
  );
  function step(delta: number) {
    cancelPath();
    chosen = { frame: exposure.frame, layer: cameraId!, start: segments[index + delta].start };
  }
  function cancelPath() {
    if (orbit) {
      const { pose, version } = orbit.initial;
      orbit = undefined;
      update({ pose, version, finish: false });
    }
    if (!drag) return;
    drag = undefined;
    draft = undefined;
  }
  $effect(() => {
    void segments;
    void exposure.frame;
    void meta.pathLocked;
    void revision;
    return cancelPath;
  });
  async function commitCurve(curve?: CameraCurve) {
    if (!pathLayer || !segment || meta.pathLocked || pending) return;
    pending = true;
    try {
      await applyCurve({
        layerId: pathLayer.id,
        projectId: project.id,
        frame: exposure.frame,
        revision,
        start: segment.start,
        end: segment.end,
        curve,
      });
    } catch (cause) {
      failed(String(cause));
    } finally {
      // Keep the draft through lostpointercapture and the detached window round trip.
      pending = false;
      draft = undefined;
    }
  }
  function pathWheel(event: WheelEvent) {
    if (!pivot || !meta.observer) return;
    event.preventDefault();
    if (drag || pending || !event.deltaY) return;
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? (canvas?.clientHeight ?? 400)
          : 1;
    const pixels = event.deltaY * unit;
    const pose = dollyView(view.pose, pivot, pixels);
    // Continue an active orbit at the new radius. Esc still restores the original pose.
    if (orbit) orbit = { ...orbit, base: dollyView(orbit.base, pivot, pixels) };
    update({ pose, version: view.version, finish: !orbit });
  }
  function pathDown(event: PointerEvent) {
    if (!editing || !segment || !canvas || meta.pathLocked || drag || orbit || pending) return;
    if (event.button === 1 && meta.observer && pivot) {
      event.preventDefault();
      orbit = {
        pointer: event.pointerId,
        initial: view,
        base: view.pose,
        pivot,
        x: event.clientX,
        y: event.clientY,
      };
      canvas.setPointerCapture(event.pointerId);
      canvas.focus({ preventScroll: true });
      return;
    }
    if (event.button !== 0) return;
    // A toolbar change can precede the scheduled paint by one event.
    if (request) {
      cancelAnimationFrame(request);
      request = 0;
      draw?.();
    }
    if (!drawing) return;
    const box = canvas.getBoundingClientRect();
    drag = beginCurveDrag(
      drawing,
      canvasPoint(canvas, event, project.width, project.height),
      segments,
      event.pointerId,
      Math.max(project.width / box.width, project.height / box.height),
    );
    if (drag) {
      chosen = { frame: exposure.frame, layer: cameraId!, start: drag.segment.start };
      event.preventDefault();
      canvas.setPointerCapture(event.pointerId);
      canvas.focus();
    }
  }
  function pathMove(event: PointerEvent) {
    if (orbit && orbit.pointer === event.pointerId) {
      const { initial, pivot, x, y, base } = orbit;
      const pose = orbitView(base, pivot, event.clientX - x, event.clientY - y, initial.prefs);
      update({ pose, version: initial.version, finish: false });
      return;
    }
    if (!drag || event.pointerId !== drag.pointer || !canvas) return;
    const curve = drag.move(
      canvasPoint(canvas, event, project.width, project.height),
      event.shiftKey,
    );
    draft = curve ? { start: drag.segment.start, revision, curve } : undefined;
  }
  function pathUp(event: PointerEvent) {
    if (orbit && orbit.pointer === event.pointerId) {
      const { version } = orbit.initial;
      orbit = undefined;
      update({ pose: view.pose, version, finish: true });
      return;
    }
    if (!drag || drag.pointer !== event.pointerId) return;
    drag = undefined;
    if (bend) void commitCurve(bend);
  }
  function exitEdit(event: KeyboardEvent) {
    if (
      event.key !== 'Escape' ||
      !editing ||
      !canvas?.closest('.camera-viewport')?.contains(document.activeElement)
    )
      return;
    event.stopPropagation();
    if (!drag && !orbit) editing = false;
    cancelPath();
  }
  const displayLayer = $derived(
    bend && segment && pathLayer ? previewCurve(pathLayer, segment, bend) : pathLayer,
  );
  const path = $derived.by(() => {
    void revision;
    if (displayLayer)
      return cameraPath(
        displayLayer,
        draftCamera ? { frame: exposure.frame, camera: draftCamera } : undefined,
        editing,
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
      handles =
        editing && !preview.pathLocked && segment
          ? { ...segment, curve: bend ?? segment.curve }
          : undefined,
      shot =
        bend && displayLayer
          ? (sampleSpatial(displayLayer.keys, at.frame).camera ?? preview.shot)
          : preview.shot,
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
        const lens = prepared.render(ctx, pose, preview.draft?.depth, preview.observer);
        if (preview.observer) drawFrustum(ctx, lens, lens.aim(shot), source.width, source.height);
        const edges =
          guide && drawCameraPath(ctx, lens, guide, source.width, source.height, handles?.start);
        drawing =
          handles && edges
            ? { ...drawHandles(ctx, lens, handles, source.width, source.height), edges }
            : undefined;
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

<svelte:window onkeydown={exitEdit} onblur={cancelPath} />
{#snippet curveTools()}
  <div class="curve-tools">
    <button
      class:active={editing}
      aria-pressed={editing}
      aria-label="Edit camera path"
      disabled={!meta.cameraLayerId || meta.pathLocked}
      title="Edit camera path · Click a segment to select it. Drag the path or handles to bend. Middle-drag to orbit. Scroll to zoom. Shift-drag for Z. Esc cancels."
      onclick={() => {
        cancelPath();
        editing = !editing;
        if (editing) togglePath(true);
      }}
    >
      <svg viewBox="0 0 24 24"
        ><path d="M4 18C4 3 20 21 20 6M4 18V5m16 1v13" /><circle cx="4" cy="5" r="2" /><circle
          cx="20"
          cy="19"
          r="2"
        /></svg
      >
    </button>
    {#if editing}
      <button
        disabled={!index}
        title="Previous segment"
        aria-label="Previous camera segment"
        onclick={() => step(-1)}><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" /></svg></button
      >
      <button
        disabled={index + 1 >= segments.length}
        title="Next segment"
        aria-label="Next camera segment"
        onclick={() => step(1)}><svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" /></svg></button
      >
      <button
        disabled={!segment?.curved || meta.pathLocked}
        title="Straighten segment"
        aria-label="Straighten camera segment"
        onclick={() => commitCurve()}
        ><svg viewBox="0 0 24 24"
          ><path d="M5 17L19 7" /><circle cx="4" cy="18" r="2" /><circle
            cx="20"
            cy="6"
            r="2"
          /></svg
        ></button
      >
    {/if}
  </div>
{/snippet}
<CameraViewport
  {curveTools}
  bind:editing
  orbiting={!!orbit}
  {pathDown}
  {pathMove}
  {pathUp}
  {cancelPath}
  {view}
  observer={meta.observer}
  {showPath}
  {togglePath}
  {centerSelection}
  {toggleCenter}
  {pathWheel}
  bind:canvas
  {update}
  {dock}
/>
{#if editing}
  <div class="curve-hint">
    {meta.pathLocked
      ? 'Camera editing unavailable'
      : segment
        ? 'Frames ' +
          (segment.start + 1) +
          '–' +
          (segment.end + 1) +
          ' · Drag path or handles · Shift for Z · Middle-drag to orbit · Wheel to zoom · Esc to cancel'
        : 'Add two camera keys and enable tweening'}
  </div>
{/if}

<style>
  .curve-tools {
    display: flex;
    gap: 2px;
  }
  .curve-tools button {
    background: transparent;
    color: #c3cbd5;
    display: grid;
    place-items: center;
    padding: 3px;
    border: 1px solid transparent;
    border-radius: 4px;
    cursor: pointer;
  }
  .curve-tools button:hover {
    background: #38455b;
  }
  .curve-tools button.active {
    color: #ffbf52;
    background: #433826;
    border-color: #88642b;
  }
  .curve-tools button:disabled {
    opacity: 0.42;
    cursor: default;
  }
  svg {
    width: 17px;
    height: 17px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.7;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .curve-hint {
    position: absolute;
    bottom: 6px;
    left: 50%;
    transform: translateX(-50%);
    width: max-content;
    max-width: 95%;
    padding: 4px 7px;
    border-radius: 4px;
    background: #102637ed;
    color: #ffce78;
    font-size: 11px;
    pointer-events: none;
  }
</style>
