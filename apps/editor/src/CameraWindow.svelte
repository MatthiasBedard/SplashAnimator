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
  let curveDone: (() => void) | undefined;
  function applyCurve(value: import('./camera-curve-editor').CurveEdit) {
    return new Promise<void>((resolve) => {
      curveDone = resolve;
      channel.postMessage({ type: 'curve', value });
    });
  }
  onMount(() => {
    channel.onmessage = ({ data }) => {
      if (data.type === 'shutdown') window.close();
      if (data.type === 'curveDone') {
        curveDone?.();
        curveDone = undefined;
      }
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
      {applyCurve}
      failed={(message) => channel.postMessage({ type: 'error', message })}
      dock={() => channel.postMessage({ type: 'dock' })}
    />
  {/if}
</div>
