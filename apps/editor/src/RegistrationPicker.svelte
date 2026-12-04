<script lang="ts">
  let {value, change, disabled = false}: {value: number; change: (index: number) => void; disabled?: boolean} = $props();
  const positions = ['Top left', 'Top center', 'Top right', 'Middle left', 'Center', 'Middle right', 'Bottom left', 'Bottom center', 'Bottom right'];
</script>
<fieldset class="registration-picker" {disabled}>
  <legend>Registration point</legend>
  <div class="picker-row">
    <div class="points">
      {#each positions as position, index}
        <input type="radio" name="registration" aria-label={position} title={position}
          checked={value === index} onchange={() => change(index)} />
      {/each}
    </div>
    <span>{positions[value] ?? 'Custom'}</span>
  </div>
</fieldset>
<style>
  fieldset { margin:0; padding:0; border:0; }
  legend { margin-bottom:6px; padding:0; }
  .picker-row { display:flex; align-items:center; gap:12px; }
  .points { display:grid; grid-template-columns:repeat(3, 16px); gap:3px; }
  .points input { appearance:none; box-sizing:border-box; width:16px; min-width:0; height:16px; margin:0; padding:0; border:1px solid currentColor; border-radius:3px; cursor:pointer; }
  .points input:checked { background:var(--accent-text,currentColor); }
</style>
