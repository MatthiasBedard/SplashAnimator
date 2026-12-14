<script lang="ts">
  import type { Vector } from '@splash/document';
  import { appliedSymbolEffects, SYMBOL_EFFECTS, symbolEffectVisible, type SymbolEffectId, type SymbolEffectPatch } from '../../../packages/document/src/symbol-effects';
  import { blendModes, isBlendMode } from '../../../packages/document/src/blend-modes';
  import NumberSlider from './NumberSlider.svelte';
  import BlurControls from './BlurControls.svelte';
  import TintControls from './TintControls.svelte';
  import FilterControls from './FilterControls.svelte';
  import { FILTER_FIELDS } from '../../../packages/document/src/filters';
  import LayerOptionIcon from './LayerOptionIcon.svelte';

  let { instance, button, disabled, scope, maxBlur, collapsed, oncollapse, onvisibility, onchange }: {
    instance: Vector; button: boolean; disabled: boolean; scope: unknown; maxBlur: number;
    collapsed: readonly SymbolEffectId[];
    oncollapse: (id: SymbolEffectId) => void;
    onvisibility: (id: SymbolEffectId, visible: boolean) => void;
    onchange: (patch: SymbolEffectPatch, label: string) => void;
  } = $props();
  const panelId = $props.id();
  const supported = $derived(SYMBOL_EFFECTS.filter(effect => !button || 'buttons' in effect));
  const applied = $derived(appliedSymbolEffects(instance, button));
  const available = $derived(supported.filter(effect => instance[effect.field] === undefined));
  let dragged = $state<SymbolEffectId>();
  let dropTarget = $state<SymbolEffectId>();

  function move(from: number, to: number) {
    if (disabled || from === to || from < 0 || to < 0 || to >= applied.length) return;
    const order = applied.map(effect => effect.id);
    const [id] = order.splice(from, 1);
    order.splice(to, 0, id);
    onchange({ instanceEffectOrder: order }, 'Reorder effects');
  }

  function startDrag(event: DragEvent, id: SymbolEffectId) {
    if (disabled || applied.length < 2 || !event.dataTransfer) {
      event.preventDefault();
      return;
    }
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-splash-effect', id);
    dragged = id;
  }

  function dragOver(event: DragEvent, id: SymbolEffectId) {
    if (disabled || !dragged || dragged === id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    dropTarget = id;
  }

  function clearDrag() {
    dragged = dropTarget = undefined;
  }

  function drop(event: DragEvent, id: SymbolEffectId, index: number) {
    if (!dragged || disabled) return;
    event.preventDefault();
    if (dragged !== id) move(applied.findIndex(effect => effect.id === dragged), index);
    clearDrag();
  }

  function add(event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    const effect = available.find(effect => effect.id === select.value);
    select.value = '';
    if (effect && !disabled) {
      const initial = effect.id === 'blur' ? Math.min(effect.initial, maxBlur) : structuredClone(effect.initial);
      onchange({ [effect.field]: initial }, `Add ${effect.label.toLowerCase()} effect`);
    }
  }
</script>

<label class="property-line">Add effect
  <select aria-label="Add effect" value="" disabled={disabled || !available.length} onchange={add}>
    <option value="" disabled>{available.length ? 'Choose an effect' : 'All effects added'}</option>
    {#each available as effect (effect.id)}
      <option value={effect.id}>{effect.label}</option>
    {/each}
  </select>
</label>
{#each applied as effect, index (effect.id)}
  {@const visible = symbolEffectVisible(instance, effect.id)}
  <section class="effect" class:drop-target={effect.id === dropTarget} aria-label={effect.label + ' effect'}
    ondragover={event => dragOver(event, effect.id)} ondrop={event => drop(event, effect.id, index)}>
    <header>
      <button type="button" class="effect-toggle" aria-expanded={!collapsed.includes(effect.id)}
        aria-controls={panelId + '-' + effect.id} onclick={() => oncollapse(effect.id)}>
        <span class="chevron" aria-hidden="true"></span>{effect.label}
      </button>
      {#if applied.length > 1}
        <span class="drag-handle" class:draggable={!disabled} aria-hidden="true" title="Drag to reorder"
          draggable={!disabled} ondragstart={event => startDrag(event, effect.id)} ondragend={clearDrag}>⠿</span>
        <button type="button" aria-label={'Move ' + effect.label + ' up'} title="Move up"
          disabled={disabled || index === 0} onclick={() => move(index, index - 1)}>↑</button>
        <button type="button" aria-label={'Move ' + effect.label + ' down'} title="Move down"
          disabled={disabled || index === applied.length - 1} onclick={() => move(index, index + 1)}>↓</button>
      {/if}
      <button type="button" aria-label={`${effect.label} effect visibility`} aria-pressed={visible}
        title={visible ? `Hide ${effect.label.toLowerCase()} effect on all frames` : `Show ${effect.label.toLowerCase()} effect on all frames`}
        {disabled} onclick={() => onvisibility(effect.id, !visible)}>
        <LayerOptionIcon kind="hide" active={visible} />
      </button>
      <button type="button" aria-label={`Remove ${effect.label.toLowerCase()} effect`}
        {disabled} onclick={() => onchange({ [effect.field]: undefined }, `Remove ${effect.label.toLowerCase()} effect`)}>×</button>
    </header>
    <div id={panelId + '-' + effect.id} hidden={collapsed.includes(effect.id)}>
    {#if effect.id === 'opacity'}
      <NumberSlider label="Object opacity" caption="Opacity (%)" value={(instance.opacity ?? 1) * 100}
        min={0} max={100} {disabled} {scope} onchange={value => {
          if (Number.isFinite(value) && value >= 0 && value <= 100)
            onchange({ opacity: value / 100 }, 'Change symbol opacity');
        }}/>
    {:else if effect.id === 'tint'}
      <TintControls label="Instance" tint={instance.instanceTint} {disabled} {scope} reset={false}
        onchange={patch => {
          if (patch && instance.instanceTint)
            onchange({ instanceTint: { ...instance.instanceTint, ...patch } }, 'Change instance tint');
        }}/>
    {:else if effect.id === 'blur'}
      <BlurControls label={instance.symbolPlayback?.mode === 'movie' ? 'Movie clip blur' : 'Graphic blur'}
        value={instance.instanceBlur} max={maxBlur} {disabled} {scope}
        onchange={value => onchange({ instanceBlur: value || undefined }, 'Change instance blur')} />
    {:else if effect.id === 'blend'}
      <label class="property-line">Mode
        <select aria-label="Instance blend mode" value={instance.instanceBlend ?? 'normal'} {disabled}
          onchange={event => {
            const value = event.currentTarget.value;
            if (value === 'normal' || isBlendMode(value))
              onchange({ instanceBlend: value === 'normal' ? undefined : value }, 'Change instance blend mode');
          }}>
          <option value="normal">Normal</option>
          {#each blendModes as [value, label] (value)}
            <option {value}>{label}</option>
          {/each}
        </select>
      </label>
    {:else}
      {@const field = FILTER_FIELDS.find(name => name === effect.field)}
      {@const value = field && instance[field]}
      {#if field && value}
        <FilterControls {field} label={effect.label} {value} {disabled} {scope}
          onchange={next => onchange({ [field]: next }, `Change ${effect.label.toLowerCase()} effect`)} />
      {/if}
    {/if}
    </div>
  </section>
{/each}

<style>
  select { max-width: 100%; min-width: 0; }
  .effect { border-top: 1px solid var(--line); padding-block: 8px; }
  .drop-target { border-top-color: var(--accent); }
  header { display: flex; align-items: center; gap: 4px; }
  header button { min-width: 24px; padding: 0 4px; }
  header .effect-toggle {
    display: flex; align-items: center; gap: 7px; flex: 1; min-width: 0;
    border-color: transparent; background: transparent; text-align: left; font-weight: 600;
  }
  .chevron { width: 6px; height: 6px; border: solid currentColor; border-width: 0 1px 1px 0; transform: rotate(-45deg); }
  [aria-expanded="true"] .chevron { transform: translateY(-2px) rotate(45deg); }
  .drag-handle { opacity: .55; padding: 0 2px; }
  .drag-handle.draggable { cursor: grab; }
</style>
