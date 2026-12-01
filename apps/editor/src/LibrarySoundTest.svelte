<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Asset } from '../../../packages/document/src';
  import { audioDirectory } from './storage';
  import { loadAudioAssetBuffer } from './audio-asset-buffer';

  let { asset, folder, disabled }: { asset: Asset; folder: string; disabled: boolean } = $props();
  let phase = $state<'idle' | 'loading' | 'playing' | 'paused'>('idle');
  let transportPending = $state(false);
  let status = $state(''), error = $state('');
  let volume = $state(100);
  type SoundTest = {
    context: AudioContext;
    controller: AbortController;
    timeout?: ReturnType<typeof setTimeout>;
    source?: AudioBufferSourceNode;
    gain?: GainNode;
  };
  let test: SoundTest | undefined;

  function stop() {
    const owner = test;
    if (!owner) return;
    test = undefined;
    phase = 'idle';
    transportPending = false;
    clearTimeout(owner.timeout);
    owner.controller.abort();
    if (owner.source) {
      owner.source.onended = null;
      try { owner.source.stop(); } catch { /* The sound may have already ended. */ }
      owner.source.disconnect();
    }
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
      owner = test = { context, controller };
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
      const source = context.createBufferSource();
      owner.source = source;
      source.buffer = buffer;
      const gain = context.createGain();
      owner.gain = gain;
      gain.gain.value = volume / 100;
      source.connect(gain);
      gain.connect(context.destination);
      source.onended = () => {
        if (test !== owner) return;
        stop();
        status = 'Sound test finished.';
      };
      source.start();
      phase = 'playing';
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
{/if}
<label class="test-volume">
  <input type="range" min="0" max="100" value={volume} {disabled} aria-label="Sound test volume"
    aria-valuetext={`${volume}%`} oninput={adjustVolume} />
  <span aria-hidden="true">{volume}%</span>
</label>
<span class="screen-reader-status" role="status">{status}</span>
{#if error}<small role="alert">{error}</small>{/if}

<style>
  .test-volume {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-variant-numeric: tabular-nums;
  }
  .test-volume input {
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
