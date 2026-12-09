<script lang="ts">
  import type { MotionRotation } from '../../../packages/animation/src/motion-rotation';
  import { PropBool, PropChoice, PropGroup, PropNumber } from './properties';
  let { value = $bindable<MotionRotation>({ direction: 'shortest', turns: 0 }), label = 'Motion rotation' }: {
    value?: MotionRotation; label?: string;
  } = $props();
  const directions = [
    { value: 'shortest', label: 'Shortest' },
    { value: 'clockwise', label: 'Clockwise' },
    { value: 'counterclockwise', label: 'Counterclockwise' },
  ] as const;
  function rigid(on: boolean) {
    value = {
      ...value,
      rigidGroups: on,
      groupDepth: on ? value.groupDepth : undefined,
      savedGroupPivots: on ? value.savedGroupPivots : undefined,
      uniformGroupScale: on ? value.uniformGroupScale : undefined,
      axisGroupScale: on ? value.axisGroupScale : undefined,
      axisGroupShear: on ? value.axisGroupShear : undefined,
      rigidPivot: on ? value.rigidPivot : undefined,
    };
  }
  const axes = ['x', 'y'] as const;
</script>

<PropChoice label="Rotation" ariaLabel={label} options={directions} value={value.direction} onchange={(direction) => {
  value = { ...value, direction, turns: direction === 'shortest' ? 0 : value.turns };
}} />
{#if value.direction !== 'shortest'}
  <PropNumber label="Extra full turns" ariaLabel={`${label} extra turns`} int min={0} live
    tooltip="Adds full turns in the chosen direction between endpoint poses. Easing controls rotation progress; endpoint keys stay unchanged."
    value={value.turns} onchange={(turns) => value = { ...value, turns }} />
{/if}

<PropBool label={(value.groupDepth ?? 0) > 0 ? 'Move nested groups rigidly' : 'Move outer groups rigidly'} ariaLabel={`${label} rigid groups`}
  tooltip="Each group at the chosen nesting level rotates around its first artwork member and shares that member's path. Endpoint offsets and rotation must agree; node and primitive interpolation must be off. Authored endpoint keys stay exact."
  checked={value.rigidGroups === true} onchange={rigid} />

{#if value.rigidGroups}
  <PropGroup title="Rigid groups" tooltip="With Position path, the preview shows the first member's reference route before pivot orbit corrections.">
    <PropNumber label="Group nesting level" ariaLabel={`${label} group nesting level`} int min={0} live
      tooltip="Zero moves outer groups together. One moves their immediate subgroups independently; higher levels select deeper groups. Every selected track needs a group with at least two members at that level."
      value={value.groupDepth ?? 0} onchange={(groupDepth) => value = { ...value, groupDepth }} />
    <PropBool label="Scale groups uniformly" ariaLabel={`${label} uniform group scale`}
      tooltip="Needs Interpolate scale and skew. Each group requires one positive scale ratio for all member bases and offsets."
      checked={value.uniformGroupScale === true}
      onchange={(on) => value = { ...value, uniformGroupScale: on, axisGroupScale: on ? undefined : value.axisGroupScale, axisGroupShear: on ? undefined : value.axisGroupShear }} />
    <PropBool label="Scale group X and Y independently" ariaLabel={`${label} axis group scale`}
      tooltip="Needs Interpolate scale and skew. Positive X/Y ratios apply in document axes before shared rotation. Every member endpoint must agree."
      checked={value.axisGroupScale === true}
      onchange={(on) => value = { ...value, axisGroupScale: on, axisGroupShear: on ? value.axisGroupShear : undefined, uniformGroupScale: on ? undefined : value.uniformGroupScale }} />
    {#if value.axisGroupScale}
      <PropBool label="Shear group axes" ariaLabel={`${label} group shear`}
        tooltip="Interpolates shared X/Y shear in document axes before rotation. The combined transform must preserve orientation throughout the span."
        checked={value.axisGroupShear === true} onchange={(on) => value = { ...value, axisGroupShear: on }} />
    {/if}
    <PropBool label="Custom rigid pivot" ariaLabel={`${label} custom rigid pivot`}
      checked={!!value.rigidPivot}
      onchange={(on) => value = { ...value, rigidPivot: on ? { x: 0, y: 0 } : undefined, savedGroupPivots: on ? undefined : value.savedGroupPivots }} />
    <PropBool label="Use group leaders' saved pivots" ariaLabel={`${label} saved group pivots`}
      tooltip="Each selected group uses its first member's saved artwork pivot. Every group leader needs a saved pivot."
      checked={value.savedGroupPivots === true}
      onchange={(on) => value = { ...value, savedGroupPivots: on, rigidPivot: on ? undefined : value.rigidPivot }} />
    {#if value.rigidPivot}
      {@const pivot = value.rigidPivot}
      {#each axes as axis (axis)}
        <PropNumber label={`Pivot offset ${axis.toUpperCase()}`} ariaLabel={`${label} rigid pivot ${axis}`} unit="px" live
          tooltip="Document-space offset from each group's first member at the start. The pivot travels to its rotated, optionally scaled endpoint offset."
          value={pivot[axis]} onchange={(n) => value = { ...value, rigidPivot: { ...pivot, [axis]: n } }} />
      {/each}
    {/if}
  </PropGroup>
{/if}
