<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import CameraSurface from './CameraSurface.svelte';
  import type { PreviewMeta, PreviewFrame } from './camera-preview';
  import type { Project } from '../../../packages/document/src';
  let { session }: { session: string } = $props();
  const channel = new BroadcastChannel('preview-' + untrack(() => session));
  let project = $state.raw<Project>(),
    exposure = $state.raw<PreviewFrame>(),
    meta = $state.raw<PreviewMeta>();
  onMount(() => {
    channel.onmessage = ({ data }) => {
      if (data.type === 'shutdown') window.close();
      if (data.type === 'preview') {
        if (data.project) project = data.project;
        if (data.exposure) exposure = data.exposure;
        meta = data.meta;
      }
    };
    channel.postMessage({ type: 'ready' });
    return () => channel.close();
  });
</script>

<div style="width:100vw;height:100vh">
  {#if project && exposure && meta}
    <CameraSurface
      {project}
      {exposure}
      {meta}
      finish={(value) => channel.postMessage({ type: 'move', value })}
      applyCurve={(value) => channel.postMessage({ type: 'curve', value })}
      failed={(message) => channel.postMessage({ type: 'error', message })}
      dock={() => channel.postMessage({ type: 'dock' })}
    />
  {/if}
</div>
