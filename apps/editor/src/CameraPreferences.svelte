<script lang="ts">
  import { defaults, keyDefaults, type CameraPrefs, type Controls } from './camera-controls';
  let { prefs = $bindable() }: { prefs: CameraPrefs } = $props();
  let assigning = $state<keyof Controls>();
  function assign(event: KeyboardEvent, action: keyof Controls) {
    if (assigning !== action || event.key === 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
    const other = (Object.keys(keyDefaults) as (keyof Controls)[]).find(
      (key) => prefs.keys[key] === event.code,
    );
    if (other) prefs.keys[other] = prefs.keys[action];
    prefs.keys[action] = event.code;
    assigning = undefined;
  }
</script>

<div class="preference-fields">
  <label>Allow multiple camera layers <input type="checkbox" bind:checked={prefs.multiple} /></label
  >
  <p class="hint">
    The top visible camera with an exposed keyframe controls the shot. Insert a blank key to cut to
    the camera below.
  </p>
  <label
    >Fly speed (px/s)<input
      type="number"
      min="1"
      max="100000"
      value={prefs.speed}
      onchange={(e) =>
        (prefs.speed = Math.min(100000, Math.max(1, e.currentTarget.valueAsNumber || 350)))}
    /></label
  >
  <label
    >Mouse sensitivity<input
      type="number"
      min=".01"
      max="2"
      step=".01"
      value={prefs.sensitivity}
      onchange={(e) =>
        (prefs.sensitivity = Math.min(2, Math.max(0.01, e.currentTarget.valueAsNumber || 0.15)))}
    /></label
  >
  <label>Invert mouse Y<input type="checkbox" bind:checked={prefs.invert} /></label>
  <p class="hint">
    Click a binding, then press a key. The wheel changes fly speed. Escape always releases control.
  </p>
  {#each Object.keys(keyDefaults) as (keyof Controls)[] as action}
    <label
      >{action}<button
        onclick={() => (assigning = action)}
        onblur={() => (assigning = undefined)}
        onkeydown={(event) => assign(event, action)}
        >{assigning === action ? 'Press a key…' : prefs.keys[action].replace(/^Key/, '')}</button
      ></label
    >
  {/each}
  <button onclick={() => (prefs = structuredClone(defaults))}>Reset camera preferences</button>
</div>
