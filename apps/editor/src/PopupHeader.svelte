<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    title,
    titleId,
    close,
    closeDisabled = false,
    closeLabel = 'Close dialog',
    closeShortcut,
    actions,
  }: {
    title: string;
    titleId?: string;
    close?: () => void;
    closeDisabled?: boolean;
    closeLabel?: string;
    closeShortcut?: string;
    actions?: Snippet;
  } = $props();
</script>

<header class="popup-header">
  <h2 id={titleId} {title}>{title}</h2>
  {#if actions}{@render actions()}{/if}
  {#if close}<button type="button" class="dialog-close" aria-label={closeLabel} title={closeShortcut ? `${closeLabel} (${closeShortcut})` : closeLabel}
    disabled={closeDisabled} onclick={close}>×</button>{/if}
</header>

<style>
  .popup-header {
    position: sticky;
    inset-block-start: 0;
    z-index: 4;
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    min-height: 42px;
    padding: 4px 8px;
    background: var(--surface-dark, #2b2e38);
    border-bottom: 1px solid var(--accent-divider, #60636d);
  }
  :global(.popup-window) > .popup-header {
    position: static;
    padding-inline-start: 16px;
  }
  .popup-header h2 {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    margin: 0;
    font-size: 18px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .popup-header .dialog-close {
    flex: none;
    min-width: 34px;
    min-height: 34px;
    padding: 0;
    color: inherit;
    font-size: 22px;
    line-height: 1;
  }
</style>
