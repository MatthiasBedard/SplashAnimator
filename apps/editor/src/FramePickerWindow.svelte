<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import FramePicker from './FramePicker.svelte';
  import { loadFramePickerSettings, type FramePickerSettings } from './frame-picker-settings';
  import { framePickerChannel, type FramePickerWindowState } from './frame-picker-window';

  /** The Frame Picker in its own desktop window. The editor window draws the screenshots and sends them here. */
  let { session }: { session: string } = $props();
  const channel = new BroadcastChannel(framePickerChannel(untrack(() => session)));
  let view = $state.raw<FramePickerWindowState>();
  let settings = $state<FramePickerSettings>(loadFramePickerSettings());
  let tick = $state(0);
  // Object URLs only; `tick` tells the view when they change.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const urls = new Map<string, string>();
  let version: string | undefined;
  let applying = false;

  function clear() {
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  }
  function thumbnail(frame: number, size: number) {
    // The exact size, else any size until it arrives.
    return urls.get(size + ':' + frame) ?? urls.get('256:' + frame) ?? urls.get('128:' + frame) ?? urls.get('64:' + frame);
  }
  $effect(() => {
    const snapshot = $state.snapshot(settings);
    if (!applying && view) channel.postMessage({ type: 'settings', settings: snapshot });
  });
  onMount(() => {
    channel.onmessage = ({ data }) => {
      if (data?.type === 'state') {
        const next = data.state as FramePickerWindowState;
        if (next.version !== version) { clear(); version = next.version; tick++; }
        applying = true;
        settings = next.settings;
        view = next;
        queueMicrotask(() => (applying = false));
      } else if (data?.type === 'thumbnail' && data.version === version && data.blob instanceof Blob) {
        const key = data.size + ':' + data.frame;
        const old = urls.get(key);
        if (old) URL.revokeObjectURL(old);
        urls.set(key, URL.createObjectURL(data.blob));
        tick++;
      } else if (data?.type === 'shutdown') {
        window.close();
      }
    };
    channel.postMessage({ type: 'ready' });
    return () => { clear(); channel.close(); };
  });
</script>

{#if view}
  <FramePicker
    title={view.title}
    message={view.message}
    cells={view.cells}
    bind:settings
    pinned={view.pinned}
    canPin={view.canPin}
    canPick={view.canPick}
    current={view.current}
    {thumbnail}
    {tick}
    visible={(frames, size) => channel.postMessage({ type: 'visible', frames, size })}
    pick={(frame) => channel.postMessage({ type: 'pick', frame })}
    pin={() => channel.postMessage({ type: 'pin' })}
    refresh={() => channel.postMessage({ type: 'refresh' })}
  >
    {#snippet extraActions()}
      <button type="button" class="dock" title="Put the Frame Picker back inside the app" onclick={() => channel.postMessage({ type: 'dock' })}>Return to app</button>
    {/snippet}
  </FramePicker>
{/if}

<style>
  :global(html), :global(body), :global(#app) { height: 100%; margin: 0; }
</style>
