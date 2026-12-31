<script lang="ts">
  import { onMount, tick } from 'svelte';
  import PopupWindow from './PopupWindow.svelte';
  import { request } from './storage';

  type Size = { files: number; bytes: number };
  type Report = { stamp: string; history: (Size & { savedAt: string })[]; unused: Size; deferred: number };
  type Selection = { stamp: string; keep: number; unused: boolean };

  let { name, folder, revision, undoCount, redoCount, retainedBytes, apply, close }: {
    name: string;
    folder: string | null;
    revision: string | null;
    undoCount: number;
    redoCount: number;
    retainedBytes: number;
    apply: (undo: boolean, cleanup: Selection | null, message: string) => Promise<void>;
    close: () => void;
  } = $props();

  let report = $state.raw<Report>();
  let scanning = $state(false), running = $state(false), confirm = $state(false);
  let undo = $state(false), history = $state(false), unused = $state(false);
  let keep = $state(0), failure = $state('');
  let back = $state<HTMLButtonElement>(), review = $state<HTMLButtonElement>();
  const steps = $derived(undoCount + redoCount);
  const removed = $derived(report?.history.slice(keep) ?? []);
  const old = $derived(removed.reduce((sum, item) => sum + item.bytes, 0));
  const files = $derived((history ? removed.reduce((sum, item) => sum + item.files, 0) : 0) +
    (unused ? report?.unused.files ?? 0 : 0));
  const disk = $derived((history ? old : 0) + (unused ? report?.unused.bytes ?? 0 : 0));
  const memory = $derived(undo ? retainedBytes : 0);

  function size(bytes: number) {
    if (bytes < 1024) return bytes + ' B';
    const power = Math.min(3, Math.floor(Math.log(bytes) / Math.log(1024)));
    return (bytes / 1024 ** power).toLocaleString(undefined, { maximumFractionDigits: 1 }) +
      ' ' + ['B', 'KiB', 'MiB', 'GiB'][power];
  }
  function count(value: number, noun: string) {
    return value.toLocaleString() + ' ' + noun + (value === 1 ? '' : 's');
  }
  function date(iso: string) {
    return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }
  async function scan() {
    if (!folder || !revision) return;
    scanning = true;
    failure = '';
    report = undefined;
    history = unused = false;
    try {
      const result = await request<Report>('cleanup', { project: folder, revision });
      keep = result.history.length > 5 ? 5 : result.history.length > 1 ? 1 : 0;
      report = result;
    } catch (cause) { failure = String(cause); }
    finally { scanning = false; }
  }
  onMount(() => { void scan(); });

  async function toggleReview(show: boolean) {
    confirm = show;
    await tick();
    (show ? back : review)?.focus();
  }
  async function run() {
    if (running || !confirm || !(undo || files)) return;
    running = true;
    const selection = report && files ? {
      stamp: report.stamp, keep: history ? keep : report.history.length, unused,
    } : null;
    try {
      const summary = [files ? `Removed ${count(files, 'file')} (${size(disk)})` : '',
        undo ? `Cleared ${count(steps, 'history step')} (${size(memory)})` : ''].filter(Boolean).join(' · ');
      await apply(undo, selection, summary);
    } catch (cause) {
      failure = String(cause) + ' Scan again to check what remains.';
      confirm = history = unused = false;
      report = undefined;
    } finally { running = false; }
  }
</script>

<PopupWindow title="Cleanup Project" class="dialog cleanup-project" {close} closeDisabled={running} focus=".cancel">
  <div class="heading">
    <span class="eyebrow">{confirm ? 'REVIEW CLEANUP' : 'CURRENT PROJECT'}</span>
    <h2>{name}</h2>
  </div>
  {#if confirm}
    <p class="warning">This cleanup cannot be undone. Back up the project first if you might need an older version.</p>
    <ul>
      {#if undo}<li>Clear {count(steps, 'Undo and Redo step')} from this tab.</li>{/if}
      {#if history && removed.length}
        <li>Delete {count(removed.length, 'previous revision')} and their unshared files. The newest revision to be removed is from {date(removed[0].savedAt)}.</li>
      {/if}
      {#if unused && report}<li>Delete {count(report.unused.files, 'unused project file')}.</li>{/if}
    </ul>
    {#if files}<p>The current save and latest autosave will stay in the project.</p>{/if}
  {:else}
    <p>Choose what to remove. Your open artwork and imported assets stay in place.</p>
    <section>
      <label>
        <input type="checkbox" bind:checked={undo} disabled={!steps} />
        <strong>Undo and Redo steps</strong><b>{size(retainedBytes)}</b>
      </label>
      <p>{undoCount} Undo · {redoCount} Redo. Frees memory in this tab only.</p>
    </section>
    {#if !folder}
      <p>Save the project to a folder to manage recovery history and unused files.</p>
    {:else if scanning}
      <p role="status">Checking saved revisions and file references…</p>
    {:else if report}
      <section>
        <label>
          <input type="checkbox" bind:checked={history} disabled={!report.history.length} />
          <strong>Recovery history</strong><b>{size(old)}</b>
        </label>
        <p>{count(report.history.length, 'previous revision')}. Always keeps the current save and latest autosave.</p>
        {#if report.history.length}
          <div class="keep">
            <select aria-label="Previous revisions to keep" bind:value={keep}>
              {#each [1, 5, 10, 25, 50].filter(n => n < (report?.history.length ?? 0)) as n}
                <option value={n}>{n === 1 ? 'Keep newest revision' : 'Keep newest ' + n}</option>
              {/each}
              <option value={0}>Remove all previous revisions</option>
            </select>
            <span>{removed.length} to remove</span>
          </div>
          {#if keep && history}
            <p>Oldest revision kept · {date(report.history[keep - 1].savedAt)}</p>
          {/if}
        {/if}
      </section>
      <section>
        <label>
          <input type="checkbox" bind:checked={unused} disabled={!report.unused.files} />
          <strong>Unused project files</strong><b>{size(report.unused.bytes)}</b>
        </label>
        <p>{count(report.unused.files, 'generated file')} outside all saved revisions. Only scene, timeline and vector files older than one hour qualify.</p>
        {#if report.deferred}<p>Leaving {count(report.deferred, 'recent or unverifiable file')} in place.</p>{/if}
      </section>
    {/if}
    {#if failure}
      <p role="alert">{failure}</p>
      {#if folder}<button type="button" onclick={scan}>Scan again</button>{/if}
    {/if}
  {/if}
  <div class="totals" aria-live="polite">
    <span>Disk <b>{size(disk)}</b> · {count(files, 'file')}</span>
    <span>Memory <b>{size(memory)}</b></span>
  </div>
  <footer>
    {#if confirm}
      <button bind:this={back} disabled={running} onclick={() => toggleReview(false)}>Back</button>
      <button class="primary-button" disabled={running} onclick={run}>{running ? 'Cleaning…' : 'Clean up project'}</button>
    {:else}
      <button class="cancel" onclick={close}>Cancel</button>
      <button bind:this={review} class="primary-button" disabled={scanning || !(undo || files)} onclick={() => toggleReview(true)}>Review cleanup…</button>
    {/if}
  </footer>
</PopupWindow>

<style>
  :global(dialog.cleanup-project) {
    position: fixed; inset: 0; margin: auto; width: min(520px, calc(100vw - 24px)); color: inherit;
  }
  :global(dialog.cleanup-project::backdrop) { background: #11151cbf; backdrop-filter: blur(4px); }
  .heading h2 { margin: 6px 0; overflow-wrap: anywhere; }
  section { border-top: 1px solid var(--accent-divider); padding: 14px 0; }
  label { display: grid; grid-template-columns: 18px 1fr auto; align-items: center; gap: 10px; cursor: pointer; }
  label:has(input:disabled) { cursor: default; opacity: .65; }
  input { width: 17px; height: 17px; margin: 0; accent-color: var(--brand); }
  strong { font-size: 14px; }
  b { font-variant-numeric: tabular-nums; }
  p, li { font-size: 13px; line-height: 1.55; }
  section p { margin: 4px 0 0 28px; }
  .keep, footer, .totals { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
  .keep { margin: 10px 0 0 28px; font-size: 12px; }
  select { max-width: 100%; min-height: 34px; }
  .totals { padding: 12px 0; border-top: 1px solid var(--accent-divider); font-size: 13px; }
  footer { justify-content: flex-end; margin-top: 6px; }
  footer button { width: auto; min-height: 38px; margin: 0; padding: 8px 14px; }
  .warning, [role='alert'] { color: inherit; border-left: 3px solid #eaa54a; padding-left: 12px; overflow-wrap: anywhere; }
</style>
