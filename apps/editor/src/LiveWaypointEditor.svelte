<script module lang="ts">
  export type { LiveWaypointPick } from './live-waypoint-drag';
</script>

<script lang="ts">
  import type { LiveWaypointPick } from './live-waypoint-drag';
  import WaypointEditor, { type WaypointEditorProps } from './WaypointEditor.svelte';
  import { rootWaypointEditor } from './waypoint-editor-kinds';
  let props: WaypointEditorProps<LiveWaypointPick> = $props();
</script>

<WaypointEditor {...props} kind={rootWaypointEditor} />
