<script lang="ts">
  import { shortcutTooltip } from './editor-shortcuts';
  import { onMount, tick } from 'svelte';
  export type ContextAction = { label: string; shortcut?: string; disabled?: boolean; run: () => void };
  type Branch = { label: string; children: ContextAction[] };
  export type ContextEntry = ContextAction | Branch;
  let { x, y, items, close }: { x: number; y: number; items: ContextEntry[]; close: () => void } =
    $props();
  let element: HTMLDivElement;
  let left = $state(0),
    top = $state(0);
  let branch = $state.raw<Branch>();
  let trigger: HTMLButtonElement;
  let submenu = $state<HTMLDivElement>();
  let childLeft = $state(0), childTop = $state(0);
  const buttons = (menu: HTMLElement) => [...menu.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)')];
  const clamp = (value: number, size: number, limit: number) => Math.max(4, Math.min(value, limit - size - 4));
  async function openBranch(item: Branch, button: HTMLButtonElement, focus: boolean) {
    trigger = button;
    branch = item;
    await tick();
    if (branch !== item || !submenu) return;
    const anchor = button.getBoundingClientRect(), box = submenu.getBoundingClientRect();
    const rightSpace = innerWidth - 4 - anchor.right, leftSpace = anchor.left - 4;
    const fitsRight = rightSpace >= box.width || rightSpace >= leftSpace;
    childLeft = clamp(fitsRight ? anchor.right : anchor.left - box.width, box.width, innerWidth);
    childTop = clamp(anchor.top, box.height, innerHeight);
    if (focus) (buttons(submenu)[0] ?? submenu).focus({ preventScroll: true });
  }
  function leaveBranch() {
    branch = undefined;
    trigger.focus({ preventScroll: true });
  }
  function choose(item: ContextAction) {
    close();
    item.run();
  }
  onMount(() => {
    const box = element.getBoundingClientRect();
    left = clamp(x, box.width, innerWidth);
    top = clamp(y, box.height, innerHeight);
    (buttons(element)[0] ?? element).focus();
  });
  function keys(e: KeyboardEvent) {
    e.stopPropagation();
    const menu = branch && submenu?.contains(e.target as Node) ? submenu : element;
    const inSubmenu = menu !== element;
    if (inSubmenu && (e.key === 'ArrowLeft' || e.key === 'Escape')) {
      e.preventDefault();
      leaveBranch();
      return;
    }
    const list = buttons(menu),
      current = list.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault();
      // Closing restores the invoking control before native Tab navigation.
      close();
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      if (!list.length) return;
      const index =
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? list.length - 1
            : (current + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length;
      if (!inSubmenu) branch = undefined;
      list[index]?.focus();
    }
  }
</script>

<svelte:window
  onpointerdowncapture={(e) => {
    if (element && !e.composedPath().includes(element)) close();
  }}
  onresize={close}
  onblur={close}
/>
<div
  bind:this={element}
  class="context-menu"
  role="menu"
  aria-label="Editing actions"
  tabindex="-1"
  style:left={left + 'px'}
  style:top={top + 'px'}
  onkeydown={keys}
  onscroll={() => { if (branch) leaveBranch(); }}
  oncontextmenu={(e) => e.preventDefault()}
>
  {#each items as item}
    {#if 'children' in item}
      <button role="menuitem" tabindex="-1" aria-haspopup="menu" aria-expanded={branch === item}
        onpointerenter={e => { if (e.pointerType === 'mouse') void openBranch(item, e.currentTarget, false); }}
        onkeydown={e => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            e.stopPropagation();
            void openBranch(item, e.currentTarget, true);
          }
        }}
        onclick={e => void openBranch(item, e.currentTarget, true)}>
        {item.label}<span aria-hidden="true">▸</span>
      </button>
    {:else}
      <button role="menuitem" tabindex="-1" disabled={item.disabled} title={item.shortcut ? shortcutTooltip(item.label,item.shortcut) : undefined}
        onpointerenter={() => { branch = undefined; }}
        onclick={() => choose(item)}>{item.label}{#if item.shortcut}<kbd aria-hidden="true">{item.shortcut}</kbd>{/if}</button>
    {/if}
  {/each}
  {#if branch}
    <div bind:this={submenu} class="context-menu" role="menu" aria-label={branch.label} tabindex="-1"
      style:left={childLeft + 'px'} style:top={childTop + 'px'}>
      {#each branch.children as item}
        <button role="menuitem" tabindex="-1" disabled={item.disabled} title={item.shortcut ? shortcutTooltip(item.label,item.shortcut) : undefined} onclick={() => choose(item)}>{item.label}{#if item.shortcut}<kbd aria-hidden="true">{item.shortcut}</kbd>{/if}</button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .context-menu {
    position: fixed;
    z-index: 1000;
    box-sizing: border-box;
    width: max-content;
    min-width: min(205px, calc(100vw - 8px));
    max-width: calc(100vw - 8px);
    overscroll-behavior: contain;
    max-height: calc(100vh - 8px);
    overflow-y: auto;
    padding: 5px;
    border: 1px solid #515565;
    border-radius: 6px;
    background: #242731;
    box-shadow: 0 8px 28px #0008;
  }
  button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1em;
    width: 100%;
    text-align: left;
    color: #eee;
    background: transparent;
    border: 0;
    padding: 7px 12px;
    border-radius: 3px;
    font: inherit;
  }
  kbd { margin-inline-start: auto; white-space: nowrap; }
  button[aria-expanded="true"],
  button:hover:not(:disabled),
  button:focus-visible {
    background: #505276;
    outline: none;
  }
  button:disabled {
    color: #858895;
  }
  @media (forced-colors: active) {
    button:focus-visible {
      forced-color-adjust: none;
      background: Highlight;
      color: HighlightText;
      outline: 1px solid HighlightText;
      outline-offset: -2px;
    }
  }
</style>
