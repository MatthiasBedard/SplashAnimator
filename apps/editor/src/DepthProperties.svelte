<script lang="ts">
  import { PropBool, PropGroup, PropNumber } from './properties';
  import {
    depthTweenEnabled,
    type Depth,
    type DepthAxis,
    type DepthField,
  } from '../../../packages/document/src/camera';
  let {
    value,
    owner,
    disabled,
    legacy,
    change,
    preview,
  }: {
    value: Depth;
    owner: 'Layer' | 'Symbol';
    disabled: boolean;
    legacy: boolean;
    change: (value: Depth, field: DepthField, enabled?: boolean) => void;
    preview: (value?: Depth) => void;
  } = $props();
</script>

{#snippet axis(key: DepthAxis, label: string)}
  {@const z = key === 'z'}
  {@const locked = disabled || (!z && value.face)}
  {@const limit = z ? 10000000 : 36000}
  <div class="depth-value">
    <PropNumber
      {label}
      ariaLabel={owner + ' ' + label}
      tooltip={z
        ? 'Positive values move farther away. Symbol depth adds to layer depth.'
        : undefined}
      unit={z ? undefined : '°'}
      scrub
      min={-limit}
      max={limit}
      default={0}
      disabled={locked}
      value={value[key]}
      oninput={(number) => preview({ ...value, [key]: number })}
      onScrubEnd={() => preview()}
      onchange={(number) => change({ ...value, [key]: number }, key)}
    />
    <label
      class="tween-box"
      title={owner === 'Symbol'
        ? 'Uncheck to use one value for this instance across its keyframes.'
        : 'Uncheck to use one value across this layer.'}
    >
      <input
        type="checkbox"
        aria-label={'Tween ' + owner.toLowerCase() + ' ' + label}
        disabled={locked}
        checked={depthTweenEnabled(value, key, owner === 'Symbol', legacy)}
        onchange={(event) => change(value, key, event.currentTarget.checked)}
      />
    </label>
  </div>
{/snippet}

<PropGroup title={owner + ' depth'} collapsible>
  <div class="heading">Tween</div>
  {@render axis('z', 'Z')}
  {#each [['resize', 'Resize with distance'], ['sort', 'Use Z axis for draw order'], ['face', 'Always face camera'], ['tilt', 'Enable 3D rotation']] as const as [key, label]}
    <PropBool
      {label}
      ariaLabel={owner + ' ' + label}
      {disabled}
      checked={value[key]}
      onchange={(v) => change({ ...value, [key]: v }, key)}
    />
  {/each}
  {#if value.tilt}
    {@render axis('rx', 'Rotation X')}
    {@render axis('ry', 'Rotation Y')}
  {/if}
</PropGroup>

<style>
  .heading {
    text-align: right;
    color: var(--text-muted, #aeb4c3);
    font-size: 11px;
  }
  .depth-value {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 24px;
    gap: 4px;
    align-items: center;
  }
  .tween-box {
    display: grid;
    place-items: center;
    min-height: 24px;
    cursor: pointer;
  }
  .tween-box input {
    width: 15px;
    height: 15px;
    margin: 0;
    accent-color: var(--accent);
    cursor: inherit;
  }
  .tween-box:has(:disabled) {
    cursor: default;
    opacity: 0.5;
  }
</style>
