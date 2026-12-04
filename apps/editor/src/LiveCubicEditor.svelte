<script module lang="ts">
  export type { LiveCubicStageHooks } from './CubicEditor.svelte';
</script>

<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import CubicEditor from './CubicEditor.svelte';
  import {
    captureLiveCubicControls,
    prepareLiveCubicControlPositions,
  } from '../../../packages/animation/src/live-cubic-controls';
  import { createLiveCubicDrag } from './live-cubic-drag';
  let props: Omit<ComponentProps<typeof CubicEditor>, 'kind'> = $props();
  const kind = {
    noun: 'live curve',
    draft: 'curve',
    capture: captureLiveCubicControls,
    prepare: prepareLiveCubicControlPositions,
    createDrag: createLiveCubicDrag,
  };
</script>

<CubicEditor {...props} {kind} />
