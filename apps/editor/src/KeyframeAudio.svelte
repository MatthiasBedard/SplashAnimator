<script lang="ts">
  let { sounds, clips, disabled, addDisabled, add, edit }: {
    sounds: { id: string; name: string }[];
    clips: { id: string; name: string; number: number }[];
    disabled: boolean;
    addDisabled: boolean;
    add: (id: string) => boolean;
    edit: (id?: string) => void;
  } = $props();

  let chosenSound = $state('');
  let picker: HTMLSelectElement;

  function placeSound(event: SubmitEvent) {
    event.preventDefault();
    if (disabled || addDisabled || !chosenSound || !add(chosenSound)) return;
    chosenSound = '';
    picker.focus({ preventScroll: true });
  }
</script>

<section aria-label="Keyframe sound">
  <h4>Sound</h4>
  {#each clips.slice(0, 8) as clip (clip.id)}
    <button type="button" {disabled} onclick={() => edit(clip.id)}>
      Edit audio clip: {clip.name}{clips.length > 1 ? ` (clip ${clip.number})` : ''}
    </button>
  {/each}
  {#if clips.length > 8}
    <button type="button" {disabled} onclick={() => edit()}>Edit all audio clips…</button>
  {/if}
  <form onsubmit={placeSound}>
    <select aria-label="Library sound" bind:this={picker} bind:value={chosenSound} disabled={disabled || addDisabled}>
      <option value="" disabled>Choose Library sound…</option>
      {#each sounds as sound (sound.id)}
        <option value={sound.id}>{sound.name}</option>
      {/each}
    </select>
    <button type="submit" disabled={disabled || addDisabled || !chosenSound}>Add sound</button>
  </form>
</section>

<style>
  section { display: grid; gap: 6px; margin-top: 10px; }
  h4 { margin: 0; }
  form { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }
  select { min-width: 0; }
  button { overflow-wrap: anywhere; }
</style>
