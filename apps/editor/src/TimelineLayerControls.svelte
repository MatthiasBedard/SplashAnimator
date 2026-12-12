<script lang="ts">
  import type { ShortcutAction } from './editor-shortcuts';
  import type { Layer } from '../../../packages/document/src';
  import CameraIcon from './CameraIcon.svelte';
  import InlineLayerName from './InlineLayerName.svelte';
  import LayerOptionIcon from './LayerOptionIcon.svelte';
  import { DEFAULT_LAYER_OUTLINE } from './layer-outline';
  let {
    layer,
    current,
    attach,
    shortcutTitle,
    renameShortcut,
    isRenameKey,
    label = layer.name,
    icon = '▱',
    tween = '',
    renaming = false,
    name = layer.name,
    select,
    rename,
    commit,
    cancel,
    toggle,
  }: {
    layer: Layer;
    current: boolean;
    attach?:()=>void;
    renameShortcut?: string;
    isRenameKey: (event:KeyboardEvent) => boolean;
    shortcutTitle: (label:string, action:ShortcutAction) => string;
    label?: string;
    icon?: string;
    tween?: string;
    renaming?: boolean;
    name?: string;
    select: () => void;
    rename: () => void;
    commit: (name: string, restore: boolean) => void;
    cancel: (restore: boolean) => void;
    toggle: (kind: 'outline' | 'visible' | 'locked') => void;
  } = $props();

  function renameKey(event: KeyboardEvent) {
    if (event.defaultPrevented || !isRenameKey(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) rename();
  }
</script>

{#if renaming}<InlineLayerName {name} {commit} {cancel} />{:else}<button
    class="layer-name"
    aria-current={current || undefined}
    aria-keyshortcuts={renameShortcut}
    title={shortcutTitle((layer.collisionLayer?'Collision layer · ':'')+'Rename '+label,'renameLayer')}
    onkeydown={renameKey}
    ondblclick={rename}
    onclick={select}>{#if layer.cameraLayer}<CameraIcon/>{:else}{icon}{/if} <span>{label}</span></button
  >{/if}
{#if tween}<small aria-label={`${tween} layer`} title={tween}
    >{tween === 'Shape tween' ? 'S' : tween === 'Motion tween' ? 'M' : 'M/S'}</small
  >{/if}
{#if attach && !layer.cameraLayer}
  <button class="layer-option" aria-label={'Attach to camera '+layer.name} title="Attach to camera"
    aria-pressed={!layer.detached} onclick={attach}>{#if !layer.detached}<CameraIcon/>{/if}</button>
{/if}
<button
  class="layer-option"
  aria-label={`Toggle outline ${layer.name}`}
  title={shortcutTitle(layer.outline ? 'Show layer artwork' : 'Show layer outlines','outlineLayer')}
  aria-pressed={layer.outline ?? false}
  style:color={layer.outlineColor ?? DEFAULT_LAYER_OUTLINE}
  onclick={() => toggle('outline')}
  ><LayerOptionIcon kind="outline" active={layer.outline ?? false} /></button
>
<button
  class="layer-option"
  aria-label={`Toggle visibility ${layer.name}`}
  aria-pressed={!layer.visible}
  title={shortcutTitle('Toggle visibility','showLayer')}
  onclick={() => toggle('visible')}><LayerOptionIcon kind="hide" active={layer.visible} /></button
>
<button
  class="layer-option"
  aria-label={`Toggle lock ${layer.name}`}
  aria-pressed={layer.locked}
  title={shortcutTitle(layer.locked ? 'Unlock layer' : 'Lock layer','lockLayer')}
  onclick={() => toggle('locked')}><LayerOptionIcon kind="lock" active={layer.locked} /></button
>
