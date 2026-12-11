<script lang="ts">
  import { isDynamicTextBinding } from '../../../packages/document/src/dynamic-text';
  import type { TextKind } from './text-kind';

  let { kind, value, disabled = false, newText = false, chooseKind, rename }: {
    kind: TextKind;
    /** The instance name of Dynamic or Input text. */
    value?: string;
    disabled?: boolean;
    /** The panel sets up the next new text, which has no name yet. */
    newText?: boolean;
    chooseKind: (kind: TextKind) => void;
    rename: (name: string | undefined) => void;
  } = $props();
  let error = $state('');

  function update(control: HTMLInputElement) {
    const name = control.value.trim();
    if (name && !isDynamicTextBinding(name)) {
      error = 'Use up to 64 letters, digits or underscores, starting with a letter or underscore.';
      control.value = value ?? '';
      return;
    }
    error = '';
    if ((name || undefined) !== value) rename(name || undefined);
    control.value = value ?? '';
  }
</script>

<label class="property-line" title="Static text is fixed artwork. Dynamic text shows values that scripts set. Input text can also be typed into while the movie plays.">
  Text type
  <select aria-label="Text type" {disabled} value={kind} onchange={event => chooseKind(event.currentTarget.value as TextKind)}>
    <option value="static">Static text</option>
    <option value="dynamic">Dynamic text</option>
    <option value="input">Input text</option>
  </select>
</label>
{#if kind !== 'static'}
  {#if newText}
    <small class="hint">New {kind} text gets an instance name such as text1. Rename it once it is selected.</small>
  {:else}
    <label class="property-line">
      Instance name
      <input aria-label="Instance name" {disabled} value={value ?? ''} placeholder="Name"
        title='Scripts set it with splashText.set("name", "value"). Clear the name to make it static text.'
        onchange={(event) => update(event.currentTarget)} />
    </label>
  {/if}
{/if}
{#if error}<small role="alert">{error}</small>{/if}
