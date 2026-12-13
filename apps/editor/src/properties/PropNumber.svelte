<script lang="ts">
  import PropRow from './PropRow.svelte';
  import { hasScrubber, normalizeNumber, scrubPixelsPerStep, scrubValue } from './property-types';

  // Number or whole-number property. When both min and max are set a small
  // scrub handle sits beside the field: drag it left/right or turn the mouse
  // wheel over it to change the value (Shift ×10, Alt ÷10), double-click it to
  // reset to the default. Typing commits on Enter or blur; Escape reverts.
  let {
    label,
    tooltip,
    ariaLabel = label,
    value = $bindable(0),
    min,
    max,
    step,
    pixelsPerStep,
    int = false,
    default: fallback,
    unit,
    disabled = false,
    emptyValue,
    scrub: forceScrub = false,
    stacked = false,
    inline = false,
    live,
    oninput,
    onScrubEnd,
    onchange,
  }: {
    label: string;
    tooltip?: string;
    ariaLabel?: string;
    value?: number;
    min?: number;
    max?: number;
    step?: number;
    /** Override range-based drag sensitivity for precise scrubbing. */
    pixelsPerStep?: number;
    int?: boolean;
    default?: number;
    unit?: string;
    disabled?: boolean;
    /** Value used when the field is cleared. Without it, clearing the field reverts. */
    emptyValue?: number;
    /** Show the scrub handle even without both min and max (one step per pixel). */
    scrub?: boolean;
    /** Put the field under its label instead of beside it. */
    stacked?: boolean;
    /** Only the field, scrub handle and unit, for use inside another control such as a color field. */
    inline?: boolean;
    /**
     * Update the bound value on every keystroke, like a plain bind:value
     * field. Defaults to on when there is no onchange handler (local panel
     * settings) and off when there is one (edits that make an undo step).
     */
    live?: boolean;
    /** Live value while scrubbing, before the change is committed. */
    oninput?: (value: number) => void;
    onScrubEnd?: () => void;
    onchange?: (value: number) => void;
  } = $props();

  const id = $props.id();
  const limits = $derived({ min, max, step: int ? (step ?? 1) : step, int });
  /** Typed values keep their precision; only whole-number fields round. Scrubbing snaps to the step. */
  const typedLimits = $derived({ min, max, int });
  const scrub = $derived(forceScrub || hasScrubber(min, max));
  let draft = $state<number | null>(null);
  let typing = $state<string | null>(null);
  const shown = $derived(typing ?? String(draft ?? value));

  function commit(next: number) {
    if (draft !== null) onScrubEnd?.();
    draft = null;
    const clean = normalizeNumber(next, typedLimits);
    if (Object.is(clean, value)) return;
    // With onchange the parent owns the value (it may reject or adjust it);
    // without one the bound value is updated here.
    if (onchange) onchange(clean);
    else value = clean;
  }

  function typed(event: Event & { currentTarget: HTMLInputElement }) {
    const field = event.currentTarget;
    typing = null;
    if (disabled) return void (field.value = String(value));
    const next = field.value.trim() === '' ? (emptyValue ?? NaN) : Number(field.value);
    if (!Number.isFinite(next)) return void (field.value = String(value));
    commit(next);
    field.value = String(value);
  }

  function key(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    if (event.key === 'Escape' && typing !== null) {
      event.preventDefault();
      event.stopPropagation();
      typing = null;
      event.currentTarget.value = String(value);
    } else if (event.key === 'Enter') event.currentTarget.blur();
  }

  const modifier = (event: { shiftKey: boolean; altKey: boolean }) =>
    event.shiftKey ? 'coarse' : event.altKey ? 'fine' : null;

  let drag: { pointer: number; x: number; start: number; moved: boolean } | null = null;
  function down(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (disabled || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, x: event.clientX, start: value, moved: false };
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const ticks = Math.trunc(
      (event.clientX - drag.x) / (pixelsPerStep ?? scrubPixelsPerStep(limits)),
    );
    if (!ticks && !drag.moved) return;
    drag.moved = true;
    const next = scrubValue(drag.start, ticks, limits, modifier(event));
    if (Object.is(next, draft ?? value)) return;
    draft = next;
    oninput?.(next);
  }
  function up(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag = null;
    if (draft !== null) commit(draft);
  }
  function cancel() {
    if (!drag) return;
    drag = null;
    if (draft !== null) {
      draft = null;
      oninput?.(value);
      onScrubEnd?.();
    }
  }

  // Wheel changes show at once and commit once the wheel rests, so a flick
  // over the handle is a single change rather than one per notch.
  let wheelTimer: ReturnType<typeof setTimeout> | undefined;
  function wheel(node: HTMLElement) {
    const listener = (event: WheelEvent) => {
      if (disabled) return;
      event.preventDefault();
      const delta = event.deltaY || event.deltaX;
      if (!delta) return;
      const next = scrubValue(draft ?? value, delta < 0 ? 1 : -1, limits, modifier(event));
      draft = next;
      oninput?.(next);
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => draft !== null && commit(draft), 250);
    };
    const escape = (event: KeyboardEvent) => {
      if (!onScrubEnd || draft === null || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      clearTimeout(wheelTimer);
      drag = null;
      draft = null;
      onScrubEnd();
    };
    if (onScrubEnd) window.addEventListener('keydown', escape, true);
    node.addEventListener('wheel', listener, { passive: false });
    return () => {
      node.removeEventListener('wheel', listener);
      window.removeEventListener('keydown', escape, true);
      clearTimeout(wheelTimer);
      if (draft !== null && onScrubEnd) onScrubEnd();
      else if (draft !== null) commit(draft);
    };
  }

  function reset() {
    if (disabled || fallback === undefined) return;
    commit(fallback);
  }
</script>

{#snippet field()}
  <div class="prop-number" class:has-unit={!!unit} class:has-scrub={scrub}>
    {#if scrub}
      <span
        class="prop-scrub"
        class:disabled
        aria-hidden="true"
        title={`Drag or scroll to change ${label}${fallback === undefined ? '' : '; double-click to reset'}`}
        data-scrub-for={ariaLabel}
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={cancel}
        onlostpointercapture={cancel}
        ondblclick={reset}
        {@attach wheel}
      >
        <svg viewBox="0 0 16 16" width="14" height="14"
          ><path d="M5 4 1 8l4 4M11 4l4 4-4 4M4 8h8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg
        >
      </span>
    {/if}
    <input
      {id}
      type="number"
      aria-label={ariaLabel}
      {min}
      {max}
      step={int ? (step ?? 1) : (step ?? 'any')}
      {disabled}
      value={shown}
      oninput={(e) => {
        typing = e.currentTarget.value;
        const next = typing.trim() === '' ? NaN : Number(typing);
        if ((live ?? !onchange) && !disabled && Number.isFinite(next)) {
          const clean = normalizeNumber(next, typedLimits);
          if (Object.is(clean, value)) return;
          if (onchange) onchange(clean);
          else value = clean;
        }
      }}
      onchange={typed}
      onkeydown={key}
    />
    {#if unit}<span class="prop-unit">{unit}</span>{/if}
  </div>
{/snippet}

{#if inline}{@render field()}{:else}<PropRow {label} {tooltip} forId={id} {disabled} {stacked}>{@render field()}</PropRow>{/if}
