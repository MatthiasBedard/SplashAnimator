<script lang="ts">
  import type { MotionEase, CubicMotionEase } from '../../../packages/animation/src/motion-frames';
  import { PropChoice, PropGroup, PropNote, PropNumber } from './properties';
  let { value = $bindable<MotionEase>('linear'), label = 'Motion easing', help = 'Changing these controls affects only the next generation.' }: {
    value?: MotionEase; label?: string; help?: string;
  } = $props();
  const mode = $derived(typeof value === 'object' ? value.kind === 'curve' ? 'curve' : 'custom' : value);
  const options = $derived([
    { value: 'linear', label: 'Linear' },
    { value: 'in', label: 'Ease in' },
    { value: 'out', label: 'Ease out' },
    { value: 'in-out', label: 'Ease in and out' },
    { value: 'custom', label: 'Custom cubic curve' },
    ...(mode === 'curve' ? [{ value: 'curve', label: 'Timeline curve', disabled: true }] : []),
  ]);
  function choose(next: string) {
    value = next === 'custom'
      ? { kind: 'cubic', x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 }
      : next as MotionEase;
  }
  function control(key: 'x1' | 'y1' | 'x2' | 'y2', number: number) {
    if (typeof value === 'object' && value.kind === 'cubic') value = { ...value, [key]: number } as CubicMotionEase;
  }
  const keys = ['x1', 'y1', 'x2', 'y2'] as const;
</script>

<PropChoice tooltip="How the tween speeds up and slows down between its keys." label="Easing" ariaLabel={label} {options} value={mode} onchange={choose} />
{#if typeof value === 'object' && value.kind === 'curve'}
  <PropNote>This tween uses a curve drawn in the timeline. Expand the layer in the timeline to edit it, or choose another easing here to replace it.</PropNote>
{:else if typeof value === 'object' && value.kind === 'cubic'}
  {@const cubic = value}
  <PropGroup title="Custom easing controls" tooltip={`X controls time; Y controls progress. Values from 0 to 1 keep motion and opacity within the endpoints. ${help}`}>
    {#each keys as key (key)}
      <PropNumber tooltip={key[0] === 'x' ? `Time of control point ${key[1]}, from 0 to 1.` : `Progress at control point ${key[1]}; outside 0 to 1 overshoots.`} label={key.toUpperCase()} ariaLabel={`${label} ${key.toUpperCase()}`} min={0} max={1} step={0.05} live value={cubic[key]} onchange={(number) => control(key, number)} />
    {/each}
  </PropGroup>
{/if}
