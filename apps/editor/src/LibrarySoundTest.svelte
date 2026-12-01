<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Asset } from '../../../packages/document/src';
  import { audioDirectory } from './storage';
  import { loadAudioAssetBuffer } from './audio-asset-buffer';

  let { asset, folder, disabled }: { asset: Asset; folder: string; disabled: boolean } = $props();
  let phase = $state<'idle' | 'loading' | 'playing' | 'paused'>('idle');
  let transportPending = $state(false);
  let status = $state(''), error = $state('');
  let volume = $state(100), position = $state(0);
  const lastPosition = $derived(asset.audio ? (asset.audio.frames - 1) / asset.audio.sampleRate : 0);
  type SoundTest = {
    context: AudioContext;
    controller: AbortController;
    timeout?: ReturnType<typeof setTimeout>;
    animation?: number;
    startedAt: number;
    offset: number;
    source?: AudioBufferSourceNode;
    gain?: GainNode;
  };
  let test: SoundTest | undefined;

  function stopSource(owner: SoundTest) {
    const source = owner.source;
    owner.source = undefined;
    if (!source) return;
    source.onended = null;
    try { source.stop(); } catch { /* The sound may have already ended. */ }
    source.disconnect();
  }

  function startSource(owner: SoundTest, buffer: AudioBuffer, gain: GainNode, offset: number) {
    stopSource(owner);
    const source = owner.context.createBufferSource();
    owner.source = source;
    owner.startedAt = owner.context.currentTime;
    owner.offset = offset;
    source.buffer = buffer;
    source.connect(gain);
    source.onended = () => {
      if (test !== owner || owner.source !== source) return;
      stop();
      status = 'Sound test finished.';
    };
    source.start(owner.startedAt, offset);
  }

  function followPosition(owner: SoundTest) {
    if (test !== owner) return;
    position = Math.min(lastPosition, owner.offset + Math.max(0, owner.context.currentTime - owner.startedAt));
    if (phase === 'playing') owner.animation = requestAnimationFrame(() => followPosition(owner));
  }

  function stop() {
    const owner = test;
    if (!owner) return;
    test = undefined;
    phase = 'idle';
    transportPending = false;
    position = 0;
    clearTimeout(owner.timeout);
    if (owner.animation !== undefined) cancelAnimationFrame(owner.animation);
    owner.controller.abort();
    stopSource(owner);
    owner.gain?.disconnect();
    void owner.context.close().catch(() => {});
  }

  onDestroy(stop);
  $effect(() => {
    if (disabled) {
      stop();
      status = '';
    }
  });

  function adjustVolume(event: Event & { currentTarget: HTMLInputElement }) {
    volume = event.currentTarget.valueAsNumber;
    const owner = test;
    owner?.gain?.gain.setTargetAtTime(volume / 100, owner.context.currentTime, 0.015);
  }

  function seek(event: Event & { currentTarget: HTMLInputElement }) {
    const owner = test;
    const buffer = owner?.source?.buffer;
    const requested = event.currentTarget.valueAsNumber;
    if (disabled || transportPending || !owner?.gain || !buffer || !Number.isFinite(requested)) return;
    const sample = Math.max(0, Math.min(buffer.length - 1, Math.round(requested * buffer.sampleRate)));
    try {
      const offset = sample / buffer.sampleRate;
      startSource(owner, buffer, owner.gain, offset);
      position = offset;
    } catch (cause) {
      stop();
      status = '';
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  async function togglePause() {
    const owner = test;
    if (disabled || !owner?.source || transportPending) return;
    const resume = phase === 'paused';
    transportPending = true;
    try {
      if (resume) await owner.context.resume();
      else await owner.context.suspend();
      if (test !== owner) return;
      if (owner.context.state !== (resume ? 'running' : 'suspended'))
        throw Error(resume ? 'Could not resume the sound test.' : 'Could not pause the sound test.');
      phase = resume ? 'playing' : 'paused';
      if (owner.animation !== undefined) cancelAnimationFrame(owner.animation);
      followPosition(owner);
      status = resume ? 'Sound test resumed.' : 'Sound test paused.';
    } catch (cause) {
      if (test !== owner) return;
      stop();
      status = '';
      error = cause instanceof Error ? cause.message : String(cause);
    } finally {
      if (test === owner) transportPending = false;
    }
  }

  async function toggle() {
    if (disabled) return;
    if (test) {
      stop();
      status = 'Sound test stopped.';
      return;
    }
    error = '';
    let owner: SoundTest | undefined;
    try {
      const audio = asset.audio;
      if (!audio) return;
      const context = new AudioContext();
      const controller = new AbortController();
      owner = test = { context, controller, startedAt: 0, offset: 0 };
      phase = 'loading';
      status = `Loading ${audio.name}…`;
      owner.timeout = setTimeout(() => {
        if (test !== owner) return;
        stop();
        status = '';
        error = 'The sound test timed out.';
      }, 10000);
      // Unlock the audio device in the same gesture that starts the test.
      const [buffer] = await Promise.all([
        loadAudioAssetBuffer(context, asset, audioDirectory(folder).readAudio, controller.signal),
        context.resume(),
      ]);
      if (test !== owner) return;
      if (context.state !== 'running') throw Error('The audio device did not start.');
      clearTimeout(owner.timeout);
      const gain = context.createGain();
      owner.gain = gain;
      gain.gain.value = volume / 100;
      gain.connect(context.destination);
      startSource(owner, buffer, gain, 0);
      phase = 'playing';
      followPosition(owner);
      status = `Testing ${audio.name}.`;
    } catch (cause) {
      if (owner && test !== owner) return;
      stop();
      status = '';
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }
</script>

<button type="button" {disabled} onclick={toggle}>{phase === 'idle' ? 'Test sound' : 'Stop sound test'}</button>
{#if phase === 'playing' || phase === 'paused'}
  <button type="button" {disabled} aria-disabled={transportPending || undefined} onclick={togglePause}>
    {phase === 'paused' ? 'Resume sound test' : 'Pause sound test'}
  </button>
  {#if lastPosition > 0}
    <label class="test-position">
      <input type="range" min="0" max={lastPosition} step="any" value={position} {disabled}
        aria-label="Sound test position" aria-valuetext={`${position.toFixed(3)} seconds`}
        aria-disabled={transportPending || undefined} oninput={seek} />
      <span aria-hidden="true">{position.toFixed(3)} s</span>
    </label>
  {/if}
{/if}
<label class="test-volume">
  <input type="range" min="0" max="100" value={volume} {disabled} aria-label="Sound test volume"
    aria-valuetext={`${volume}%`} oninput={adjustVolume} />
  <span aria-hidden="true">{volume}%</span>
</label>
<span class="screen-reader-status" role="status">{status}</span>
{#if error}<small role="alert">{error}</small>{/if}

<style>
  .test-volume, .test-position {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-variant-numeric: tabular-nums;
  }
  .test-volume input, .test-position input {
    width: 72px;
    margin: 0;
  }
  .test-volume span {
    min-width: 4ch;
  }
  .screen-reader-status {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
