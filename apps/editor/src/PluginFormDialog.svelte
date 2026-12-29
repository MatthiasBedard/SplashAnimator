<script lang="ts">
  import PopupWindow from './PopupWindow.svelte';
  import PluginFields from './PluginFields.svelte';
  import { checkFieldValues, fieldDefaults, type PluginFieldValue, type PluginManifest } from './plugins/manifest';
  import type { PluginForm } from './plugins/api';

  let { plugin, form, onclose }: {
    plugin: PluginManifest;
    form: PluginForm;
    onclose: (values: Record<string, PluginFieldValue> | null) => void;
  } = $props();
  // The form's fields stay as the plugin first sent them.
  // svelte-ignore state_referenced_locally
  let values = $state(fieldDefaults(form.fields));
  let problem = $state('');

  function submit(event: SubmitEvent) {
    event.preventDefault();
    try {
      onclose(checkFieldValues(form.fields, values));
    } catch (cause) {
      problem = cause instanceof Error ? cause.message : String(cause);
    }
  }
</script>

<PopupWindow class="dialog plugin-form-dialog" title={form.title || plugin.name} closeLabel="Cancel"
  close={() => onclose(null)} focus={form.fields.length ? 'form input, form select, form textarea' : 'footer button[type="submit"]'}>
  <form onsubmit={submit}>
    <p class="source">{plugin.name}</p>
    {#if form.description}<p>{form.description}</p>{/if}
    <PluginFields fields={form.fields} bind:values />
    {#if problem}<p role="alert">{problem}</p>{/if}
    <footer>
      <button type="button" onclick={() => onclose(null)}>Cancel</button>
      <button type="submit" class="primary-button">{form.submitLabel ?? 'OK'}</button>
    </footer>
  </form>
</PopupWindow>

<style>
  :global(.plugin-form-dialog) { width: min(420px, calc(100vw - 32px)); }
  form { display: grid; gap: 10px; }
  p { margin: 0; overflow-wrap: anywhere; }
  .source { opacity: 0.75; }
  footer { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
</style>
