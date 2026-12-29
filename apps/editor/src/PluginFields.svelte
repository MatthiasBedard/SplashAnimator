<script lang="ts">
  import type { PluginField, PluginFieldValue } from './plugins/manifest';

  let { fields, values = $bindable(), disabled = false }: {
    fields: readonly PluginField[];
    values: Record<string, PluginFieldValue>;
    disabled?: boolean;
  } = $props();

  const text = (id: string) => String(values[id] ?? '');
  function set(id: string, value: PluginFieldValue) {
    values = { ...values, [id]: value };
  }
</script>

<div class="plugin-fields">
  {#each fields as field (field.id)}
    {#if field.type === 'checkbox'}
      <label class="check"><input type="checkbox" checked={values[field.id] === true} {disabled}
        onchange={event => set(field.id, event.currentTarget.checked)} />{field.label}</label>
    {:else}
      <label>
        <span>{field.label}</span>
        {#if field.type === 'textarea'}
          <textarea rows="4" maxlength={field.maxLength} {disabled} value={text(field.id)}
            oninput={event => set(field.id, event.currentTarget.value)}></textarea>
        {:else if field.type === 'select'}
          <select {disabled} value={text(field.id)} onchange={event => set(field.id, event.currentTarget.value)}>
            {#each field.options as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
          </select>
        {:else if field.type === 'number'}
          <input type="number" min={field.min} max={field.max} step={field.step ?? 'any'} {disabled} value={values[field.id]}
            oninput={event => { if (event.currentTarget.value !== '') set(field.id, event.currentTarget.valueAsNumber); }} />
        {:else if field.type === 'color'}
          <input type="color" {disabled} value={text(field.id)} oninput={event => set(field.id, event.currentTarget.value)} />
        {:else}
          <input type="text" maxlength={field.maxLength} placeholder={field.placeholder} {disabled} value={text(field.id)}
            oninput={event => set(field.id, event.currentTarget.value)} />
        {/if}
      </label>
    {/if}
    {#if field.hint}<small>{field.hint}</small>{/if}
  {/each}
</div>

<style>
  .plugin-fields { display: grid; gap: 6px; }
  label { display: grid; gap: 3px; }
  label.check { display: flex; align-items: center; gap: 6px; }
  textarea { resize: vertical; font: inherit; }
  small { margin-top: -3px; opacity: 0.75; }
</style>
