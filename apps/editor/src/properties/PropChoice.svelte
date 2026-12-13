<script lang="ts" generics="V">
  import { tick } from 'svelte';
  import PropRow from './PropRow.svelte';
  import { filterChoices, isSearchableChoice, type ChoiceOption } from './property-types';

  // Multiple-choice property. Up to eight options use a plain dropdown; longer
  // lists become a search box: type to narrow the list (* and ? wildcards
  // work, plain text matches anywhere), arrows to move, Enter to choose,
  // Escape to back out.
  let {
    label,
    tooltip,
    ariaLabel = label,
    value = $bindable(),
    options,
    disabled = false,
    searchable,
    oncustom,
    maxLength,
    placeholder = 'Choose…',
    onchange,
  }: {
    label: string;
    tooltip?: string;
    ariaLabel?: string;
    value?: V;
    options: readonly ChoiceOption<V>[];
    disabled?: boolean;
    /** Force the search box on or off; by default it appears above eight options. */
    searchable?: boolean;
    /** Allow a typed string outside the suggestions, including an empty value. */
    oncustom?: (text: string) => void;
    maxLength?: number;
    placeholder?: string;
    onchange?: (value: V) => void;
  } = $props();

  const id = $props.id();
  const listId = `${id}-list`;
  const search = $derived(!!oncustom || (searchable ?? isSearchableChoice(options.length)));
  const selectedIndex = $derived(options.findIndex((option) => Object.is(option.value, value)));
  const selected = $derived(selectedIndex < 0 ? undefined : options[selectedIndex]);
  const display = $derived(selected?.label ?? (oncustom && typeof value === 'string' ? value : ''));
  // Native option values: the value itself for strings and numbers (so tests
  // and scripts can select by value), the position otherwise.
  const optionKey = (option: ChoiceOption<V>, index: number) =>
    typeof option.value === 'string' || typeof option.value === 'number' ? String(option.value) : `#${index}`;
  const byKey = (key: string) => options.find((option, index) => optionKey(option, index) === key);

  function choose(option: ChoiceOption<V> | undefined) {
    if (!option || option.disabled) return;
    if (Object.is(option.value, value)) return;
    // With onchange the parent owns the value; otherwise update the binding.
    if (onchange) onchange(option.value);
    else value = option.value;
  }

  // Search box state.
  let open = $state(false);
  let query = $state<string | null>(null);
  let active = $state(0);
  let field = $state<HTMLInputElement>();
  let list = $state<HTMLUListElement>();
  const matches = $derived(query === null ? options : filterChoices(options, query));

  async function show() {
    if (disabled || open) return;
    open = true;
    active = Math.max(0, matches.findIndex((option) => Object.is(option.value, value)));
    await tick();
    scrollActive();
  }
  function hide() {
    open = false;
    query = null;
  }
  function commitText() {
    if (oncustom && query !== null && query !== display) oncustom(query);
    hide();
  }
  function pick(option: ChoiceOption<V>) {
    if (option.disabled) return;
    choose(option);
    hide();
  }
  function scrollActive() {
    list?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  function moveActive(by: number) {
    if (!matches.length) return;
    let next = active < 0 && by < 0 ? 0 : active;
    for (let i = 0; i < matches.length; i++) {
      next = (next + by + matches.length) % matches.length;
      if (!matches[next].disabled) break;
    }
    active = next;
    void tick().then(scrollActive);
  }
  function key(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) void show();
      else moveActive(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      if (!open) return;
      event.preventDefault();
      const option = matches[active];
      if (option) pick(option);
      else if (oncustom) commitText();
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      hide();
    } else if (event.key === 'Tab') commitText();
  }
  function typed(event: Event & { currentTarget: HTMLInputElement }) {
    query = event.currentTarget.value;
    active = oncustom
      ? matches.findIndex((option) => !option.disabled && option.label === query)
      : Math.max(0, matches.findIndex((option) => !option.disabled));
    open = true;
  }
  function blur(event: FocusEvent) {
    if (list?.contains(event.relatedTarget as Node)) return;
    commitText();
  }
</script>

<PropRow {label} {tooltip} forId={id} {disabled}>
  {#if !search}
    <select
      {id}
      class="prop-select"
      aria-label={ariaLabel}
      {disabled}
      value={selected ? optionKey(selected, selectedIndex) : ''}
      onchange={(e) => {
        choose(byKey(e.currentTarget.value));
        // Show the current value until the parent accepts the change.
        e.currentTarget.value = selected ? optionKey(selected, selectedIndex) : '';
      }}
    >
      {#if selectedIndex < 0}<option value="" disabled>{placeholder}</option>{/if}
      {#each options as option, index (index)}
        <option value={optionKey(option, index)} disabled={option.disabled}>{option.label}</option>
      {/each}
    </select>
  {:else}
    <div class="prop-combo" class:open>
      <input
        {id}
        bind:this={field}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && matches[active] ? `${id}-option-${active}` : undefined}
        autocomplete="off"
        spellcheck="false"
        {disabled}
        maxlength={maxLength}
        placeholder={selected?.label ?? placeholder}
        value={query ?? display}
        onfocus={(e) => {
          e.currentTarget.select();
          void show();
        }}
        onclick={() => void show()}
        oninput={typed}
        onkeydown={key}
        onblur={blur}
      />
      <button
        type="button"
        class="prop-combo-toggle"
        tabindex="-1"
        aria-label={`Show ${label} options`}
        {disabled}
        onpointerdown={(e) => e.preventDefault()}
        onclick={() => {
          if (open) hide();
          else {
            field?.focus();
            void show();
          }
        }}>▾</button
      >
      {#if open}
        <ul id={listId} class="prop-combo-list" role="listbox" aria-label={`${label} options`} bind:this={list}>
          {#each matches as option, index (index)}
            <!-- svelte-ignore a11y_click_events_have_key_events (the combobox input handles the keyboard) -->
            <li
              id={`${id}-option-${index}`}
              role="option"
              data-index={index}
              aria-selected={Object.is(option.value, value)}
              aria-disabled={option.disabled}
              class:active={index === active}
              onpointerdown={(e) => e.preventDefault()}
              onpointerenter={() => (active = index)}
              onclick={() => pick(option)}
            >
              {option.label}
            </li>
          {:else}
            <li class="prop-combo-empty" role="option" aria-selected="false" aria-disabled="true">No matches</li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</PropRow>
