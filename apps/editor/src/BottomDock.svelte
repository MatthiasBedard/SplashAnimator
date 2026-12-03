<script lang="ts">
  import { removableDockTab, type TabMenu } from './removable-dock-tab';
  import type { Snippet } from 'svelte';
  import { BOTTOM_DOCK_HEADER_HEIGHT } from './workspace-sizes';

  let {
    tabs, active, collapsed, select, toggle, divider, tabMenu,
  }: {
    tabs: readonly { id: string; label: string; content: Snippet; remove?: () => void }[];
    active: string;
    collapsed: boolean;
    select: (id: string) => void;
    toggle: () => void;
    divider: Snippet;
    tabMenu: TabMenu;
  } = $props();

  const tabId = (id: string) => `timeline-${id}-tab`;
  const panelId = (id: string) => `timeline-${id}-panel`;
  const toggleLabel = $derived(collapsed ? 'Expand timeline dock' : 'Collapse timeline dock');

  function moveTab(event: KeyboardEvent, id: string) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const index = tabs.findIndex(tab => tab.id === id);
    let next: number;
    switch (event.key) {
      case 'Home': next = 0; break;
      case 'End': next = tabs.length - 1; break;
      case 'ArrowLeft': next = (index + tabs.length - 1) % tabs.length; break;
      case 'ArrowRight': next = (index + 1) % tabs.length; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    select(tabs[next].id);
    document.getElementById(tabId(tabs[next].id))?.focus();
  }

  function stopActivationShortcut(event: KeyboardEvent) {
    if ((event.key === 'Enter' || event.key === ' ') &&
        !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey)
      event.stopPropagation();
  }
</script>

<div class="bottom-dock">
  {#if !collapsed}{@render divider()}{/if}
  <div class="dock-strip" style:height={`${BOTTOM_DOCK_HEADER_HEIGHT}px`}>
    <div class="dock-tabs" data-script-panel role="tablist" aria-label="timeline workspace">
      {#each tabs as tab (tab.id)}
        <button
          {@attach tab.remove && removableDockTab(tabMenu, tab.remove)}
          id={tabId(tab.id)}
          type="button"
          role="tab"
          aria-selected={active === tab.id}
          aria-controls={panelId(tab.id)}
          tabindex={active === tab.id ? 0 : -1}
          onclick={() => select(tab.id)}
          onkeydown={event => { stopActivationShortcut(event); moveTab(event, tab.id); }}
        >{tab.label}</button>
      {/each}
    </div>
    <button type="button" class="timeline-dock-toggle" aria-label={toggleLabel} title={toggleLabel}
      aria-expanded={!collapsed} aria-controls="timeline-dock-body"
      onkeydown={stopActivationShortcut} onclick={toggle}>
      <svg aria-hidden="true" class:up={collapsed} width="16" height="16" viewBox="0 0 16 16"
        fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
        <path d="m4 4 4 4 4-4M4 8l4 4 4-4" />
      </svg>
    </button>
  </div>
  <div id="timeline-dock-body" class="dock-content" hidden={collapsed}>
    {#each tabs as tab (tab.id)}
      <div class="dock-panel" role="tabpanel" id={panelId(tab.id)}
        aria-labelledby={tabId(tab.id)} hidden={active !== tab.id}>
        {@render tab.content()}
      </div>
    {/each}
  </div>
</div>

<style>
  .bottom-dock {
    position: relative;
    flex: none;
    min-width: 0;
  }
  .dock-strip {
    display: flex;
    align-items: center;
    gap: 4px;
    padding-inline: 4px;
    background: #2c2f38;
    border-top: 1px solid #1e2128;
  }
  .dock-strip .dock-tabs {
    align-self: stretch;
    flex: 1;
    min-width: 0;
    flex-wrap: nowrap;
    padding: 2px 0 0;
    overflow-x: auto;
    scrollbar-width: none;
    white-space: nowrap;
  }
  .timeline-dock-toggle {
    display: grid;
    flex: none;
    place-items: center;
  }
  .timeline-dock-toggle .up { transform: rotate(180deg); }
  .dock-content { height: var(--timeline-height, 267px); }
  .dock-panel { height: 100%; }
</style>
