<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Action } from 'svelte/action';
  import type { HTMLDialogAttributes } from 'svelte/elements';
  import PopupHeader from './PopupHeader.svelte';
  import { showFocusedDialog, wrapDialogTab } from './dialog-focus';
  import { snapToPixels } from './pixel-snap';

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
  use:initialize={visible} use:snapToPixels {onkeydown}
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
  :where(.popup-body) {
    min-width: 0;
    overflow: auto;
    padding: 16px 20px;
  }
</style>
