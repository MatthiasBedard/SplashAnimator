<script lang="ts">
  import { untrack, onDestroy } from 'svelte';
  let {
    kind,
    name,
    apply,
    cancel,
  }: {
    kind: 'graphic' | 'movie';
    name: string;
    apply: (
      name: string,
      mode: 'graphic' | 'movie',
      createLayer: boolean,
      registration: number,
      scriptClass: string,
      instanceName: string,
      validate: () => void,
    ) => Promise<void>;
    cancel: () => void;
  } = $props();
  const original = untrack(() => ({ kind, name, apply, cancel }));
  let label = $state(original.name),
    mode = $state(original.kind),
    createLayer = $state(false),
    message = $state(''),
    pending = $state(false);
  const positions = ['Top left', 'Top center', 'Top right', 'Middle left', 'Center', 'Middle right', 'Bottom left', 'Bottom center', 'Bottom right'];
  let registration = $state(0), scriptClass = $state(''), instanceName = $state('');
  let revision = 0,
    alive = true;
  onDestroy(() => {
    alive = false;
    revision++;
  });
  async function submit() {
    if (pending) return;
    const owned = revision,
      value = label,
      playback = mode,
      newLayer = createLayer, point = registration, className = scriptClass, placementName = instanceName;
    const validate = () => {
      if (
        !alive ||
        revision !== owned ||
        label !== value ||
        mode !== playback ||
        registration !== point || scriptClass !== className || instanceName !== placementName || createLayer !== newLayer
      )
        throw Error('Conversion settings changed. Convert the current selection again.');
    };
    pending = true;
    try {
      validate();
      await original.apply(value, playback, newLayer, point, className.trim(), placementName.trim(), validate);
    } catch (cause) {
      if (alive) message = String(cause);
    } finally {
      if (alive) pending = false;
    }
  }
</script>

<form
  onsubmit={(e) => {
    e.preventDefault();
    void submit();
  }}
>
  <label
    >Name<input
      aria-label="Symbol name"
      maxlength="200"
      value={label}
      oninput={(e) => {
        revision++;
        label = e.currentTarget.value;
      }}
    /></label
  >
  <label
    >Type<select
      aria-label="Symbol type"
      value={mode}
      onchange={(e) => {
        revision++;
        mode = e.currentTarget.value as 'graphic' | 'movie';
      }}
      ><option value="graphic">Graphic symbol</option><option value="movie">Movie clip</option
      ></select
    ></label
  >
  <fieldset class="registration"><legend>Registration point</legend>
    <div class="points">
      {#each positions as position, index}
        <input type="radio" name="registration" aria-label={position} title={position} value={index} bind:group={registration} disabled={pending} />
      {/each}
    </div>
  </fieldset>
  <details><summary>Advanced</summary>
    <label>Instance name<input bind:value={instanceName} disabled={pending} maxlength="200" placeholder="Optional stage instance name" /></label>
    <label>TypeScript class<input bind:value={scriptClass} disabled={pending} maxlength="200" pattern="[A-Za-z_$][A-Za-z0-9_$]*" placeholder="Optional class name" /></label>
    <p>Frame scripts can use <code>stage.library.bindClass</code> for a named instance or <code>stage.library.spawnClass</code> to create one.</p>
  </details>
  <label
    class="layer-option"
    title="Keep the symbol on its original layer unless checked. Paint layers switch to object drawing so they can contain symbols."
  >
    <input
      type="checkbox"
      aria-label="Create new layer"
      checked={createLayer}
      onchange={(e) => {
        revision++;
        createLayer = e.currentTarget.checked;
      }}
    />Create new layer
  </label>
  <p>
    Graphic symbols follow the parent timeline. Movie clips play independently in Test Movie and
    exports. Edit the new symbol’s artwork and timeline in the library.
  </p>
  {#if message}<p role="alert">{message}</p>{/if}
  <button type="submit" disabled={pending || !label.trim()}>Convert selection</button>
  <button type="button" onclick={original.cancel}>Cancel</button>
</form>

<style>
  .registration { display: flex; margin: 0; padding: 0; border: 0; }
  .points { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; margin-top: 4px; }
  .points input { appearance: none; width: 14px; height: 14px; margin: 0; border: 1px solid currentColor; border-radius: 2px; cursor: pointer; }
  .points input:checked { background: currentColor; }
  details summary { cursor: pointer; }
  details label { margin-top: 8px; }
  form {
    display: grid;
    gap: 12px;
  }
  label {
    display: grid;
    gap: 5px;
  }
  .layer-option {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  p {
    max-width: 460px;
  }
</style>
