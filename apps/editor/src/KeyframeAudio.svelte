<script lang="ts">
  import { tick } from 'svelte';
  import type { AudioClip } from '../../../packages/document/src';

  let { sounds, clips, disabled, addDisabled, add, edit, remove }: {
    sounds: { id: string; name: string }[];
    clips: { id: string; name: string; number: number; startMode?: AudioClip['startMode'] }[];
    disabled: boolean;
    addDisabled: boolean;
    add: (id: string, startMode: AudioClip['startMode']) => boolean;
    edit: (id?: string) => void;
    remove: (id: string) => boolean;
  } = $props();

  let chosenSound = $state('');
  let sync = $state<'overlap' | 'if-idle'>('overlap');
  let picker: HTMLSelectElement;

  function placeSound(event: SubmitEvent) {
    event.preventDefault();
    if (disabled || addDisabled || !chosenSound || !add(chosenSound, sync === 'if-idle' ? sync : undefined)) return;
    chosenSound = '';
    sync = 'overlap';
    picker.focus({ preventScroll: true });
  }

  async function removeSound(id: string) {
    if (disabled || !remove(id)) return;
    await tick();
    picker?.focus({ preventScroll: true });
  }
</script>

<section aria-label="Keyframe sound">
  <h4>Sound</h4>
  {#each clips.slice(0, 8) as clip (clip.id)}
    {@const label = clips.length > 1 ? `${clip.name} (clip ${clip.number})` : clip.name}
    <div class="clip">
      <span>{label}{#if clip.startMode === 'if-idle'}<small>Start only if idle</small>{/if}</span>
      <div class="actions">
        <button type="button" aria-label={`Edit audio clip: ${label}`} {disabled} onclick={() => edit(clip.id)}>Edit</button>
        <button type="button" aria-label={`Remove audio clip: ${label}`} {disabled} onclick={() => removeSound(clip.id)}>Remove</button>
      </div>
    </div>
  {/each}
  {#if clips.length > 8}
    <button type="button" {disabled} onclick={() => edit()}>Edit all audio clips…</button>
  {/if}
  <form onsubmit={placeSound}>
    <select class="sound-picker" aria-label="Library sound" bind:this={picker} bind:value={chosenSound} disabled={disabled || addDisabled}>
      <option value="" disabled>Choose Library sound…</option>
      {#each sounds as sound (sound.id)}
        <option value={sound.id}>{sound.name}</option>
      {/each}
    </select>
    <label>Sync<select aria-label="Sound sync mode" bind:value={sync} disabled={disabled || addDisabled}>
      <option value="overlap">Allow overlap</option>
      <option value="if-idle">Start only if idle</option>
    </select></label>
    <button type="submit" disabled={disabled || addDisabled || !chosenSound}>Add sound</button>
  </form>
</section>

<style>
  section { display: grid; gap: 6px; margin-top: 10px; }
  h4 { margin: 0; }
  .clip, .actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .clip { justify-content: space-between; overflow-wrap: anywhere; }
  form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }
  .sound-picker { grid-column: 1 / -1; }
  label { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 6px; }
  select { min-width: 0; }
  small { display: block; }
  button { overflow-wrap: anywhere; }
</style>
