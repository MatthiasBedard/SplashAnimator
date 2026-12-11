<script lang="ts">
  import { hasAudioPlaybackWindow, type AudioClip } from '../../../packages/document/src';
  import { PropButton, PropButtons, PropGroup, PropNote, PropRow } from './properties';
  // The selects and volume field reset themselves when an edit is refused, so they stay plain
  // fields inside the shared property rows.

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
 <PropGroup title="Sound">
  <PropRow label="Sound" tooltip="Library sound that starts at this keyframe." {disabled}>
    <select class="prop-select" bind:this={picker} aria-label="Library sound" value={multiple ? null : clip?.assetId ?? ''} {disabled}
      onchange={event => {
        if (!assign(event.currentTarget.value)) event.currentTarget.selectedIndex = multiple ? 1 : sounds.findIndex(sound => sound.id === clip?.assetId) + 1;
      }}>
      <option value="">No sound</option>
      {#if multiple}<option value={null} disabled>Multiple sounds — choose one</option>{/if}
      {#each sounds as sound (sound.id)}<option value={sound.id}>{sound.name}</option>{/each}
    </select>
  </PropRow>
  {#if clip}
    {@const current = clip}
    <PropRow label="Sync" tooltip="What happens when the sound starts while it is already playing." disabled={disabled || hasAudioPlaybackWindow(current)}>
      <select class="prop-select" aria-label={`Sound sync for ${name}`} value={current.startMode ?? 'overlap'}
        disabled={disabled || hasAudioPlaybackWindow(current)} onchange={event => changeSync(event.currentTarget, current)}>
        <option value="overlap">Allow overlap</option>
        <option value="if-idle">Start only if idle</option>
        <option value="event">Event</option>
        <option value="stream">Stream to next keyframe</option>
        {#if canStopEarlier}<option value="stop">Stop earlier instances</option>{/if}
      </select>
    </PropRow>
    <PropRow label="Volume" tooltip="Loudness of this clip, from 0% to 1600%." {disabled}>
      <input class="prop-text volume" type="number" min="0" max="1600" step="any" value={Math.abs(current.gain) * 100} {disabled}
        aria-label={`Volume (%) for ${name}`} onchange={event => applyVolume(event.currentTarget, current)}
        onkeydown={event => volumeKeys(event, current)} /><span class="prop-unit">%</span>
    </PropRow>
    {#if volumeError === current.id}<PropNote tone="warning"><span role="alert">Enter a volume from 0% to 1600%.</span></PropNote>{/if}
    <PropButtons>
      <PropButton aria-label={`Preview audio clip: ${name}`} disabled={previewDisabled}
        onclick={event => preview(current.id, name, event.currentTarget as HTMLButtonElement)}>Preview</PropButton>
      <PropButton aria-label={`Edit audio clip: ${name}`} {disabled} onclick={() => edit(current.id)}>Edit clip…</PropButton>
    </PropButtons>
  {/if}
 </PropGroup>
</section>

<style>
  .volume { width: 70px; }
</style>
