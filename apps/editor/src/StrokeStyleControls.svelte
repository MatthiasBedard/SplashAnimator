<script lang="ts">
  import { PropChoice, PropNumber } from './properties';
  import {
    defaultStrokeStyle, MAX_STROKE_DASH, STROKE_STYLE_OPTIONS, strokeStyleKinds,
    type StrokeStyle, type StrokeStyleKind,
  } from '../../../packages/document/src/stroke-style';

  // Line style of the selected artwork, with the settings of the chosen style.
  let { value, disabled = false, onchange }: {
    value: StrokeStyle | undefined;
    disabled?: boolean;
    onchange: (style: StrokeStyle | undefined) => void;
  } = $props();

  const STYLE_CHOICES = [{ value: 'solid', label: 'Solid' }, ...strokeStyleKinds.map(([kind, label]) => ({ value: kind as string, label }))];
  const title = (id: string) => id.charAt(0).toUpperCase() + id.slice(1).replaceAll('-', ' ');
  const choices = (ids: readonly string[]) => ids.map((id) => ({ value: id, label: title(id) }));
  const LABELS: Record<string, [label: string, tooltip: string]> = {
    pattern: ['Pattern', 'How the ragged line is broken up.'],
    waveHeight: ['Wave height', 'How far the line strays from its path.'],
    waveLength: ['Wave length', 'How often the line changes direction.'],
    dotSize: ['Dot size', 'Size of the stipple dots.'],
    variation: ['Dot variation', 'How much the dots differ in size.'],
    density: ['Density', 'How closely the dots are packed.'],
    thickness: ['Thickness', 'Thickness of each hatch line.'],
    space: ['Space', 'Distance between hatch lines.'],
    jiggle: ['Jiggle', 'How unevenly the hatch lines are spaced.'],
    rotate: ['Rotate', 'How much the hatch lines turn away from square.'],
    curve: ['Curve', 'How much each hatch line bends.'],
    length: ['Length', 'How much the hatch lines differ in length.'],
  };
  const options = $derived(
    value && value.kind !== 'dashed' && value.kind !== 'dotted'
      ? (Object.entries(STROKE_STYLE_OPTIONS[value.kind]) as [string, readonly string[]][])
      : [],
  );
  const setting = (field: string) => (value as unknown as Record<string, string | number>)[field];
  function set(field: string, next: string | number) {
    if (value && !disabled) onchange({ ...value, [field]: next } as StrokeStyle);
  }
  function setLength(field: string, next: number, min: number) {
    if (Number.isFinite(next)) set(field, Math.max(min, Math.min(MAX_STROKE_DASH, next)));
  }
</script>

<PropChoice label="Style" ariaLabel="Stroke style" tooltip="Solid, dashed, dotted, ragged, stipple or hatched line." {disabled}
  value={value?.kind ?? 'solid'} options={STYLE_CHOICES}
  onchange={kind => onchange(kind === 'solid' ? undefined : kind === value?.kind ? value : defaultStrokeStyle(kind as StrokeStyleKind))} />
{#if value?.kind === 'dashed'}
  <PropNumber label="Dash" ariaLabel="Stroke dash length" tooltip="Length of each dash in pixels." unit="px" min={0.1} max={MAX_STROKE_DASH} default={6} {disabled}
    value={value.dash} onchange={next => setLength('dash', next, 0.1)} />
  <PropNumber label="Gap" ariaLabel="Stroke dash gap" tooltip="Space between dashes in pixels." unit="px" min={0.1} max={MAX_STROKE_DASH} default={6} {disabled}
    value={value.gap} onchange={next => setLength('gap', next, 0.1)} />
{:else if value?.kind === 'dotted'}
  <PropNumber label="Dot spacing" ariaLabel="Stroke dot spacing" tooltip="Space between dots in pixels." unit="px" min={0} max={MAX_STROKE_DASH} default={3} {disabled}
    value={value.gap} onchange={next => setLength('gap', next, 0)} />
{/if}
{#each options as [field, ids] (field)}
  <PropChoice label={LABELS[field][0]} ariaLabel={'Stroke ' + LABELS[field][0].toLowerCase()} tooltip={LABELS[field][1]} {disabled}
    value={setting(field) as string} options={choices(ids)} onchange={next => set(field, next)} />
{/each}
