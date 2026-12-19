<script lang="ts">
  import { onMount } from 'svelte';
  import { useScripts } from './script-context';
  import type { ScriptTab } from './script-workspace';
  let { tab }: { tab: ScriptTab } = $props();
  const scripts = useScripts();
  let host: HTMLDivElement;
  let status = $state<'loading' | 'ready' | 'failed' | 'retrying'>('loading');
  let retry = $state<HTMLButtonElement>();
  let editor: ReturnType<typeof import('./source-code-editor').createSourceCodeEditor> | undefined;
  let alive = true, wanted: { line: number; column: number } | undefined;
  export function locate(location: { line: number; column: number }) {
    if (editor) editor.locate(location);
    else wanted = location;
  }
  export function insertSnippet(code: string) { editor?.insertSnippet(code); }
  async function mountEditor() {
    const restoreFocus = host.ownerDocument.activeElement === retry;
    if (status === 'failed') status = 'retrying';
    try {
      const module = await import('./source-code-editor');
      if (!alive) return;
      editor = module.createSourceCodeEditor(host, tab.text, (text) => { tab.text = text; }, () => {}, () => {}, { label: tab.path, path: () => tab.path, scripts });
      status = 'ready';
      if (wanted) editor.locate(wanted);
      else if (restoreFocus && host.ownerDocument.activeElement === retry) editor.focus();
    } catch {
      if (alive) status = 'failed';
    }
  }
  onMount(() => {
    void mountEditor();
    return () => {
      alive = false;
      editor?.dispose();
    };
  });
</script>

<div class="editor" bind:this={host}></div>
{#if status !== 'ready'}
  <div class="loading">
    <p role="status">{status === 'failed' ? 'Monaco could not load. Your file is still open.' : 'Loading Monaco…'}</p>
    {#if status === 'retrying' || status === 'failed'}
      <button type="button" bind:this={retry} aria-disabled={status === 'retrying'}
        onclick={() => { if (status === 'failed') void mountEditor(); }}>Retry code editor</button>
    {/if}
  </div>
{/if}

<style>
  .editor {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }
  .loading {
    position: absolute;
    inset: 0;
    margin: 8px;
  }
  p { margin: 0 0 8px; }
</style>
