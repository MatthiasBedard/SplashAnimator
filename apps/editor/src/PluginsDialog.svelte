<script lang="ts">
  import PopupWindow from './PopupWindow.svelte';
  import { onMount } from 'svelte';
  import { focusDialogFooter, showFocusedDialog, wrapDialogTab } from './dialog-focus';
  import { permissionLabels } from './plugins/manifest';
  import type { PluginManager } from './plugins/manager.svelte';

  let { manager, onclose, onaddlibrary }: {
    manager: PluginManager;
    onclose: () => void;
    /** Copies a script library into the project. Returns the files it would replace instead, unless `replace`. */
    onaddlibrary: (plugin: string, library: string, replace: boolean) => Promise<string[]>;
  } = $props();
  let dialog = $state<HTMLDialogElement>(null!);
  let chooser = $state<HTMLInputElement>();
  let problem = $state('');
  let notice = $state('');
  let working = $state(false);
  let logOpen = $state<string | null>(null);
  let replacing = $state<{ plugin: string; library: string; files: string[] } | null>(null);
  const message = (cause: unknown) => cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : 'Something went wrong.';

  async function refresh() {
    problem = '';
    notice = '';
    await manager.scan();
    void focusDialogFooter(dialog);
  }

  /** Runs one action of the window. A text it returns is shown when it is done, in place of `done`. */
  async function act(run: () => Promise<unknown> | unknown, done = '') {
    if (working) return;
    working = true;
    problem = '';
    notice = '';
    try {
      const said = await run();
      notice = typeof said === 'string' ? said : done;
    } catch (cause) {
      problem = message(cause);
    } finally {
      working = false;
    }
  }

  function toggle(event: Event & { currentTarget: HTMLInputElement }, id: string) {
    problem = '';
    try {
      manager.setEnabled(id, event.currentTarget.checked);
    } catch {
      event.currentTarget.checked = manager.isEnabled(id);
      problem = 'Could not save the plugin setting.';
    }
  }

  async function install(event: Event & { currentTarget: HTMLInputElement }) {
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = '';
    if (!files.length) return;
    await act(async () => {
      const installed = await manager.install(files);
      return `Installed ${installed.name} ${installed.version}. Enable it to use it.`;
    });
  }

  async function addLibrary(plugin: string, library: string, replace = false) {
    replacing = null;
    await act(async () => {
      const conflicts = await onaddlibrary(plugin, library, replace);
      if (!conflicts.length) return 'Added the script files to the project.';
      replacing = { plugin, library, files: conflicts };
    });
  }

  const time = (at: number) => new Date(at).toLocaleTimeString();

  onMount(() => {
    void refresh();
    const focus = showFocusedDialog(dialog);
    return focus.destroy;
  });
</script>

<PopupWindow title="Plugins" closeLabel="Close Plugins" class="dialog popup-plugins-dialog" titleId="plugins-title" bind:dialog {onclose} onkeydown={wrapDialogTab}>
  <p role="status">
    {#if manager.scanning}Looking for plugins…
    {:else if manager.problem}{manager.problem}
    {:else if manager.manifests.length}{manager.manifests.length} {manager.manifests.length === 1 ? 'plugin' : 'plugins'}. Plugins run in a sandbox: they can only use what you allow when you enable them.
    {:else if manager.desktop}No plugins in the plugin folder.
    {:else}No plugins installed in this browser.
    {/if}
  </p>
  {#if problem}<p role="alert">{problem}</p>{/if}
  {#if notice}<p class="notice">{notice}</p>{/if}
  {#if replacing}
    <div class="replace" role="alert">
      <p>These files are already in the project and differ from the library: {replacing.files.join(', ')}.</p>
      <button disabled={working} onclick={() => replacing && addLibrary(replacing.plugin, replacing.library, true)}>Replace them</button>
      <button disabled={working} onclick={() => { replacing = null; }}>Keep mine</button>
    </div>
  {/if}
  {#if manager.entries.length}
    <ul class="packages" aria-label="Plugins">
      {#each manager.entries as entry (entry.manifest.id)}
        {@const plugin = entry.manifest}
        <li>
          <div class="title">
            <label>
              <input type="checkbox" checked={entry.enabled} disabled={manager.scanning}
                onchange={event => toggle(event, plugin.id)} aria-label={`Enable ${plugin.name}`} />
              <strong>{plugin.name}</strong> <span>{plugin.version}</span>
            </label>
            {#if entry.running}<span class="running">Running</span>{/if}
          </div>
          <code>{plugin.id}</code>
          {#if plugin.author}<p>By {plugin.author}</p>{/if}
          {#if plugin.description}<p>{plugin.description}</p>{/if}
          {#if entry.needsConsent}<p class="warning">This version asks for more than you allowed. Enable it again to allow it.</p>{/if}
          <dl>
            <dt>Can</dt>
            <dd>{['Read the open document', ...plugin.permissions.map(permission => permissionLabels[permission])].join('; ')}</dd>
            <dt>Network</dt>
            <dd>{plugin.network.length ? plugin.network.join(', ') : 'None'}</dd>
            {#if plugin.contributes.commands.length}<dt>Commands</dt><dd>{plugin.contributes.commands.map(item => item.title).join(', ')}</dd>{/if}
            {#if plugin.contributes.exporters.length}<dt>Exports</dt><dd>{plugin.contributes.exporters.map(item => item.title).join(', ')}</dd>{/if}
            {#if plugin.contributes.panels.length}<dt>Panels</dt><dd>{plugin.contributes.panels.map(item => item.title).join(', ')}</dd>{/if}
          </dl>
          {#if entry.enabled}
            {#each plugin.contributes.scriptLibraries as library (library.id)}
              <div class="library">
                <span><strong>{library.title}</strong>{#if library.description}: {library.description}{/if}</span>
                <button disabled={working} onclick={() => addLibrary(plugin.id, library.id)}>Add to project</button>
              </div>
            {/each}
          {/if}
          <div class="actions">
            {#if entry.running}<button disabled={working} onclick={() => manager.stop(plugin.id, 'Stopped from the Plugins window.')}>Stop</button>{/if}
            {#if entry.enabled}<button disabled={working} onclick={() => act(() => manager.reload(plugin.id), `Reloaded ${plugin.name}.`)}>Reload</button>{/if}
            <button aria-expanded={logOpen === plugin.id} onclick={() => { logOpen = logOpen === plugin.id ? null : plugin.id; }}>Output{manager.logs[plugin.id]?.length ? ` (${manager.logs[plugin.id].length})` : ''}</button>
            {#if !manager.desktop}<button disabled={working} onclick={() => act(() => manager.remove(plugin.id), `Removed ${plugin.name}.`)}>Remove</button>{/if}
          </div>
          {#if logOpen === plugin.id}
            <div class="log" aria-label={`${plugin.name} output`}>
              {#each manager.logs[plugin.id] ?? [] as entry, index (index)}
                <div class={`line ${entry.level}`}><time>{time(entry.at)}</time> {entry.text}</div>
              {:else}<div class="line">No output yet.</div>{/each}
            </div>
            {#if manager.logs[plugin.id]?.length}<button onclick={() => manager.clearLog(plugin.id)}>Clear output</button>{/if}
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
  {#if manager.desktop}
    <h3>Plugin folder</h3>
    <p><code>{manager.folder || '…'}</code></p>
    <p class="hint">Each plugin is a folder with a plugin.json. Change the folder in Preferences.</p>
  {:else}
    <p class="hint">Installed plugins are kept in this browser. Install a plugin by choosing its folder, the one with plugin.json in it.</p>
  {/if}
  {#if manager.issues.length}
    <details>
      <summary>Problems ({manager.issues.length})</summary>
      <ul>{#each manager.issues as issue}<li>{issue}</li>{/each}</ul>
    </details>
  {/if}
  <footer>
    {#if !manager.desktop}
      <input bind:this={chooser} class="chooser" type="file" webkitdirectory multiple aria-label="Plugin folder" onchange={install} />
      <button disabled={working || manager.scanning} onclick={() => chooser?.click()}>Install from folder…</button>
    {/if}
    <button disabled={working || manager.scanning} onclick={refresh}>Scan again</button>
  </footer>
</PopupWindow>

<style>
  :global(.popup-plugins-dialog) {
    position: fixed;
    box-sizing: border-box;
    width: min(620px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);
    overflow-wrap: anywhere;
    color: inherit;
  }
  :global(.popup-plugins-dialog::backdrop) { background: #11151cbf; backdrop-filter: blur(4px); }
  h3 { margin-bottom: 6px; font-size: inherit; }
  ul { margin: 0 0 12px; padding-inline-start: 22px; }
  .packages { padding: 0; list-style: none; }
  .packages > li { padding: 10px; border: 1px solid var(--line, var(--accent-divider)); border-radius: 6px; margin-bottom: 8px; }
  .title { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .running { font-size: 11px; color: var(--accent-text); }
  .packages code { display: block; margin-top: 4px; opacity: 0.8; }
  .packages p { margin: 4px 0 0; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: 2px 10px; margin: 8px 0 0; }
  dt { opacity: 0.7; }
  dd { margin: 0; }
  .warning, [role='alert'] { color: #ffc46b; }
  .notice { color: var(--accent-text); }
  .library { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  .log { max-height: 180px; overflow: auto; margin-top: 8px; padding: 6px; background: #181b22; border-radius: 4px; font: 11px/1.4 ui-monospace, Consolas, monospace; white-space: pre-wrap; }
  .line.error { color: #ff8f8f; }
  .line.warn { color: #ffc46b; }
  .line.host { opacity: 0.75; font-style: italic; }
  .replace { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 8px; border: 1px solid #ffc46b66; border-radius: 6px; }
  .replace p { flex-basis: 100%; margin: 0; }
  .hint { opacity: 0.75; }
  .chooser { display: none; }
  summary { cursor: pointer; }
  footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
</style>
