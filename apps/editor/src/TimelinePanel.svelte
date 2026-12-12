<script lang="ts">
  import type { ShortcutAction } from './editor-shortcuts';
  import type { Snippet } from 'svelte';
  import WorkspaceDivider from './WorkspaceDivider.svelte';
  import { PropNumber } from './properties';
  import TimelineScrollbar from './TimelineScrollbar.svelte';
  import CameraIcon from './CameraIcon.svelte';
  import LayerOptionIcon from './LayerOptionIcon.svelte';
  import { timelineFrameMax, zoomTimeline } from './timeline-zoom';
  import { revealToolbarFocus } from './toolbar-focus';
  // keyframe, removeKey, blankDisabled, keyLabel and blankLabel feed the hidden keyframe buttons.
  /* eslint-disable @typescript-eslint/no-unused-vars */
  let {
    id = 'timeline-panel',
    inert = false,
    showTitle = true,
    shortcutTitle,
    shortcutLabel,
    width = $bindable(0),
    canvas = $bindable(),
    layerList = $bindable(),
    frame,
    activeLayerName,
    frameLabel,
    frameComment,
    frameScript = false,
    frameSelection,
    duration,
    fps,
    playing = false,
    onion = false,
    onionBefore = $bindable(1),
    onionAfter = $bindable(0),
    height,
    frameStart,
    layerStart,
    cellWidth,
    frameLimit = 100000,
    changeZoom,
    canZoom,
    layerMax,
    first,
    last,
    play,
    toggleOnion,
    keyframe,
    removeKey,
    addLayer,
    addCamera,hasCameraLayer,
    addFolder,
    layerWidth,
    resizeLayers,
    canResizeLayers,
    deleteLayer,
    shiftLayer,
    deleteDisabled = false,
    blankDisabled = false,
    rows,
    divider,
    extras,
    audioLane,
    frameOverlay,
    changeFrameStart,
    changeLayerStart,
    down,
    move,
    up,
    cancel,
    blur,
    keys,
    context,
    frameOver,
    frameDrop,
    layerContext,
    listOver,
    listLeave,
    rootOver,
    rootDrop,
    keyLabel = 'Keyframe',
    blankLabel = 'Blank',
    addLabel = 'Add layer',
  }: {
    id?: string;
    inert?: boolean;
    showTitle?: boolean;
    shortcutTitle: (label:string, action:ShortcutAction) => string;
    shortcutLabel: (action:ShortcutAction) => string;
    width?: number;
    canvas?: HTMLCanvasElement;
    layerList?: HTMLDivElement;
    frame: number;
    activeLayerName: string;
    frameLabel?: string;
    frameComment?: string;
    frameScript?: boolean;
    frameSelection?: { start: number; end: number; layers: number };
    duration: number;
    fps: number;
    playing?: boolean;
    onion?: boolean;
    onionBefore?: number;
    onionAfter?: number;
    height: number;
    frameStart: number;
    layerStart: number;
    cellWidth: number;
    frameLimit?: number;
    changeZoom: (view: { cellWidth: number; frameStart: number }) => void;
    canZoom: () => boolean;
    layerMax: number;
    first: () => void;
    last: () => void;
    play: () => void;
    toggleOnion?: () => void;
    keyframe: (blank?: boolean) => void;
    removeKey: () => void;
    addLayer: () => void;
    addCamera?:()=>void;hasCameraLayer?:boolean;
    addFolder?: () => void;
    layerWidth?: number;
    resizeLayers: (width: number) => void;
    canResizeLayers: () => boolean;
    deleteLayer: () => void;
    shiftLayer: (direction: number) => void;
    deleteDisabled?: boolean;
    blankDisabled?: boolean;
    rows: Snippet;
    divider?: Snippet;
    extras?: Snippet;
    audioLane?: Snippet<[number]>;
    frameOverlay?: Snippet<[number]>;
    changeFrameStart: (n: number) => void;
    changeLayerStart: (n: number) => void;
    down: (e: PointerEvent) => void;
    move: (e: PointerEvent) => void;
    up: (e: PointerEvent) => void;
    cancel: (e: PointerEvent) => void;
    blur: () => void;
    keys: (e: KeyboardEvent) => void;
    context: (e: MouseEvent) => void;
    frameOver?: (e: DragEvent) => void;
    frameDrop?: (e: DragEvent) => void;
    layerContext?: (e: MouseEvent) => void;
    listOver?: (e: DragEvent) => void;
    listLeave?: (e: DragEvent) => void;
    rootOver?: (e: DragEvent) => void;
    rootDrop?: (e: DragEvent) => void;
    keyLabel?: string;
    blankLabel?: string;
    addLabel?: string;
  } = $props();
  /* eslint-enable @typescript-eslint/no-unused-vars */
  const navigationHints = [['previousFrame','Previous frame'],['nextFrame','Next frame'],['firstFrame','First frame'],['lastFrame','Last frame'],['previousLayer','Layer above'],['nextLayer','Layer below']] as const;
  let panelWidth = $state(0);
  let resizingWidth = $state<number | null>(null);
  const minLayerWidth = 128;
  const layerRowHeight = 28;
  const maxLayerWidth = $derived(Math.max(minLayerWidth, panelWidth - 128));
  const defaultLayerWidth = $derived(panelWidth < 480 ? Math.max(minLayerWidth, Math.min(168, Math.round(panelWidth * 0.28))) : 210);
  const displayedLayerWidth = $derived(Math.max(minLayerWidth, Math.min(maxLayerWidth, resizingWidth ?? layerWidth ?? defaultLayerWidth)));
  const frameMax = $derived(timelineFrameMax(duration, width, cellWidth, frameLimit));
  let canvasFocused = $state(false);
  let frames = $state<HTMLDivElement>();
  let pan = $state<{ pointer: number; x: number; y: number; start: number; top: number; surface: HTMLCanvasElement } | null>(null);
  function endPan(event?: PointerEvent) {
    if (!pan || event && event.pointerId !== pan.pointer) return false;
    const current = pan;
    pan = null;
    if (current.surface.hasPointerCapture(current.pointer)) current.surface.releasePointerCapture(current.pointer);
    return true;
  }
  function pointerDown(event: PointerEvent) {
    if (pan) return;
    if (event.button !== 1) { down(event); return; }
    event.preventDefault();
    if (!event.isPrimary || inert || !canZoom() || !canvas) return;
    canvas.focus();
    canvas.setPointerCapture(event.pointerId);
    pan = { pointer: event.pointerId, x: event.clientX, y: event.clientY, start: frameStart, top: layerStart, surface: canvas };
  }
  function pointerMove(event: PointerEvent) {
    if (!pan) { move(event); return; }
    if (event.pointerId !== pan.pointer) return;
    if (!(event.buttons & 4) || inert || !canZoom()) { endPan(event); return; }
    event.preventDefault();
    changeFrameStart(Math.max(0, Math.min(frameMax, pan.start + Math.round((pan.x - event.clientX) / cellWidth))));
    // Dragging up or down scrolls through the layers too, one row per row height.
    const top = Math.max(0, Math.min(layerMax, pan.top + Math.round((pan.y - event.clientY) / layerRowHeight)));
    if (top !== layerStart) changeLayerStart(top);
  }
  const selectionDescription = $derived.by(() => {
    if (!frameSelection) return '';
    const { start, end, layers } = frameSelection;
    if (start === end && layers < 2) return '';
    const frames = start === end ? `Frame ${start + 1}` : `Frames ${start + 1} to ${end + 1}`;
    return ` ${frames} selected${layers > 1 ? ` across ${layers} layers` : ''}.`;
  });
  const position = $derived(
    `Frame ${frame + 1} of ${duration}. Layer ${activeLayerName}.${frameScript ? ' Frame script attached.' : ''}${selectionDescription}`,
  );
  /** Middle-button pan from the expanded editing lanes over the frame grid; the
   * grid canvas handles its own presses. */
  function framesPointerDown(event: PointerEvent) {
    if (event.button !== 1 || event.target === canvas) return;
    pointerDown(event);
  }
  $effect(() => {
    // Wheel zoom works over the frame grid and the expanded lanes alike.
    const element = frames;
    if (!element) return;
    function wheel(event: WheelEvent) {
      if (!event.deltaY || !element) return;
      event.preventDefault();
      if (inert || pan || !canZoom()) return;
      const box = element.getBoundingClientRect();
      const x = Math.max(0, Math.min(box.width - 1, event.clientX - box.left));
      const view = zoomTimeline(cellWidth, frameStart, x, event.deltaY, width, duration, frameLimit);
      if (view) changeZoom(view);
    }
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  });
</script>

<svelte:window onblur={() => endPan()} />
<svelte:document onvisibilitychange={() => { if (document.hidden) endPan(); }} />

<section {id} {inert} bind:clientWidth={panelWidth} style:--timeline-layer-width={`${displayedLayerWidth}px`} class="timeline" aria-label="Timeline" data-timeline-implementation="shared">
  {#if divider}{@render divider()}{/if}
  <div class="panel-heading" onfocusin={revealToolbarFocus}>
    {#if showTitle}<strong>TIMELINE</strong>{/if}<span class="frame-readout"
      >Frame {frame + 1} <span>/ {duration}</span></span
    >
    {#if frameLabel}<span title={frameLabel} aria-label="Current frame label" style="color:#ffd277;max-width:10rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">{frameLabel}</span>{/if}
    {#if frameComment}<span class="frame-comment" title={frameComment} aria-label="Current frame comment">{frameComment}</span>{/if}
    <div class="top-spacer"></div>
    <button aria-label="First frame" title={shortcutTitle('First frame','firstFrame')} onclick={first}>⏮</button><button
      aria-label={playing ? 'Stop playback' : 'Play animation'}
      title={shortcutTitle(playing ? 'Stop playback' : 'Play animation','play')}
      class:active={playing}
      onclick={play}>{playing ? 'Ⅱ' : '▶'}</button
    ><button aria-label="Last frame" title={shortcutTitle('Last frame','lastFrame')} onclick={last}>⏭</button>
    <span class="separator"></span>{#if toggleOnion}<button
        class:active={onion}
        aria-label="Onion skin"
        aria-pressed={onion}
        title={shortcutTitle('Toggle onion skin','onion')}
        onclick={toggleOnion}>▧</button
      ><span class="onion-frames"><PropNumber label="Before" ariaLabel="Onion skin frames before" int min={0} max={12} default={1}
        tooltip="Onion skin frames before the playhead" bind:value={onionBefore} /><PropNumber label="After"
        ariaLabel="Onion skin frames after" int min={0} max={12} default={0}
        tooltip="Onion skin frames after the playhead" bind:value={onionAfter} /></span>{/if}<span>{(frame / fps).toFixed(2)} s</span>
    <!-- Keyframe, Blank and − Key are hidden for now; F6, F7, Shift+F6 and the timeline menu still do this.
    <button aria-label={keyLabel} title={shortcutTitle('Insert keyframe','keyframe')} onclick={() => keyframe()}>Keyframe</button><button
      aria-label={blankLabel} title={shortcutTitle('Insert blank keyframe','blank')}
      disabled={blankDisabled}
      onclick={() => keyframe(true)}>Blank</button
    ><button disabled={!frame} onclick={removeKey} aria-label="Remove keyframe" title={shortcutTitle('Remove keyframe','removeKeys')}>− Key</button>
    -->
    {#if extras}{@render extras()}{/if}
  </div>
  <span class="timeline-accessible-text" id={`${id}-keyboard`}>
    {#each navigationHints as [action,label]}
      {#if shortcutLabel(action)}{label}: {shortcutLabel(action)}. {/if}
    {/each}
    Drag with the middle mouse button to pan the timeline across frames and layers.
  </span>
  <span class="timeline-accessible-text" id={`${id}-position`} role="status"
    aria-live={canvasFocused && !playing && !inert ? 'polite' : 'off'} aria-atomic="true">{position}</span>
  <div class="timeline-content" style:height={`${height}px`}>
    <div
      id={`${id}-layers`}
      class="layer-list"
      role="group"
      aria-label="Timeline layers"
      bind:this={layerList}
      oncontextmenu={(e) => { if (!e.defaultPrevented) layerContext?.(e); }}
      ondragover={listOver}
      ondragleave={listLeave}
    >
      <div
        class="layer-header"
        role="group"
        aria-label="Root layer organization"
        ondragover={rootOver}
        ondrop={rootDrop}
      >
        <span>Layer</span><span class="layer-option-headings">
          {#if hasCameraLayer}<span role="img" title="Attach to camera" aria-label="Attach to camera"><CameraIcon/></span>{/if}
          <span role="img" aria-label="Outline" title="Outline"
            ><LayerOptionIcon kind="outline" /></span
          ><span role="img" aria-label="Hide" title="Hide"><LayerOptionIcon kind="hide" /></span
          ><span role="img" aria-label="Lock" title="Lock"><LayerOptionIcon kind="lock" /></span
          ></span
        >
      </div>
      {@render rows()}
    </div>
    <WorkspaceDivider label="Resize timeline layers" controls={`${id}-layers`} value={displayedLayerWidth}
      min={minLayerWidth} max={maxLayerWidth} defaultValue={defaultLayerWidth} context={String(panelWidth)}
      canStart={()=>!inert && canResizeLayers()} preview={next=>resizingWidth=next} commit={resizeLayers} />
    <!-- Middle-button pan only; the grid canvas inside carries the keyboard and ARIA roles. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="frames" bind:this={frames} bind:clientWidth={width} onpointerdown={framesPointerDown}>
      <canvas
        bind:this={canvas}
        style={`width:100%;height:${height}px;touch-action:none${pan ? ';cursor:grabbing' : ''}`}
        aria-label="Timeline frames"
        aria-describedby={`${id}-position ${id}-keyboard`}
        data-context="timeline"
        tabindex="0"
        oncontextmenu={context}
        ondragover={frameOver}
        ondrop={frameDrop}
        onkeydown={keys}
        onpointerdown={pointerDown}
        onpointermove={pointerMove}
        onpointerup={event => { if (!endPan(event)) up(event); }}
        onpointercancel={event => { if (!endPan(event)) cancel(event); }}
        onlostpointercapture={event => { if (!endPan(event)) cancel(event); }}
        onauxclick={event => { if (event.button === 1) event.preventDefault(); }}
        onfocus={() => { canvasFocused = true; }}
        onblur={() => { canvasFocused = false; endPan(); blur(); }}
      ></canvas>
      {#if frameOverlay}{@render frameOverlay(width)}{/if}
    </div>
    <TimelineScrollbar
      label="Timeline layer scroll"
      controls={id}
      {inert}
      vertical
      value={layerStart}
      max={layerMax}
      step={layerRowHeight}
      change={changeLayerStart}
    />
  </div>
  {#if audioLane}{@render audioLane(width)}{/if}
  <div class="timeline-bottom">
    <div class="layer-actions">
      {#if addCamera}<button title="Add camera layer" aria-label="Add camera layer" onclick={addCamera}><CameraIcon/></button>{/if}
      <button title={shortcutTitle('Add layer','addLayer')} aria-label={addLabel} onclick={addLayer}>＋</button>
      {#if addFolder}<button type="button" aria-label="Add new folder" title="Add new folder" onclick={addFolder}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round">
          <path d="M2 6V4h6l2 2h8v10H2z"/><path d="M10 8v6m-3-3h6"/>
        </svg>
      </button>{/if}<button
        title={shortcutTitle('Delete layer','deleteLayer')}
        aria-label="Delete layer"
        disabled={deleteDisabled}
        onclick={deleteLayer}>−</button
      ><button aria-label="Move layer up" title={shortcutTitle('Move layer up','layerUp')} onclick={() => shiftLayer(1)}>↑</button><button
        aria-label="Move layer down" title={shortcutTitle('Move layer down','layerDown')}
        onclick={() => shiftLayer(-1)}>↓</button
      >
    </div>
    <TimelineScrollbar
      label="Timeline scroll"
      controls={id}
      {inert}
      value={frameStart}
      max={frameMax}
      step={cellWidth}
      change={changeFrameStart}
    /><span class="timeline-scroll-corner"></span>
  </div>
</section>

<style>
  .frames { position: relative; }
  .frame-comment {
    color: #70d9ef;
    max-width: 12rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The onion frame counts use the property panel's number field, in one compact row. */
  .onion-frames {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    margin-left: 6px;
  }
  .onion-frames :global(.prop-row) {
    margin: 0;
    gap: 4px;
  }
  .onion-frames :global(.prop-label) {
    flex: none;
    display: inline;
    white-space: nowrap;
  }
  .onion-frames :global(.prop-number input) {
    width: 40px;
  }
</style>
