<script lang="ts">
  import { tick } from 'svelte';
  import type { AudioClip } from '../../../packages/document/src';

  type LibrarySound = { id: string; name: string };
  type KeyframeClip = { id: string; name: string; number: number; gain: number; playbackWindow: boolean; startMode?: AudioClip['startMode'] };
  let { sounds, stoppableSounds, clips, disabled, previewDisabled, addDisabled, add, stop, setVolume, setSync, preview, edit, remove }: {
    sounds: LibrarySound[];
    stoppableSounds: LibrarySound[];
    clips: KeyframeClip[];
    disabled: boolean;
    previewDisabled: boolean;
    addDisabled: boolean;
    add: (id: string, startMode: AudioClip['startMode']) => boolean;
    stop: (id: string) => boolean;
    setVolume: (id: string, percent: number) => boolean;
    setSync: (id: string, startMode: AudioClip['startMode']) => boolean;
    preview: (id: string, label: string, origin: HTMLButtonElement) => void;
    edit: (id?: string) => void;
    remove: (id: string) => boolean;
  } = $props();

  let chosenSound = $state('');
  let sync = $state<'overlap' | NonNullable<AudioClip['startMode']> | 'stop'>('overlap');
  let picker: HTMLSelectElement;
  let volumeError = $state<string>();
  const stopping = $derived(sync === 'stop');
  const availableSounds = $derived(stopping ? stoppableSounds : sounds);
  const pickerDisabled = $derived(disabled || (!stopping && addDisabled));
  const actionDisabled = $derived(pickerDisabled || !availableSounds.some(sound => sound.id === chosenSound));

  function applySound(event: SubmitEvent) {
    event.preventDefault();
    if (actionDisabled) return;
    const applied = sync === 'stop' ? stop(chosenSound) : add(chosenSound, sync === 'overlap' ? undefined : sync);
    if (!applied) return;
    chosenSound = '';
    sync = 'overlap';
    picker.focus({ preventScroll: true });
  }

  function applyVolume(input: HTMLInputElement, clip: KeyframeClip) {
    if (disabled) return;
    const percent = input.valueAsNumber;
    const saved = Math.abs(clip.gain) * 100;
    if (!Number.isFinite(percent) || percent < 0 || percent > 1600) {
      input.value = String(saved);
      volumeError = clip.id;
      return;
    }
    volumeError = undefined;
    if (percent !== saved && !setVolume(clip.id, percent)) input.value = String(saved);
  }

  function volumeKeys(event: KeyboardEvent & { currentTarget: HTMLInputElement }, clip: KeyframeClip) {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.currentTarget.value = String(Math.abs(clip.gain) * 100);
      volumeError = undefined;
    } else applyVolume(event.currentTarget, clip);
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
      <span>{label}</span>
      <label>Sync
        <select aria-label={`Sound sync for ${label}`} value={clip.startMode ?? 'overlap'} disabled={disabled || clip.playbackWindow}
          onchange={event => {
            const select = event.currentTarget;
            const mode = select.value === 'if-idle' || select.value === 'event' || select.value === 'stream' ? select.value : undefined;
            if (!setSync(clip.id, mode)) select.value = clip.startMode ?? 'overlap';
          }}>
          <option value="overlap">Allow overlap</option>
          <option value="if-idle">Start only if idle</option>
          <option value="event">Event (Test Movie)</option>
          <option value="stream">Stream to next keyframe</option>
        </select>
      </label>
      <label class="clip-volume">Volume %
        <input type="number" min="0" max="1600" step="any" value={Math.abs(clip.gain) * 100} {disabled}
          aria-label={`Volume (%) for ${label}`} onchange={event => applyVolume(event.currentTarget, clip)}
          onkeydown={event => volumeKeys(event, clip)} />
      </label>
      <div class="actions">
        <button type="button" aria-label={`Preview audio clip: ${label}`} disabled={previewDisabled}
          onclick={event => preview(clip.id, label, event.currentTarget)}>Preview</button>
        <button type="button" aria-label={`Edit audio clip: ${label}`} {disabled} onclick={() => edit(clip.id)}>Edit</button>
        <button type="button" aria-label={`Remove audio clip: ${label}`} {disabled} onclick={() => removeSound(clip.id)}>Remove</button>
      </div>
      {#if volumeError === clip.id}<small class="volume-error" role="alert">Enter a volume from 0% to 1600%.</small>{/if}
    </div>
  {/each}
  {#if clips.length > 8}
    <button type="button" {disabled} onclick={() => edit()}>Edit all audio clips…</button>
  {/if}
  <form onsubmit={applySound}>
    <select class="sound-picker" aria-label="Library sound" bind:this={picker} bind:value={chosenSound} disabled={pickerDisabled}>
      <option value="" disabled>{stopping && !availableSounds.length ? 'No earlier sounds to stop' : 'Choose Library sound…'}</option>
      {#each availableSounds as sound (sound.id)}
        <option value={sound.id}>{sound.name}</option>
      {/each}
    </select>
    <label>Sync<select aria-label="Sound sync mode" bind:value={sync} {disabled}>
      <option value="overlap">Allow overlap</option>
      <option value="if-idle">Start only if idle</option>
      <option value="event">Event (Test Movie)</option>
      <option value="stream">Stream to next keyframe</option>
      <option value="stop">Stop earlier instances</option>
    </select></label>
    <button type="submit" disabled={actionDisabled}>{stopping ? 'Stop sound' : 'Add sound'}</button>
  </form>
</section>

<style>
  section { display: grid; gap: 6px; margin-top: 10px; }
  h4 { margin: 0; }
  .clip, .actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .clip-volume { grid-template-columns: auto 5em; }
  .clip-volume input { width: 100%; min-width: 0; box-sizing: border-box; }
  .volume-error { flex-basis: 100%; }
  .clip { justify-content: space-between; overflow-wrap: anywhere; }
  form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }
  .sound-picker { grid-column: 1 / -1; }
  label { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 6px; }
  select { min-width: 0; }
  small { display: block; }
  button { overflow-wrap: anywhere; }
</style>
