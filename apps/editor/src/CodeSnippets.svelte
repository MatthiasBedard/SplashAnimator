<script lang="ts">
  import { codeSnippets, snippetText } from './code-snippets';
  let { insert, disabled = false }: { insert: (code: string) => void; disabled?: boolean } = $props();
  let open = $state(false), search = $state('');
  let trigger = $state<HTMLButtonElement>(), panel = $state<HTMLElement>(), above = $state(false);
  const groups = $derived.by(() => {
    const words = search.trim().toLowerCase();
    const found = codeSnippets.filter((s) => !words || (s.title + ' ' + s.group + ' ' + s.code).toLowerCase().includes(words));
    return [...new Set(found.map((s) => s.group))].map((name) => ({ name, items: found.filter((s) => s.group === name) }));
  });
  function toggle() {
    open = !open;
    search = '';
    if (!open || !trigger) return;
    above = trigger.getBoundingClientRect().top > trigger.ownerDocument.documentElement.clientHeight / 2;
  }
  function close(focus = false) {
    open = false;
    if (focus) trigger?.focus();
  }
  function outside(event: PointerEvent) {
    if (open && event.target instanceof Node && !panel?.contains(event.target) && !trigger?.contains(event.target)) close();
  }
  const focusFirst = (input: HTMLInputElement) => input.focus();
</script>

<svelte:window onpointerdown={outside} />
<div class="snippets">
  <button type="button" bind:this={trigger} {disabled} aria-expanded={open} aria-haspopup="dialog" title="Ready-made code for common things" onclick={toggle}>Code snippets</button>
  {#if open}
    <div class="panel" class:above bind:this={panel} role="dialog" aria-label="Code snippets" tabindex="-1"
      onkeydown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(true); } }}>
      <input type="search" placeholder="Search snippets…" aria-label="Search code snippets" bind:value={search} {@attach focusFirst} />
      <div class="list">
        {#each groups as { name, items } (name)}
          <h4>{name}</h4>
          {#each items as item (item.title)}
            <button type="button" title={snippetText(item.code)} onclick={() => { close(); insert(item.code); }}>{item.title}</button>
          {/each}
        {:else}
          <p>No matching snippets.</p>
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .snippets { position: relative; }
  .panel {
    position: absolute;
    z-index: 30;
    top: calc(100% + 4px);
    left: 0;
    width: 270px;
    max-width: 80vw;
    padding: 8px;
    border: 1px solid var(--script-panel-border, #52586a);
    border-radius: 6px;
    background: var(--script-panel-background, #252830);
    box-shadow: 0 8px 24px rgb(0 0 0 / 35%);
  }
  .panel.above { top: auto; bottom: calc(100% + 4px); }
  input { width: 100%; box-sizing: border-box; }
  .list { max-height: min(320px, 45vh); margin-top: 6px; overflow: auto; }
  h4 { margin: 8px 4px 2px; font-size: 11px; font-weight: 600; opacity: 0.75; }
  .list button {
    display: block;
    width: 100%;
    padding: 4px 8px;
    border: 0;
    background: none;
    color: inherit;
    text-align: left;
    white-space: normal;
  }
  .list button:hover, .list button:focus-visible { background: var(--script-panel-border, #424750); }
  p { margin: 8px 4px; font-size: 12px; }
</style>
