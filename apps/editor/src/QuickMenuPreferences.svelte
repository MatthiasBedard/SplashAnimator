<script lang="ts">
  import {
    moveQuickMenuItem, quickMenuChoices, quickMenuFor, quickMenuTools, resetQuickMenuTool, toggleQuickMenuItem,
    type QuickMenuItem, type QuickMenuLayout, type QuickMenuTool,
  } from './quick-menu';
  import { TOOL_PROPERTY_DEFS, toolName } from './tool-properties';

  let { layout, change }: { layout: QuickMenuLayout; change: (next: QuickMenuLayout) => void } = $props();
  let tool = $state<QuickMenuTool>('select');
  const toolLabel = toolName;
  // Says what kind of item each one is, beside its name.
  const kinds = { action: 'button', readout: 'read only' } as Record<string, string>;
  const kind = (item: QuickMenuItem) => kinds[TOOL_PROPERTY_DEFS[item].type];
  const shown = $derived(quickMenuFor(layout, tool));
  const choices = $derived(quickMenuChoices(tool));
  const label = (item: QuickMenuItem) => choices.find(([id]) => id === item)?.[1] ?? item;
  const hidden = $derived(choices.filter(([id]) => !shown.includes(id)));
</script>

<div class="preference-fields quick-menu-preferences">
  <p class="hint">The Quick Menu above the stage shows some of the active tool's items: its settings, buttons and
    read-only values, the same ones as in the tool's property panel. Show or hide it from the Window menu.</p>
  <label>Tool <select aria-label="Quick Menu tool" bind:value={tool}>
    {#each quickMenuTools as id (id)}<option value={id}>{toolLabel(id)}</option>{/each}
  </select></label>
  {#if !choices.length}
    <p class="hint">{toolLabel(tool)} has no settings to show in the Quick Menu.</p>
  {:else}
    <h4>Shown, in order</h4>
    {#if !shown.length}<p class="hint">Nothing. The Quick Menu is empty for this tool.</p>{/if}
    <ol aria-label={`Quick Menu items for ${toolLabel(tool)}`}>
      {#each shown as item, index (item)}
        <li>
          <label><input type="checkbox" checked aria-label={`Show ${label(item)}`}
            onchange={() => change(toggleQuickMenuItem(layout, tool, item))} />{label(item)}{#if kind(item)}<span class="kind">{kind(item)}</span>{/if}</label>
          <span class="order">
            <button type="button" aria-label={`Move ${label(item)} earlier`} title="Move earlier" disabled={index === 0}
              onclick={() => change(moveQuickMenuItem(layout, tool, item, -1))}>↑</button>
            <button type="button" aria-label={`Move ${label(item)} later`} title="Move later" disabled={index === shown.length - 1}
              onclick={() => change(moveQuickMenuItem(layout, tool, item, 1))}>↓</button>
          </span>
        </li>
      {/each}
    </ol>
    {#if hidden.length}
      <h4>Hidden</h4>
      <ul aria-label={`Hidden Quick Menu items for ${toolLabel(tool)}`}>
        {#each hidden as [item, name] (item)}
          <li><label><input type="checkbox" aria-label={`Show ${name}`}
            onchange={() => change(toggleQuickMenuItem(layout, tool, item))} />{name}{#if kind(item)}<span class="kind">{kind(item)}</span>{/if}</label></li>
        {/each}
      </ul>
    {/if}
  {/if}
  <div class="actions">
    <button type="button" disabled={!(tool in layout)} onclick={() => change(resetQuickMenuTool(layout, tool))}>Restore defaults for {toolLabel(tool)}</button>
    <button type="button" disabled={!Object.keys(layout).length} onclick={() => change({})}>Restore all defaults</button>
  </div>
</div>

<style>
  h4 { margin: 10px 0 2px; font-size: .85em; text-transform: uppercase; opacity: .8; }
  ol, ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  li { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 30px; }
  li label { display: flex; align-items: center; gap: 8px; }
  .kind { font-size: .8em; opacity: .65; }
  .order { display: flex; gap: 4px; }
  .order button { width: 28px; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
</style>
