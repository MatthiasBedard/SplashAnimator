<script lang="ts">
  import RegistrationPicker from './RegistrationPicker.svelte';
  import { untrack, onDestroy } from 'svelte';
  let {
    kind,
    name,
    apply,
    cancel,
  }: {
    kind: 'graphic' | 'movie' | 'button';
    name: string;
    apply: (
      name: string,
      mode: 'graphic' | 'movie' | 'button',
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

<form class="symbol-settings"
  onsubmit={(e) => {
    e.preventDefault();
    void submit();
  }}
>
  <div class="symbol-fields">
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
        mode = e.currentTarget.value as 'graphic' | 'movie' | 'button';
      }}
      ><option value="graphic">Graphic symbol</option><option value="movie">Movie clip</option
      ><option value="button">Button</option></select
    ></label
  >
  </div>
  <p class="symbol-help">{mode === 'movie' ? 'Movie clips play independently in Test Movie and exports.' : mode === 'button'
    ? 'Buttons get Up, Over, Down and Hit frames. The selection becomes the Up frame.' : 'Graphic symbols follow the parent timeline.'}</p>
  <div class="symbol-section">
    <RegistrationPicker value={registration} change={index => {registration = index; revision++;}} disabled={pending}/>
  </div>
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
  <details class="symbol-section"><summary>Advanced</summary><div class="symbol-fields">
    <label>Instance name<input bind:value={instanceName} disabled={pending} maxlength="200" placeholder="Optional stage instance name" /></label>
    <label>TypeScript class<input bind:value={scriptClass} disabled={pending} maxlength="200" pattern="[A-Za-z_$][A-Za-z0-9_$]*" placeholder="Optional class name" /></label>
    </div><p>Frame scripts can use <code>stage.library.bindClass</code> for a named instance or <code>stage.library.spawnClass</code> to create one.</p>
  </details>
  {#if message}<p role="alert">{message}</p>{/if}
  <footer class="symbol-actions">
  <button class="primary-button" type="submit" disabled={pending || !label.trim()}>Convert selection</button>
  <button type="button" onclick={original.cancel}>Cancel</button>
  </footer>
</form>
