<script lang="ts">
  import LibraryIcon from './LibraryIcon.svelte';
  /** An item of a linked project that this project does not use yet. Using it (drag, place,
   * edit or Import to project) brings it in as a linked asset; Clone Asset copies it. */
  let {
    name,
    kind,
    project,
    itemKey,
    selected,
    pick,
    open,
    context,
    drag,
  }: {
    name: string;
    kind: string;
    project: string;
    itemKey: string;
    selected: boolean;
    pick: () => void;
    open: () => void;
    context: (e: MouseEvent) => void;
    drag: (e: DragEvent) => void;
  } = $props();
</script>

<button
  type="button"
  role="option"
  aria-selected={selected}
  aria-label={'Linked item ' + name}
  title={`${name} · from ${project}. Drag it to the stage, or right-click for Import to project and Clone Asset.`}
  class="library-record-row library-item-row linked-library-row"
  class:library-selected={selected}
  data-linked-key={itemKey}
  tabindex="-1"
  draggable="true"
  ondragstart={drag}
  onclick={pick}
  ondblclick={open}
  oncontextmenu={context}
  onkeydown={(e) => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); open(); }
    else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      const box = e.currentTarget.getBoundingClientRect();
      context(new MouseEvent('contextmenu', { clientX: box.left, clientY: box.bottom }));
    }
  }}
>
  <span role="img" aria-label={kind}><LibraryIcon {kind} /></span>
  <strong>{name}</strong><code title="Not used in this project yet">linked</code>
</button>

<style>
  .linked-library-row {
    width: 100%;
    border: 0;
    border-bottom: 1px solid #454a56;
    border-radius: 0;
    text-align: left;
    color: var(--linked-library, #6fb3ff);
    background: transparent;
    user-select: none;
  }
  .linked-library-row:hover {
    background: #2f3a4c;
  }
  .linked-library-row.library-selected {
    background: #24456f;
    color: white;
  }
  .linked-library-row code {
    opacity: 0.7;
  }
</style>
