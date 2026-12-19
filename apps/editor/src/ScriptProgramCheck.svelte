<script lang="ts">
  import { onMount } from 'svelte';
  import type { ScriptPlace, ScriptProblem } from '../../../packages/player/src/compile/scripts';
  import { placeName } from '../../../packages/player/src/compile/locate';
  import PopupWindow from './PopupWindow.svelte';
  import { wrapDialogTab } from './dialog-focus';
  let { check, open, dismiss }: {
    check: () => Promise<ScriptProblem[]>;
    open: (place: ScriptPlace, location: { line: number; column: number }) => void;
    dismiss: () => void;
  } = $props();
  let dialog = $state<HTMLDialogElement>(null!), again = $state<HTMLButtonElement>();
  let busy = $state(false), status = $state(''), problems = $state.raw<ScriptProblem[]>([]);
  async function run() {
    busy = true;
    status = 'Checking scripts…';
    try {
      problems = await check();
      status = problems.length ? `${problems.length} problem${problems.length === 1 ? '' : 's'}.` : 'No problems found. Nothing was run.';
    } catch (error) {
      status = error instanceof Error ? error.message : 'The check failed.';
    } finally {
      busy = false;
    }
  }
  onMount(() => {
    dialog.showModal();
    again?.focus({ preventScroll: true });
    void run();
  });
</script>

<PopupWindow title="Check scripts" close={dismiss} class="dialog script-preview-dialog popup-script-program-check" titleId="script-check-title" bind:dialog
  onkeydown={wrapDialogTab} oncancel={(event) => { event.preventDefault(); dismiss(); }}>
  <p>Looks for mistakes in every frame script and TypeScript file of the project.</p>
  <button bind:this={again} aria-disabled={busy} onclick={() => { if (!busy) void run(); }}>Check again</button>
  <p role="status">{status}</p>
  {#if problems.length}<ul>
    {#each problems as problem, index (index)}
      <li><button onclick={() => { dismiss(); open(problem.place, problem); }}>{placeName(problem.place)}, line {problem.line}: {problem.message}</button></li>
    {/each}
  </ul>{/if}
</PopupWindow>

<style>
  :global(.popup-script-program-check) { position: fixed; inset: 0; margin: auto; width: min(620px, calc(100vw - 32px)); color: inherit; }
  :global(.popup-script-program-check::backdrop) { background: #11151cbf; backdrop-filter: blur(4px); }
  p { font-size: 13px; }
  ul { max-height: 50vh; overflow: auto; padding-left: 18px; }
  li button { text-align: left; white-space: normal; }
</style>
