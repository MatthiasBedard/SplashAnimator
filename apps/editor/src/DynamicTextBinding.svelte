<script lang="ts">
  import { isDynamicTextBinding } from '../../../packages/document/src/dynamic-text';
  import type { TextKind } from './text-kind';
  import { PropChoice, PropNote, PropRow } from './properties';
  const kinds = [
    { value: 'static', label: 'Static text' },
    { value: 'dynamic', label: 'Dynamic text' },
    { value: 'input', label: 'Input text' },
  ] as const;
  const nameId = $props.id();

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

<PropChoice label="Text type" ariaLabel="Text type" {disabled} value={kind} options={kinds}
  tooltip="Static text is fixed artwork. Dynamic text shows values that scripts set. Input text can also be typed into while the movie plays."
  onchange={next => chooseKind(next)} />
{#if kind !== 'static'}
  {#if newText}
    <PropNote>New {kind} text gets an instance name such as text1. Rename it once it is selected.</PropNote>
  {:else}
    <PropRow label="Instance name" forId={nameId} {disabled}
      tooltip='Scripts set it with splashText.set("name", "value"). Clear the name to make it static text.'>
      <input id={nameId} class="prop-text" aria-label="Instance name" {disabled} value={value ?? ''} placeholder="Name"
        onchange={(event) => update(event.currentTarget)} />
    </PropRow>
  {/if}
{/if}
{#if error}<PropNote tone="warning"><span role="alert">{error}</span></PropNote>{/if}
