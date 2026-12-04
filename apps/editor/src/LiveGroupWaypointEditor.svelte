<script module lang="ts">
  export type { LiveGroupWaypointPick } from './live-group-waypoint-drag';
</script>

<script lang="ts">
  import type { LiveGroupWaypointPick } from './live-group-waypoint-drag';
  import WaypointEditor, { type WaypointEditorProps } from './WaypointEditor.svelte';
  import { groupWaypointEditor } from './waypoint-editor-kinds';
  let props: WaypointEditorProps<LiveGroupWaypointPick> = $props();
</script>

<WaypointEditor {...props} kind={groupWaypointEditor} />
