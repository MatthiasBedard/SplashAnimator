<script lang="ts">
  import { PropBool, PropButton, PropGroup, PropNumber, PropRow } from './properties';
  import { defaultCamera, type Camera } from '../../../packages/document/src/camera';
  let {
    camera,
    disabled,
    change,
    preview,
    animated,
    tween,
    toggleTween,
    add,
  }: {
    camera: Camera;
    disabled: boolean;
    change: (value: Camera) => void;
    preview: (value?: Camera) => void;
    animated: boolean;
    tween: boolean;
    toggleTween: (enabled: boolean) => void;
    add?: () => void;
  } = $props();
  type NumberField = { [K in keyof Camera]: Camera[K] extends number ? K : never }[keyof Camera];
</script>

{#snippet field(key: NumberField, label: string, min = -1e7, max = 1e7, unit?: string)}
  <PropNumber
    {label}
    ariaLabel={'Camera ' + label}
    {unit}
    {min}
    {max}
    {disabled}
    scrub
    value={Math.round(camera[key] * 1000) / 1000}
    default={defaultCamera[key]}
    oninput={(value) => preview({ ...camera, [key]: value })}
    onScrubEnd={() => preview()}
    onchange={(value) => change({ ...camera, [key]: value })}
  />
{/snippet}
{#snippet option(key: 'orthographic' | 'fog' | 'dof' | 'shake', label: string)}
  <PropBool
    {label}
    {disabled}
    checked={camera[key]}
    onchange={(v) => change({ ...camera, [key]: v })}
  />
{/snippet}
<PropGroup title={animated ? 'Camera' : 'Canvas camera'} collapsible open={animated}>
  {#if animated}
    <PropBool label="Tween to next keyframe" {disabled} checked={tween} onchange={toggleTween} />
  {/if}
  {@render field('x', 'X')}{@render field('y', 'Y')}{@render field('z', 'Z')}
  {@render field('pitch', 'Pitch', -36000, 36000, '°')}
  {@render field('yaw', 'Yaw', -36000, 36000, '°')}
  {@render field('roll', 'Roll', -36000, 36000, '°')}
  {@render field('zoom', 'Zoom', 0.1, 10000, '%')}
  {@render option('orthographic', 'Orthographic projection')}
  {#if !camera.orthographic}{@render field('fov', 'Field of view', 1, 175, '°')}{/if}
  {@render field('depthScale', 'Z distance multiplier', 0, 1000)}
  <PropGroup title="Clipping" collapsible>
    {@render field('near', 'Near', 0.01, camera.far - 0.01)}
    {@render field('far', 'Far', camera.near + 0.01, 1e8)}
  </PropGroup>
  {@render option('fog', 'Fog')}
  {#if camera.fog}
    <PropRow label="Fog color"
      ><input
        type="color"
        aria-label="Fog color"
        {disabled}
        value={camera.fogColor}
        onchange={(event) => change({ ...camera, fogColor: event.currentTarget.value })}
      /></PropRow
    >
    {@render field('fogStrength', 'Fog strength', 0, 100, '%')}
  {/if}
  {@render option('dof', 'Depth of field')}
  {#if camera.dof}
    {@render field('focus', 'Focal Z')}{@render field(
      'focusRange',
      'Focus depth',
      0,
    )}{@render field('blur', 'Blur', 0, 100, 'px')}
  {/if}
  {@render option('shake', 'Camera shake')}
  {#if camera.shake}
    {@render field('intensity', 'Intensity', 0, 10000, 'px')}
    {@render field('frequency', 'Frequency', 0, 120, 'Hz')}
    {@render field('duration', 'Duration', 0, 10000, 's')}
  {/if}
  <PropButton wide {disabled} onclick={() => change({ ...defaultCamera })}>Reset camera</PropButton>
  {#if add}<PropButton wide {disabled} onclick={add}>Add camera layer</PropButton>{/if}
</PropGroup>
