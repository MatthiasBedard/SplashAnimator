<script module lang="ts">
  import type { LiveCubicStageHooks } from './LiveCubicEditor.svelte';
  export type LiveMovieTreeCubicStageHooks = LiveCubicStageHooks;
</script>

<script lang="ts">
  import type { ComponentProps } from 'svelte';
  import CubicEditor, { type CubicEditorKind } from './CubicEditor.svelte';
  import {
    captureLiveMovieTreeCubicControls,
    prepareLiveMovieTreeCubicControlPositions,
  } from '../../../packages/animation/src/live-movie-tree-cubic-controls';
  import { createLiveMovieTreeCubicDrag } from './live-movie-tree-cubic-drag';
  let props: Omit<ComponentProps<typeof CubicEditor>, 'kind'> = $props();
  // Structurally identical to the root controls; only ownership resolution differs.
  const kind: CubicEditorKind = {
    noun: 'nested movie curve',
    draft: 'nested movie curve',
    capture: captureLiveMovieTreeCubicControls,
    prepare: prepareLiveMovieTreeCubicControlPositions,
    createDrag: createLiveMovieTreeCubicDrag,
  };
</script>

<CubicEditor {...props} {kind} />
