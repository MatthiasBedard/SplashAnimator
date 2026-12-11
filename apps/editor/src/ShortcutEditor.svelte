<script lang="ts">
  import { onMount } from 'svelte';
  import { bindingFromKey, changeShortcut, EDITOR_SHORTCUTS, exportShortcuts,
    importShortcuts, shortcutDisplay, type ShortcutAction, type ShortcutOverrides } from './editor-shortcuts';
  let { bindings, mac, change, quickMenu = [], toggleQuickMenu }: {
    bindings: ShortcutOverrides;
    mac: boolean;
    change: (value: ShortcutOverrides) => void;
    /** Commands shown as Quick Menu buttons. */
    quickMenu?: readonly ShortcutAction[];
    toggleQuickMenu?: (action: ShortcutAction) => void;
  } = $props();
  let importFile: HTMLInputElement;
  let recording = $state<ShortcutAction | null>(null);
  let importing = $state(false);
  let error = $state('');
  let status = $state('');
  let mounted = false;
  onMount(() => {
    mounted = true;
    return () => { mounted = false; };
  });

  function update(value: ShortcutOverrides, message: string) {
    try {
      change(value);
      error = '';
      status = message;
      return true;
    } catch (cause) {
      status = '';
      error = cause instanceof Error ? cause.message : String(cause);
      return false;
    }
  }

  function assign(action: ShortcutAction, value: string | null) {
    error = status = '';
    try {
      return update(changeShortcut(bindings, action, value), value ? 'Shortcut saved.' : 'Shortcut removed.');
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      return false;
    }
  }

  function capture(event: KeyboardEvent, action: ShortcutAction) {
    if (recording !== action || event.isComposing || event.repeat) return;
    if (event.key === 'Tab') {
      recording = null;
      return;
    }
    if (['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    recording = null;
    if (event.key === 'Escape') return;
    const result = bindingFromKey(event);
    if (result) assign(action, result);
    else { status = ''; error = 'That key is reserved or cannot be assigned.'; }
  }

  async function importFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || importing) return;
    importing = true;
    recording = null;
    error = status = '';
    try {
      if (file.size > 64 * 1024) throw Error('Shortcut file is too large.');
      const text = await file.text();
      if (mounted) update(importShortcuts(text), 'Shortcuts imported.');
    } catch (cause) {
      if (mounted) error = cause instanceof Error ? cause.message : String(cause);
    } finally { importing = false; }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([exportShortcuts(bindings)], { type: 'application/json' }));
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = 'splash-shortcuts.json';
      link.click();
    } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
</script>

<div class="command-list" role="region" aria-label="Shortcut commands">
  <table>
    <colgroup><col /><col class="binding-column" /><col span="2" class="action-column" />{#if toggleQuickMenu}<col class="quick-column" />{/if}</colgroup>
    <thead>
      <tr><th scope="col">Command</th><th scope="col">Current shortcut</th><th colspan={toggleQuickMenu ? 3 : 2}>Actions</th></tr>
    </thead>
    <tbody>
      {#each EDITOR_SHORTCUTS as item (item.id)}
        {@const binding = shortcutDisplay(bindings, item.id, mac)}
        <tr>
          <th scope="row">{item.label}</th>
          <td>
            {#if recording === item.id}Press a shortcut…
            {:else if binding}<kbd>{binding}</kbd>
            {:else}<span class="dialog-muted">Unassigned</span>{/if}
          </td>
          <td><button type="button" data-set-shortcut aria-label={`Set shortcut for ${item.label}`}
            aria-pressed={recording === item.id} disabled={importing}
            onclick={event => {
              recording = recording === item.id ? null : item.id;
              error = status = '';
              if (recording) event.currentTarget.focus({ preventScroll: true });
            }}
            onkeydown={event => capture(event, item.id)}
            onblur={() => { if (recording === item.id) recording = null; }}>Set</button></td>
          <td><button type="button" aria-label={`Clear shortcut for ${item.label}`} disabled={!binding || importing}
            onclick={event => {
              if (assign(item.id, null)) event.currentTarget.closest('tr')
                ?.querySelector<HTMLButtonElement>('[data-set-shortcut]')?.focus({ preventScroll: true });
            }}>Clear</button></td>
          {#if toggleQuickMenu}{@const added = quickMenu.includes(item.id)}<td><button type="button" class="quick-menu-toggle"
            aria-pressed={added} aria-label={`${added ? 'Remove' : 'Add'} ${item.label} ${added ? 'from' : 'to'} Quick Menu`}
            title={added ? 'Remove its button from the Quick Menu' : 'Add a button for it to the Quick Menu'}
            onclick={() => toggleQuickMenu(item.id)}>{added ? 'In Quick Menu' : 'Add to Quick Menu'}</button></td>{/if}
        </tr>
      {/each}
    </tbody>
  </table>
</div>
<p>Copy, Cut, Paste and drawing gesture keys are fixed. Escape cancels recording.</p>
<div class="shortcut-actions">
  <input type="file" aria-label="Shortcut mapping file" accept=".json,application/json" hidden
    bind:this={importFile} onchange={importFileChange} />
  <button type="button" aria-disabled={importing} onclick={() => { if (!importing) importFile.click(); }}>Import shortcuts…</button>
  <button type="button" onclick={download}>Export shortcuts</button>
  <button type="button" disabled={importing} onclick={() => update({}, 'Default shortcuts restored.')}>Reset defaults</button>
</div>
{#if error}<p role="alert">{error}</p>{:else if importing || status}<p role="status">{importing ? 'Importing shortcuts…' : status}</p>{/if}

<style>
  .command-list {
    max-height: min(360px, 48dvh);
    overflow: auto;
    scroll-padding-top: 42px;
    border: 1px solid var(--accent-divider, #60636d);
    border-radius: 6px;
  }
  table { width: 100%; table-layout: fixed; border-spacing: 0; }
  .binding-column { width: 21%; }
  .action-column { width: 4rem; }
  .quick-column { width: 6.75rem; }
  .quick-menu-toggle { font-size: .85em; line-height: 1.15; }
  .quick-menu-toggle[aria-pressed='true'] { border-color: var(--accent, #5b8def); }
  th, td { padding: 5px 7px; text-align: left; overflow-wrap: anywhere; }
  thead th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--surface-dark, #2b2e38);
    border-bottom: 1px solid var(--accent-divider, #60636d);
  }
  tbody th { font-weight: normal; }
  tbody tr + tr > * { border-top: 1px solid var(--accent-divider, #60636d); }
  td button { width: 100%; min-height: 30px; padding: 3px; }
  td button:not(.quick-menu-toggle) { white-space: nowrap; padding-inline: 2px; }
  .shortcut-actions { display: flex; flex-wrap: wrap; gap: 8px; }
  button[aria-disabled="true"] { opacity: .45; cursor: default; }
</style>
