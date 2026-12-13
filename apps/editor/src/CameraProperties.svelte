<script lang="ts">
  import {
    PropBool,
    PropButton,
    PropChoice,
    PropGroup,
    PropNumber,
    PropRow,
    PropText,
  } from './properties';
  import { defaultCamera, type Camera } from '../../../packages/document/src/camera';
  let {
    camera,
    names,
    disabled,
    change,
    preview,
    animated,
    tween,
    toggleTween,
    fields,
    toggleField,
    advanced,
    add,
  }: {
    camera: Camera;
    names: string[];
    disabled: boolean;
    change: (value: Camera) => void;
    preview: (value?: Camera) => void;
    animated: boolean;
    tween: boolean;
    advanced?: (origin: HTMLElement) => void;
    toggleTween: (enabled: boolean) => void;
    fields: readonly (keyof Camera)[];
    toggleField: (field: keyof Camera, enabled: boolean) => void;
    add?: () => void;
  } = $props();
  type NumberField = {
    [K in keyof typeof defaultCamera]: Camera[K] extends number ? K : never;
  }[keyof typeof defaultCamera];
  import { isDynamicTextBinding } from '../../../packages/document/src/dynamic-text';
  const targetOptions = $derived(names.map((name) => ({ value: name, label: name })));
  const targetHelp =
    'Aim at a named symbol or movie clip on a visible, camera-attached layer. Clear to use pitch and yaw.';
  function chooseTarget(name: string) {
    setTarget(name, false);
  }
  let variable = $state(false);
  let targetError = $state('');
  const dynamic = $derived(camera.target ? camera.target.kind === 'variable' : variable);
  function setTarget(value: string, asVariable: boolean) {
    const name = value.trim();
    if (asVariable && name && !isDynamicTextBinding(name)) {
      targetError = 'Use a variable name such as focusActor.';
      return;
    }
    targetError = '';
    const next = { ...camera };
    if (name) next.target = { kind: asVariable ? 'variable' : 'instance', name };
    else delete next.target;
    change(next);
  }
</script>

{#snippet tweenBox(key: keyof Camera, label: string)}
  {@const enabled = fields.includes(key)}
  {@const help =
    typeof camera[key] === 'boolean'
      ? 'Switch halfway through the tween. Uncheck to switch at the next key.'
      : 'Animate to the next key. Uncheck to hold this value until then.'}
  <label class="tween-box" title={'Tween ' + label + '. ' + help}>
    <input
      type="checkbox"
      aria-label={'Tween camera ' + label}
      checked={enabled}
      {disabled}
      onchange={(event) => toggleField(key, event.currentTarget.checked)}
    />
  </label>
{/snippet}

{#snippet field(
  key: NumberField,
  label: string,
  min = -1e7,
  max = 1e7,
  unit?: string,
  tooltip?: string,
)}
  <div class="camera-value">
    <PropNumber
      {label}
      ariaLabel={'Camera ' + label}
      {unit}
      {tooltip}
      {min}
      {max}
      {disabled}
      scrub
      value={Math.round((camera[key] ?? 0) * 1000) / 1000}
      default={defaultCamera[key]}
      oninput={(value) => preview({ ...camera, [key]: value })}
      onScrubEnd={() => preview()}
      onchange={(value) => change({ ...camera, [key]: value })}
    />
    {@render tweenBox(key, label)}
  </div>
{/snippet}
{#snippet option(key: 'orthographic' | 'fog' | 'dof' | 'shake', label: string)}
  <div class="camera-value">
    <PropBool
      {label}
      {disabled}
      checked={camera[key]}
      onchange={(v) => change({ ...camera, [key]: v })}
    />
    {@render tweenBox(key, label)}
  </div>
{/snippet}

{#if animated}
  <PropBool label="Tween to next keyframe" {disabled} checked={tween} onchange={toggleTween} />
  {#if advanced}
    <PropButton wide {disabled} onclick={(event) => advanced?.(event.currentTarget)}
      >Tween settings…</PropButton
    >
  {/if}
{/if}
<div class="camera-heading">
  <span>{animated ? 'Camera properties' : 'New camera defaults'}</span>
  <span
    title={animated
      ? 'Checked properties animate from this key to the next when tweening is on.'
      : 'Choose which values will animate when a camera layer is added.'}>Tween</span
  >
</div>
{@render field(
  'x',
  'X',
  -1e7,
  1e7,
  'px',
  'Move the camera left or right from the center of the stage.',
)}
{@render field(
  'y',
  'Y',
  -1e7,
  1e7,
  'px',
  'Move the camera up or down from the center of the stage.',
)}
{@render field(
  'z',
  'Z',
  -1e7,
  1e7,
  'px',
  'Positive values move the camera forward into the scene.',
)}

<PropGroup title="Rotation">
  {@render field('pitch', 'Pitch', -36000, 36000, '°', 'Tilt the camera up or down.')}
  {@render field('yaw', 'Yaw', -36000, 36000, '°', 'Turn the camera left or right.')}
  {@render field('roll', 'Roll', -36000, 36000, '°', 'Rotate the framing around the viewing axis.')}
</PropGroup>

<PropGroup title="Target">
  {#if dynamic}
    <PropText
      label="Variable"
      ariaLabel="Camera target"
      tooltip="Enter the variable name used by splashCamera.setTarget."
      placeholder="focusActor"
      maxLength={64}
      {disabled}
      value={camera.target?.name ?? ''}
      onchange={(name) => setTarget(name, true)}
    />
  {:else}
    <PropChoice
      label="Look at"
      ariaLabel="Camera target"
      tooltip={targetHelp}
      placeholder="None · manual aim"
      maxLength={200}
      {disabled}
      options={targetOptions}
      value={camera.target?.name ?? ''}
      onchange={chooseTarget}
      oncustom={chooseTarget}
    />
  {/if}
  <PropBool
    label="Script variable"
    ariaLabel="Camera target variable"
    checked={dynamic}
    {disabled}
    onchange={(v) => {
      variable = v;
      setTarget(
        v && !isDynamicTextBinding(camera.target?.name) ? '' : (camera.target?.name ?? ''),
        v,
      );
    }}
  />
  {#if targetError}<small role="alert">{targetError}</small>
  {:else if dynamic}
    <small>Frame script</small>
    <code
      >splashCamera.setTarget({JSON.stringify(camera.target?.name || 'focusActor')}, {JSON.stringify(
        names[0] || 'hero',
      )});</code
    >
  {:else if camera.target && !names.includes(camera.target.name)}
    <small>Waiting for a named symbol or movie clip.</small>
  {/if}
  {#if camera.target}
    {@render field('targetOffsetX', 'Target offset X', -1e7, 1e7, 'px')}
    {@render field('targetOffsetY', 'Target offset Y', -1e7, 1e7, 'px')}
    {@render field('targetOffsetZ', 'Target offset Z')}
    {@render field(
      'targetEase',
      'Target easing',
      -100,
      100,
      '%',
      'Negative values ease in. Positive values ease out. Zero follows the camera tween.',
    )}
    <small>−100 ease in · 0 neutral · 100 ease out</small>
    <PropButton
      wide
      {disabled}
      onclick={() => {
        variable = false;
        setTarget('', false);
      }}>Clear target</PropButton
    >
  {/if}
</PropGroup>

<PropGroup title="Lens">
  {@render field('zoom', 'Zoom', 0.1, 10000, '%')}
  {@render option('orthographic', 'Orthographic projection')}
  {#if !camera.orthographic}
    {@render field(
      'fov',
      'Field of view',
      1,
      175,
      '°',
      'Horizontal angle visible through the lens.',
    )}
  {/if}
  {@render field(
    'depthScale',
    'Z distance multiplier',
    0,
    1000,
    '×',
    'Scale the Z distances assigned to layers and symbols.',
  )}
  <PropGroup title="Clipping" collapsible>
    {@render field('near', 'Near', 0.01, camera.far - 0.01, 'px')}
    {@render field('far', 'Far', camera.near + 0.01, 1e8, 'px')}
  </PropGroup>
</PropGroup>

<PropGroup title="Effects">
  {@render option('fog', 'Fog')}
  {#if camera.fog}
    <div class="camera-value">
      <PropRow label="Fog color">
        <input
          type="color"
          aria-label="Fog color"
          {disabled}
          value={camera.fogColor}
          onchange={(event) => change({ ...camera, fogColor: event.currentTarget.value })}
        />
      </PropRow>
      {@render tweenBox('fogColor', 'Fog color')}
    </div>
    {@render field('fogStrength', 'Fog strength', 0, 100, '%')}
  {/if}
  {@render option('dof', 'Depth of field')}
  {#if camera.dof}
    {@render field('focus', 'Focal Z', -1e7, 1e7, 'px')}
    {@render field('focusRange', 'Focus depth', 0, 1e7, 'px')}
    {@render field('blur', 'Blur', 0, 100, 'px')}
  {/if}
  {@render option('shake', 'Camera shake')}
  {#if camera.shake}
    {@render field('intensity', 'Intensity', 0, 10000, 'px')}
    {@render field('frequency', 'Frequency', 0, 120, 'Hz')}
    {@render field('duration', 'Duration', 0, 10000, 's')}
  {/if}
</PropGroup>

<PropButton wide {disabled} onclick={() => change({ ...defaultCamera })}>Reset camera</PropButton>
{#if add}<PropButton wide {disabled} onclick={add}>Add camera layer</PropButton>{/if}

<style>
  small,
  code {
    display: block;
    overflow-wrap: anywhere;
    font-size: 11px;
    color: var(--text-muted, #aeb4c3);
  }
  .camera-heading {
    display: flex;
    justify-content: space-between;
    margin: 9px 0 4px;
    font-size: 11px;
    color: var(--text-muted, #aeb4c3);
  }
  .camera-value {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 24px;
    gap: 4px;
    align-items: center;
  }
  .camera-value :global(.prop-row),
  .camera-value :global(.prop-bool) {
    margin: 3px 0;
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
