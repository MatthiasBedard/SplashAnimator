<script lang="ts">
  import { hasAudioPlaybackWindow, type AudioClip } from '../../../packages/document/src';

  let { sounds, clip, multiple, disabled, previewDisabled, canStopEarlier, assign, stop, setVolume, setSync, preview, edit }: {
    sounds: { id: string; name: string }[];
    clip?: AudioClip;
    multiple: boolean;
    disabled: boolean;
    previewDisabled: boolean;
    canStopEarlier: boolean;
    assign: (assetId: string) => boolean;
    stop: (clip: AudioClip) => boolean;
    setVolume: (id: string, percent: number) => boolean;
    setSync: (id: string, mode: AudioClip['startMode']) => boolean;
    preview: (id: string, name: string, origin: HTMLButtonElement) => void;
    edit: (id: string) => void;
  } = $props();
  const name = $derived(sounds.find(sound => sound.id === clip?.assetId)?.name ?? '');
  let volumeError = $state<string>();
  let picker: HTMLSelectElement;
  function changeSync(select: HTMLSelectElement, current: AudioClip) {
    if (select.value === 'stop') {
      if (stop(current)) picker.focus({ preventScroll: true });
      else select.value = current.startMode ?? 'overlap';
      return;
    }
    const mode = select.value === 'overlap' ? undefined : select.value as AudioClip['startMode'];
    if (!setSync(current.id, mode)) select.value = current.startMode ?? 'overlap';
  }

  function applyVolume(input: HTMLInputElement, clip: AudioClip) {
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

  function volumeKeys(event: KeyboardEvent & { currentTarget: HTMLInputElement }, clip: AudioClip) {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.currentTarget.value = String(Math.abs(clip.gain) * 100);
      volumeError = undefined;
    } else applyVolume(event.currentTarget, clip);
  }

</script>

<section aria-label="Keyframe sound">
  <label>Sound
    <select bind:this={picker} aria-label="Library sound" value={multiple ? null : clip?.assetId ?? ''} {disabled}
      onchange={event => {
        if (!assign(event.currentTarget.value)) event.currentTarget.selectedIndex = multiple ? 1 : sounds.findIndex(sound => sound.id === clip?.assetId) + 1;
      }}>
      <option value="">No sound</option>
      {#if multiple}<option value={null} disabled>Multiple sounds — choose one</option>{/if}
      {#each sounds as sound (sound.id)}<option value={sound.id}>{sound.name}</option>{/each}
    </select>
  </label>
  {#if clip}
    {@const current = clip}
    <label>Sync
      <select aria-label={`Sound sync for ${name}`} value={current.startMode ?? 'overlap'}
        disabled={disabled || hasAudioPlaybackWindow(current)} onchange={event => changeSync(event.currentTarget, current)}>
        <option value="overlap">Allow overlap</option>
        <option value="if-idle">Start only if idle</option>
        <option value="event">Event (Test Movie)</option>
        <option value="stream">Stream to next keyframe</option>
        {#if canStopEarlier}<option value="stop">Stop earlier instances</option>{/if}
      </select>
    </label>
    <label>Volume %
      <input type="number" min="0" max="1600" step="any" value={Math.abs(current.gain) * 100} {disabled}
        aria-label={`Volume (%) for ${name}`} onchange={event => applyVolume(event.currentTarget, current)}
        onkeydown={event => volumeKeys(event, current)} />
    </label>
    {#if volumeError === current.id}<small role="alert">Enter a volume from 0% to 1600%.</small>{/if}
    <div class="actions">
      <button type="button" aria-label={`Preview audio clip: ${name}`} disabled={previewDisabled}
        onclick={event => preview(current.id, name, event.currentTarget)}>Preview</button>
      <button type="button" aria-label={`Edit audio clip: ${name}`} {disabled} onclick={() => edit(current.id)}>Edit clip…</button>
    </div>
  {/if}
</section>

<style>
  section { display: grid; gap: 6px; margin-top: 10px; }
  label { display: grid; grid-template-columns: 4.5em minmax(0, 1fr); align-items: center; gap: 6px; }
  select, input { width: 100%; min-width: 0; box-sizing: border-box; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; padding-inline-start: calc(4.5em + 6px); }
</style>
