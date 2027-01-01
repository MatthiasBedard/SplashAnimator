<script lang="ts">
  let {
    label,
    controls,
    vertical = false,
    inert = false,
    value,
    max,
    step,
    change,
  }: {
    label: string;
    controls: string;
    vertical?: boolean;
    inert?: boolean;
    value: number;
    max: number;
    step: number;
    change: (value: number) => void;
  } = $props();
  const positionId = $derived(`${controls}-scroll-${vertical ? 'layers' : 'frames'}-position`);
  let rail: HTMLDivElement;
  let width = $state(0),
    height = $state(0);
  // The rail's outer size. Where the system draws a scrollbar that takes room (a desktop), the
  // inner size is smaller by that scrollbar. A touch device gives it no room: at best a hairline
  // over the content, which its web view may show only while scrolling.
  let outerWidth = $state(0),
    outerHeight = $state(0);
  const viewport = $derived(vertical ? height : width);
  const systemBar = $derived(vertical ? outerWidth - width : outerHeight - height);
  /** Draw the thumb here: the rail is laid out, the system gives it no scrollbar, and there is something to scroll. */
  const drawn = $derived(viewport > 0 && systemBar <= 0 && max > 0);
  const thumb = $derived(
    Math.min(viewport, Math.max(24, (viewport * viewport) / (viewport + max * step))),
  );
  const thumbStart = $derived(
    (Math.max(0, Math.min(max, value)) / Math.max(1, max)) * (viewport - thumb),
  );
  $effect(() => {
    if (!rail || inert || !viewport) return;
    const offset = Math.max(0, Math.min(max, value)) * step;
    if (vertical) rail.scrollTop = offset;
    else rail.scrollLeft = offset;
  });
  function scroll() {
    // A hidden rail can emit a native scroll event with its offset reset to zero.
    if (inert || !viewport || !rail.getClientRects().length) return;
    const next = Math.max(
      0,
      Math.min(max, Math.round((vertical ? rail.scrollTop : rail.scrollLeft) / step)),
    );
    if (next !== value) change(next);
  }
  function keys(event: KeyboardEvent) {
    const page = Math.max(1, Math.floor(viewport / step));
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? max
          : event.key === 'PageUp'
            ? value - page
            : event.key === 'PageDown'
              ? value + page
              : event.key === (vertical ? 'ArrowUp' : 'ArrowLeft')
                ? value - 1
                : event.key === (vertical ? 'ArrowDown' : 'ArrowRight')
                  ? value + 1
                  : null;
    if (next === null || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    change(Math.max(0, Math.min(max, next)));
  }
  // A drag of the drawn thumb. Plain data of one gesture, not shown anywhere.
  let drag: { pointer: number; start: number; value: number; element: HTMLElement } | undefined;
  function endDrag(event?: PointerEvent) {
    if (!drag || (event && event.pointerId !== drag.pointer)) return;
    const old = drag;
    drag = undefined;
    if (old.element.hasPointerCapture(old.pointer)) old.element.releasePointerCapture(old.pointer);
  }
  /** A press on the thumb starts a drag; a press beside it moves one screenful that way. */
  function press(event: PointerEvent) {
    if (inert || drag || event.button !== 0) return;
    event.preventDefault();
    const track = event.currentTarget as HTMLElement,
      box = track.getBoundingClientRect();
    const at = vertical ? event.clientY - box.top : event.clientX - box.left;
    if (at < thumbStart || at > thumbStart + thumb) {
      const page = Math.max(1, Math.floor(viewport / step));
      change(Math.max(0, Math.min(max, value + (at < thumbStart ? -page : page))));
      return;
    }
    drag = {
      pointer: event.pointerId,
      start: vertical ? event.clientY : event.clientX,
      value,
      element: track,
    };
    try {
      track.setPointerCapture(event.pointerId);
    } catch {
      drag = undefined;
    }
  }
  function dragTo(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    if (inert) {
      endDrag();
      return;
    }
    const travel = Math.max(1, viewport - thumb);
    const moved = (vertical ? event.clientY : event.clientX) - drag.start;
    const next = Math.max(0, Math.min(max, Math.round(drag.value + (moved / travel) * max)));
    if (next !== value) change(next);
  }
</script>

<div class="timeline-scrollbar-frame" class:vertical>
  <div
    bind:this={rail}
    bind:clientWidth={width}
    bind:clientHeight={height}
    bind:offsetWidth={outerWidth}
    bind:offsetHeight={outerHeight}
    class="timeline-scrollbar"
    class:vertical
    class:drawn
    aria-label={label}
    role="scrollbar"
    aria-controls={controls}
    aria-orientation={vertical ? 'vertical' : 'horizontal'}
    aria-valuemin={0}
    aria-valuemax={max}
    aria-valuenow={value}
    aria-describedby={positionId}
    tabindex="0"
    onscroll={scroll}
    onkeydown={keys}
  >
    <div
      style:width={`${vertical ? 1 : width + max * step}px`}
      style:height={`${vertical ? height + max * step : 1}px`}
    ></div>
  </div>
  {#if drawn}
    <!-- For the pointer only: the rail under it is the scrollbar with the name, the focus and the keys. -->
    <div
      class="timeline-scroll-track"
      class:vertical
      data-timeline-scroll-thumb={vertical ? 'layers' : 'frames'}
      aria-hidden="true"
      onpointerdown={press}
      onpointermove={dragTo}
      onpointerup={endDrag}
      onpointercancel={endDrag}
      onlostpointercapture={endDrag}
    >
      <div
        class="timeline-scroll-thumb"
        style:width={vertical ? null : `${thumb}px`}
        style:height={vertical ? `${thumb}px` : null}
        style:left={vertical ? null : `${thumbStart}px`}
        style:top={vertical ? `${thumbStart}px` : null}
      ></div>
    </div>
  {/if}
</div>

<span id={positionId} hidden>First visible {vertical ? 'layer row' : 'frame'} {value + 1}</span>

<style>
  /* The frame takes the rail's place in the timeline's layout; the rail fills it. */
  .timeline-scrollbar-frame {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 17px;
  }
  .timeline-scrollbar-frame.vertical {
    flex: 0 0 17px;
    width: 17px;
    height: 100%;
  }
  .timeline-scrollbar {
    width: 100%;
    height: 17px;
    overflow-x: scroll;
    overflow-y: hidden;
    color-scheme: inherit;
  }
  .timeline-scrollbar.vertical {
    width: 17px;
    height: 100%;
    overflow-x: hidden;
    overflow-y: scroll;
  }
  /* With the thumb drawn here, the system's hairline would be a second, thinner one. */
  .timeline-scrollbar.drawn {
    scrollbar-width: none;
  }
  .timeline-scrollbar.drawn::-webkit-scrollbar {
    display: none;
  }
  .timeline-scroll-track {
    position: absolute;
    inset: 0;
    background: var(--canvas-scroll-track, #252830);
    touch-action: none;
  }
  .timeline-scroll-thumb {
    position: absolute;
    top: 3px;
    height: 10px;
    box-sizing: border-box;
    background: var(--canvas-scroll-thumb, #8a92a3);
    border: 1px solid var(--canvas-scroll-thumb-border, #a4acbb);
    border-radius: 7px;
  }
  .timeline-scroll-track.vertical .timeline-scroll-thumb {
    top: auto;
    left: 3px;
    width: 10px;
    height: auto;
  }
</style>
