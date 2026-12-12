<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import CameraViewport from './CameraViewport.svelte';
  import type { PreviewState } from './camera-preview';
  let { session }: { session: string } = $props();
  const channel = new BroadcastChannel('preview-' + untrack(() => session));
  let view = $state.raw<PreviewState>(),
    canvas = $state<HTMLCanvasElement>(),
    observer = $state(false);
  onMount(() => {
    channel.onmessage = async ({ data }) => {
      if (data.type === 'shutdown') {
        window.close();
        return;
      }
      if (data.type !== 'frame') return;
      view = data.view;
      observer = data.observer;
      await tick();
      if (!canvas) return;
      const image: ImageData = data.image;
      if (canvas.width !== image.width || canvas.height !== image.height) {
        canvas.width = image.width;
        canvas.height = image.height;
      }
      canvas.getContext('2d')!.putImageData(image, 0, 0);
    };
    channel.postMessage({ type: 'ready' });
    return () => channel.close();
  });
</script>

<div style="width:100vw;height:100vh">
  {#if view}
    <CameraViewport
      {view}
      {observer}
      bind:canvas
      update={(value) => channel.postMessage({ type: 'move', value })}
      dock={() => channel.postMessage({ type: 'dock' })}
    />
  {/if}
</div>
