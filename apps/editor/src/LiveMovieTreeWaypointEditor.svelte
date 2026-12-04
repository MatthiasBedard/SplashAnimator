<script module lang="ts">
  export type { LiveMovieTreeWaypointPick } from './live-movie-tree-waypoint-drag';
</script>

<script lang="ts">
  import type { LiveMovieTreeWaypointPick } from './live-movie-tree-waypoint-drag';
  import WaypointEditor, { type WaypointEditorProps } from './WaypointEditor.svelte';
  import { movieTreeWaypointEditor } from './waypoint-editor-kinds';
  let props: WaypointEditorProps<LiveMovieTreeWaypointPick> = $props();
</script>

<WaypointEditor {...props} kind={movieTreeWaypointEditor} />
