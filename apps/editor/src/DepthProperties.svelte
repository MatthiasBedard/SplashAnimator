<script lang="ts">
  import { PropBool, PropGroup, PropNumber } from './properties';
  import type { Depth } from '../../../packages/document/src/camera';
  let {
    value,
    owner,
    disabled,
    tweenDisabled = false,
    change,
    preview,
    tween,
    toggleTween,
  }: {
    value: Depth;
    owner: string;
    disabled: boolean;
    tweenDisabled?: boolean;
    change: (value: Depth, field: keyof Depth) => void;
    preview: (value?: Depth) => void;
    tween: boolean;
    toggleTween: (enabled: boolean) => void;
  } = $props();
</script>

<PropGroup title={owner + ' depth'} collapsible>
  <PropNumber
    label="Z"
    ariaLabel={owner + ' Z'}
    tooltip={owner === 'Symbol'
      ? 'Z follows the motion tween like X and Y. Positive values move farther away.'
      : 'Positive values move farther away. Symbol depth adds to layer depth.'}
    scrub
    min={-10000000}
    max={10000000}
    default={0}
    {disabled}
    value={value.z}
    oninput={(z) => preview({ ...value, z })}
    onScrubEnd={() => preview()}
    onchange={(z) => change({ ...value, z }, 'z')}
  />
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
    {#each ['rx', 'ry'] as const as key}
      <PropNumber
        label={key === 'rx' ? 'Rotation X' : 'Rotation Y'}
        unit="°"
        scrub
        min={-36000}
        max={36000}
        default={0}
        disabled={disabled || value.face}
        value={value[key]}
        oninput={(angle) => preview({ ...value, [key]: angle })}
        onScrubEnd={() => preview()}
        onchange={(angle) => change({ ...value, [key]: angle }, key)}
      />
    {/each}
  {/if}
  <PropBool
    label="Tween depth to next keyframe"
    tooltip="Tween layer depth and tilt between keys. Symbol Z already follows motion tweens."
    disabled={disabled || tweenDisabled}
    checked={tween}
    onchange={toggleTween}
  />
</PropGroup>
