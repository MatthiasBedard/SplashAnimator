<script lang="ts">
  import { onMount } from 'svelte';
  import type { ScriptPlace } from '../../../packages/player/src/compile/scripts';
  import { openTestWindow, type TestMovie } from '../../../packages/player/src/test/window';
  let { movie, saved, save, go, close }: {
    movie: TestMovie;
    saved: Record<string, string>;
    save: (saved: Record<string, string>) => void;
    go: (place: ScriptPlace, line: number, column: number) => void;
    close: () => void;
  } = $props();
  let dialog: HTMLDialogElement, host: HTMLDivElement;
  onMount(() => {
    const before = document.activeElement;
    dialog.showModal();
    const test = openTestWindow(host, movie, { saved, onSave: save, go, close });
    test.focus();
    return () => {
      test.destroy();
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  });
</script>

<!-- Escape belongs to the movie. -->
<dialog bind:this={dialog} aria-label="Test Movie" oncancel={(event) => event.preventDefault()}>
  <div bind:this={host}></div>
</dialog>

<style>
  dialog {
    width: min(1280px, calc(100vw - 32px));
    height: calc(100vh - 32px);
    max-width: none;
    max-height: none;
    padding: 0;
    overflow: hidden;
    border: 1px solid #3a3e4c;
    border-radius: 8px;
    background: #1e2028;
  }
  dialog::backdrop { background: rgb(0 0 0 / 55%); }
  div { height: 100%; }
</style>
