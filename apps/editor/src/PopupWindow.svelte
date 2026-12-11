<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Action } from 'svelte/action';
  import type { HTMLDialogAttributes } from 'svelte/elements';
  import PopupHeader from './PopupHeader.svelte';
  import { showFocusedDialog, wrapDialogTab } from './dialog-focus';
  import { snapToPixels } from './pixel-snap';
  import { movableWindow, startWindowResize } from './movable-window';

  const defaultTitleId = $props.id();
  let {
    dialog = $bindable(),
    title,
    titleId = defaultTitleId,
    close,
    closeDisabled = false,
    closeLabel,
    actions,
    focus,
    manage,
    visible = true,
    oncancel,
    onkeydown = wrapDialogTab,
    children,
    class: className = '',
    ...attributes
  }: Omit<HTMLDialogAttributes, 'children' | 'title'> & {
    dialog?: HTMLDialogElement;
    title: string;
    titleId?: string;
    close?: () => void;
    closeDisabled?: boolean;
    closeLabel?: string;
    actions?: Snippet;
    focus?: Parameters<typeof showFocusedDialog>[1];
    manage?: Action<HTMLDialogElement, boolean>;
    visible?: boolean;
    children?: Snippet;
  } = $props();

  function initialize(node: HTMLDialogElement, show: boolean) {
    if (manage) return manage(node, show);
    if (focus !== undefined) return showFocusedDialog(node, focus);
  }

  function requestClose() {
    if (closeDisabled) return;
    if (close) close();
    else dialog?.close();
  }
</script>

<dialog {...attributes} class={['popup-window', className]} bind:this={dialog}
  aria-labelledby={attributes['aria-label'] ? undefined : titleId}
  use:initialize={visible} use:snapToPixels use:movableWindow {onkeydown}
  oncancel={(event) => {
    if (closeDisabled) event.preventDefault();
    if (oncancel) oncancel(event);
    else if (close && !closeDisabled) {
      event.preventDefault();
      requestClose();
    }
  }}>
  <PopupHeader closeShortcut="Escape" {title} {titleId} {closeDisabled} {closeLabel} {actions} close={requestClose} />
  <div class="popup-body">{@render children?.()}</div>
  <!-- Drag to resize the window; the title bar moves it. -->
  <div class="popup-resize" aria-hidden="true" title="Drag to resize"
    onpointerdown={(event) => dialog && startWindowResize(event, dialog)}></div>
</dialog>

<style>
  :where(dialog.popup-window) {
    box-sizing: border-box;
    padding: 0;
    max-width: calc(100vw - 24px);
    max-height: calc(100dvh - 24px);
    overflow: clip;
  }
  :where(dialog.popup-window[open]) {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
  }
  :where(dialog.popup-window) > :global(.popup-header.movable) {
    cursor: move;
    user-select: none;
    touch-action: none;
  }
  .popup-resize {
    position: absolute;
    right: 0;
    bottom: 0;
    z-index: 5;
    width: 16px;
    height: 16px;
    cursor: nwse-resize;
    touch-action: none;
    background: linear-gradient(135deg, transparent 0 55%, currentColor 55% 62%, transparent 62% 72%,
      currentColor 72% 79%, transparent 79%);
    opacity: .45;
  }
  .popup-resize:hover { opacity: .85; }
  :where(.popup-body) {
    min-width: 0;
    overflow: auto;
    padding: 16px 20px;
  }
</style>
