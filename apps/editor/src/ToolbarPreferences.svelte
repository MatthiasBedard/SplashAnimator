<script lang="ts">
  import { tools } from '../../../packages/interaction/src';
  import ToolIcon from './ToolIcon.svelte';
  import {
    moveToolbarTool, setToolbarToolShown, TOOLBAR_DEFAULTS, type ToolbarIconSize, type ToolbarLayout,
  } from './toolbar-layout';

  // Preferences → Toolbar: which tools the left toolbar shows, their order and size.
  let { layout, change }: { layout: ToolbarLayout; change: (next: ToolbarLayout) => void } = $props();
  const label = (id: string) => tools.find(tool => tool.id === id)?.label ?? id;
  const shown = $derived(layout.order.length - layout.hidden.length);
</script>

<div class="preference-fields">
  <label title="Size of the tool buttons and their icons.">Icon size
    <select aria-label="Toolbar icon size" value={layout.iconSize}
      onchange={event => change({ ...layout, iconSize: event.currentTarget.value as ToolbarIconSize })}>
      <option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option>
    </select></label>
  <label title="Automatic fits as many columns as the toolbar's width allows; drag its edge to widen it.">Columns
    <select aria-label="Toolbar columns" value={String(layout.columns)}
      onchange={event => change({ ...layout, columns: Number(event.currentTarget.value) as ToolbarLayout['columns'] })}>
      <option value="0">Automatic</option><option value="1">1</option><option value="2">2</option><option value="3">3</option>
    </select></label>
  <label title="Fill and stroke color wells, No stroke and Simplify artwork, under the tools.">Show color controls
    <input type="checkbox" aria-label="Show toolbar color controls" checked={layout.showColors}
      onchange={event => change({ ...layout, showColors: event.currentTarget.checked })} /></label>
  <label title="The OBJ or MERGE label for the current drawing mode, at the bottom of the toolbar.">Show drawing mode
    <input type="checkbox" aria-label="Show toolbar drawing mode" checked={layout.showMode}
      onchange={event => change({ ...layout, showMode: event.currentTarget.checked })} /></label>
</div>
<h4>Tools</h4>
<p class="hint">Untick a tool to take it off the toolbar; its keyboard shortcut still chooses it. {shown} of {layout.order.length} shown.</p>
<ol aria-label="Toolbar tools">
  {#each layout.order as id, index (id)}
    {@const name = label(id)}
    <li class:off={layout.hidden.includes(id)}>
      <label title={id === 'select' ? 'Selection always stays on the toolbar.' : undefined}>
        <input type="checkbox" aria-label={`Show ${name}`} checked={!layout.hidden.includes(id)} disabled={id === 'select'}
          onchange={event => change(setToolbarToolShown(layout, id, event.currentTarget.checked))} />
        <span class="icon"><ToolIcon tool={id} /></span>{name}
      </label>
      <span class="order">
        <button type="button" aria-label={`Move ${name} up`} title="Move up" disabled={index === 0}
          onclick={() => change(moveToolbarTool(layout, id, -1))}>↑</button>
        <button type="button" aria-label={`Move ${name} down`} title="Move down" disabled={index === layout.order.length - 1}
          onclick={() => change(moveToolbarTool(layout, id, 1))}>↓</button>
      </span>
    </li>
  {/each}
</ol>
<div class="actions">
  <button type="button" onclick={() => change({ ...TOOLBAR_DEFAULTS, order: [...TOOLBAR_DEFAULTS.order] })}>Restore toolbar defaults</button>
</div>

<style>
  h4 { margin: 10px 0 2px; font-size: .85em; text-transform: uppercase; opacity: .8; }
  ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  li { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 30px; }
  li.off { opacity: .6; }
  li label { display: flex; align-items: center; gap: 8px; }
  .icon { display: inline-grid; place-items: center; width: 24px; height: 24px; }
  .order { display: flex; gap: 4px; }
  .order button { width: 28px; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
</style>
