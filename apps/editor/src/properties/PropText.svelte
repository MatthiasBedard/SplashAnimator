<script lang="ts">
  import PropRow from './PropRow.svelte';
  // Text property. `long` gives a resizable multi-line box under the label.
  // `live` updates the value on every keystroke; otherwise it commits on
  // Enter (single line) or blur, and Escape reverts.
  let {
    label,
    tooltip,
    ariaLabel = label,
    value = $bindable(''),
    long = false,
    live = false,
    placeholder,
    maxLength,
    rows = 4,
    disabled = false,
    onchange,
  }: {
    label: string;
    tooltip?: string;
    ariaLabel?: string;
    value?: string;
    long?: boolean;
    live?: boolean;
    placeholder?: string;
    maxLength?: number;
    rows?: number;
    disabled?: boolean;
    onchange?: (value: string) => void;
  } = $props();
  const id = $props.id();
  let typing = $state<string | null>(null);

  function commit(next: string) {
    typing = null;
    if (next === value) return;
    value = next;
    onchange?.(next);
  }
  function input(event: Event & { currentTarget: HTMLInputElement | HTMLTextAreaElement }) {
    if (live) commit(event.currentTarget.value);
    else typing = event.currentTarget.value;
  }
  function key(event: KeyboardEvent & { currentTarget: HTMLInputElement | HTMLTextAreaElement }) {
    if (event.key === 'Escape' && typing !== null) {
      event.preventDefault();
      event.stopPropagation();
      typing = null;
      event.currentTarget.value = value;
    } else if (event.key === 'Enter' && !long) event.currentTarget.blur();
  }
</script>

<PropRow {label} {tooltip} forId={id} stacked={long} {disabled}>
  {#if long}
    <textarea
      {id}
      class="prop-text"
      aria-label={ariaLabel}
      {placeholder}
      maxlength={maxLength}
      {rows}
      {disabled}
      value={typing ?? value}
      oninput={input}
      onchange={(e) => commit(e.currentTarget.value)}
      onkeydown={key}
    ></textarea>
  {:else}
    <input
      {id}
      class="prop-text"
      type="text"
      aria-label={ariaLabel}
      {placeholder}
      maxlength={maxLength}
      {disabled}
      value={typing ?? value}
      oninput={input}
      onchange={(e) => commit(e.currentTarget.value)}
      onkeydown={key}
    />
  {/if}
</PropRow>
