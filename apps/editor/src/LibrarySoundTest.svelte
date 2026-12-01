<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { Asset } from '../../../packages/document/src';
  import { audioDirectory } from './storage';
  import { loadAudioAssetBuffer } from './audio-asset-buffer';

  let { asset, folder, disabled }: { asset: Asset; folder: string; disabled: boolean } = $props();
  let active = $state(false), status = $state(''), error = $state('');
  type SoundTest = {
    context: AudioContext;
    controller: AbortController;
    timeout?: ReturnType<typeof setTimeout>;
    source?: AudioBufferSourceNode;
  };
  let test: SoundTest | undefined;

  function stop() {
    const owner = test;
    if (!owner) return;
    test = undefined;
    active = false;
    clearTimeout(owner.timeout);
    owner.controller.abort();
    if (owner.source) {
      owner.source.onended = null;
      try { owner.source.stop(); } catch { /* The sound may have already ended. */ }
      owner.source.disconnect();
    }
    void owner.context.close().catch(() => {});
  }

  onDestroy(stop);
  $effect(() => {
    if (disabled) {
      stop();
      status = '';
    }
  });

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
      active = true;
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
      source.connect(context.destination);
      source.onended = () => {
        if (test !== owner) return;
        stop();
        status = 'Sound test finished.';
      };
      source.start();
      status = `Testing ${audio.name}.`;
    } catch (cause) {
      if (owner && test !== owner) return;
      stop();
      status = '';
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }
</script>

<button type="button" {disabled} onclick={toggle}>{active ? 'Stop sound test' : 'Test sound'}</button>
<span class="screen-reader-status" role="status">{status}</span>
{#if error}<small role="alert">{error}</small>{/if}

<style>
  .screen-reader-status {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
