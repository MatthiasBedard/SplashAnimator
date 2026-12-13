<script lang="ts">
  import { onDestroy } from 'svelte';
  import { fly } from './camera-controls';
  import type { PreviewState, ControlUpdate } from './camera-preview';
  import type { Camera } from '../../../packages/document/src/camera';
  let {
    view,
    canvas = $bindable(),
    update,
    dock,
    observer = false,
    showPath,
    togglePath,
    centerSelection,
    toggleCenter,
    pathWheel,
    curveTools,
    editing = $bindable(false),
    orbiting,
    pathDown,
    pathMove,
    pathUp,
    cancelPath,
  }: {
    view: PreviewState;
    canvas?: HTMLCanvasElement;
    update: (value: ControlUpdate) => void;
    dock?: () => void;
    observer?: boolean;
    showPath: boolean;
    togglePath: (enabled: boolean) => void;
    centerSelection: boolean;
    toggleCenter: (enabled: boolean) => void;
    pathWheel: (event: WheelEvent) => void;
    curveTools: import('svelte').Snippet;
    editing?: boolean;
    orbiting: boolean;
    pathDown: (event: PointerEvent) => void;
    pathMove: (event: PointerEvent) => void;
    pathUp: (event: PointerEvent) => void;
    cancelPath: () => void;
  } = $props();
  let driving = $state(false),
    speed = $state(1),
    pose: Camera,
    version = '',
    animation = 0,
    previous = 0;
  // Native key state is only sampled on animation frames.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const pressed = new Set<string>();
  function publish(finish = false) {
    update({ pose, version, finish });
  }
  function stop() {
    if (!driving) return;
    driving = false;
    pressed.clear();
    cancelAnimationFrame(animation);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    publish(true);
  }
  function tick(now: number) {
    if (!driving) return;
    if (view.version !== version || view.disabled) {
      stop();
      return;
    }
    if (pressed.size) {
      pose = fly(
        pose,
        pressed,
        view.prefs.keys,
        speed * view.prefs.speed * Math.min(0.05, (now - previous) / 1000),
      );
      publish();
    }
    previous = now;
    animation = requestAnimationFrame(tick);
  }
  function start() {
    if (driving) {
      stop();
      return;
    }
    editing = false;
    cancelPath();
    driving = true;
    pose = { ...view.pose };
    version = view.version;
    previous = performance.now();
    canvas?.focus();
    animation = requestAnimationFrame(tick);
    // Drag-to-look remains available where mouse capture is unavailable.
    try {
      canvas?.requestPointerLock?.()?.catch(() => {});
    } catch {
      /* no pointer lock */
    }
  }
  function key(event: KeyboardEvent) {
    if (!driving) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'keyup') {
      pressed.delete(event.code);
      return;
    }
    const keys = view.prefs.keys;
    if (event.code === keys.Release || event.code === 'Escape') {
      stop();
      return;
    }
    if (event.code === keys.Reset) {
      pose = { ...view.home };
      publish();
    } else pressed.add(event.code);
  }
  function look(event: MouseEvent) {
    if (!driving || (document.pointerLockElement !== canvas && !(event.buttons & 1))) return;
    const sensitivity = view.prefs.sensitivity;
    pose = {
      ...pose,
      yaw: pose.yaw + event.movementX * sensitivity,
      pitch: Math.min(
        89.9,
        Math.max(-89.9, pose.pitch + event.movementY * sensitivity * (view.prefs.invert ? -1 : 1)),
      ),
    };
    publish();
  }
  function wheel(event: WheelEvent) {
    if (observer && editing) return pathWheel(event);
    if (!driving) return;
    event.preventDefault();
    speed = Math.max(0.05, Math.min(20, speed * (event.deltaY < 0 ? 1.2 : 1 / 1.2)));
  }
  function lock() {
    if (!document.pointerLockElement && driving) stop();
  }
  $effect(() => {
    document.addEventListener('pointerlockchange', lock);
    return () => document.removeEventListener('pointerlockchange', lock);
  });
  onDestroy(() => {
    cancelAnimationFrame(animation);
    if (document.pointerLockElement === canvas) document.exitPointerLock();
  });
</script>

<svelte:window onblur={stop} onmousemove={look} />

<div class="camera-viewport">
  <div class="bar">
    <button class:active={driving} disabled={view.disabled && !driving} onclick={start}
      >{driving ? 'Stop · Esc' : observer ? 'Control view' : 'Control camera'}</button
    >
    {#if driving}<span>{speed.toFixed(1)}× · Wheel for speed</span>
    {:else}<span>Frame {view.frame + 1}</span>{/if}
    {#if observer}
      {#if !driving}{@render curveTools()}{/if}
      <label title="Show the active camera’s movement and keyframes">
        <input
          type="checkbox"
          checked={showPath}
          onchange={(e) => togglePath(e.currentTarget.checked)}
        />
        Camera path
      </label>
      <label title="Center the selected segment’s orbit point while editing the camera path">
        <input
          type="checkbox"
          checked={centerSelection}
          onchange={(e) => toggleCenter(e.currentTarget.checked)}
        />
        Center selection
      </label>
    {/if}
    {#if dock}<button
        onclick={() => {
          stop();
          dock?.();
        }}>Dock</button
      >{/if}
  </div>
  <div class="screen">
    <canvas
      bind:this={canvas}
      aria-label="Preview viewport"
      class:editing
      class:orbiting
      onauxclick={(event) => {
        if (editing && event.button === 1) event.preventDefault();
      }}
      onpointerdown={pathDown}
      onpointermove={pathMove}
      onpointerup={pathUp}
      onpointercancel={cancelPath}
      onlostpointercapture={cancelPath}
      tabindex="0"
      onkeydown={key}
      onkeyup={key}
      onblur={stop}
      onwheel={wheel}
    ></canvas>
  </div>
</div>

<style>
  .camera-viewport {
    height: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: #191c22;
  }
  .screen {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }
  canvas {
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    object-fit: contain;
    outline: none;
  }
  canvas.editing {
    cursor: crosshair;
    touch-action: none;
  }
  canvas.orbiting {
    cursor: grabbing;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    font-size: 11px;
    color: #c3cbd5;
  }
  .bar label {
    display: flex;
    align-items: center;
    gap: 4px;
    white-space: nowrap;
    cursor: pointer;
  }
  .bar input {
    margin: 0;
    accent-color: #56dcff;
  }
  .bar span {
    min-width: 0;
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  button.active {
    color: #ffda60;
  }
</style>
