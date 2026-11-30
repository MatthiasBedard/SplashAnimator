<script lang="ts">
  import { audioWaveformPath } from './audio-waveform';

  let { path, audio, clipNumber, first, end, minimum, load, change }: {
    path: string;
    audio: { frames: number; sampleRate: number; channels: number };
    clipNumber: number;
    first: number;
    end: number;
    minimum: number;
    load: (path: string, signal: AbortSignal) => Promise<Blob>;
    change: (edge: 'in' | 'out', sample: number) => void;
  } = $props();

  const columns = 640;
  const edges = ['in', 'out'] as const;
  let waveform = $state<string>();
  let issue = $state('');
  let plot = $state<HTMLDivElement>();
  const valid = $derived(Number.isSafeInteger(first) && Number.isSafeInteger(end) &&
    Number.isSafeInteger(minimum) && first >= 0 && end <= audio.frames && end - first >= minimum);
  let drag: { pointer: number; edge: 'in' | 'out'; x: number; sample: number } | undefined;

  $effect(() => {
    const source = path, { frames, sampleRate, channels } = audio, read = load;
    const controller = new AbortController(), signal = controller.signal;
    const deadline = Date.now() + 10000;
    const timer = setTimeout(() => {
      issue = 'Source waveform preparation timed out.';
      controller.abort();
    }, 10000);
    waveform = undefined;
    issue = '';
    void (async () => {
      try {
        const { decodePcm16WavAsync } = await import('../../../packages/audio/src/wav-async');
        signal.throwIfAborted();
        const blob = await read(source, signal);
        signal.throwIfAborted();
        if (blob.size < 12 || blob.size > 64 * 1024 * 1024) throw Error('Invalid or oversized source WAV.');
        const data = new Uint8Array(await blob.arrayBuffer());
        signal.throwIfAborted();
        if (data.length !== blob.size) throw Error('The source WAV size changed.');
        const pcm = await decodePcm16WavAsync(data, { signal, maxPcmBytes: frames * channels * 4,
          timeoutMs: Math.max(1, deadline - Date.now()) });
        if (pcm.frames !== frames || pcm.sampleRate !== sampleRate || pcm.channels.length !== channels)
          throw Error('The source WAV does not match its library metadata.');
        const result = await audioWaveformPath(pcm.channels, sampleRate, sampleRate / frames, 0, columns, columns, signal);
        signal.throwIfAborted();
        waveform = result;
      } catch (cause) {
        if (!signal.aborted) issue = cause instanceof Error ? cause.message : String(cause);
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => { clearTimeout(timer); controller.abort(); };
  });

  function bounds(edge: 'in' | 'out') {
    return edge === 'in' ? { low: 0, high: end - minimum } : { low: first + minimum, high: audio.frames };
  }

  function update(edge: 'in' | 'out', value: number) {
    if (!valid) return;
    const { low, high } = bounds(edge);
    change(edge, Math.max(low, Math.min(high, Math.round(value))));
  }

  function start(event: PointerEvent, edge: 'in' | 'out', sample: number) {
    if (!event.isPrimary || event.button !== 0 || drag || !valid) return;
    const handle = event.currentTarget as HTMLElement;
    handle.focus();
    handle.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, edge, x: event.clientX, sample };
    event.preventDefault();
  }

  function move(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId || !plot) return;
    const width = plot.getBoundingClientRect().width;
    if (width) update(drag.edge, drag.sample + (event.clientX - drag.x) * audio.frames / width);
  }

  function stop(event: PointerEvent) {
    if (drag?.pointer === event.pointerId) drag = undefined;
  }

  function key(event: KeyboardEvent, edge: 'in' | 'out', sample: number) {
    const step = event.shiftKey ? 10 : 1, { low, high } = bounds(edge);
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') update(edge, sample - step);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') update(edge, sample + step);
    else if (event.key === 'Home') update(edge, low);
    else if (event.key === 'End') update(edge, high);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<section aria-label={`Clip ${clipNumber} source trim waveform`}>
  {#if issue}
    <p role="status">{issue} You can still enter trim points below.</p>
  {:else if waveform === undefined}
    <p role="status">Preparing source waveform…</p>
  {:else}
    <p>Drag In and Out to trim. Arrow keys move one sample, and Shift moves ten.</p>
    <div class="plot" bind:this={plot} data-source-trim-plot>
      <svg viewBox={`0 0 ${columns} 46`} preserveAspectRatio="none" aria-hidden="true">
        <path class="axis" d={`M0 23H${columns}`} />
        <path class="wave" d={waveform} data-source-trim-samples />
        {#if valid}
          <rect x="0" y="0" width={first / audio.frames * columns} height="46" />
          <rect x={end / audio.frames * columns} y="0" width={(audio.frames - end) / audio.frames * columns} height="46" />
        {/if}
      </svg>
      {#if valid}
        {#each edges as edge}
          {@const sample = edge === 'in' ? first : end}
          {@const { low, high } = bounds(edge)}
          <div role="slider" tabindex="0" class="handle" class:out={edge === 'out'}
            style:left={`${sample / audio.frames * 100}%`}
            aria-label={`Clip ${clipNumber} waveform ${edge} point`}
            aria-valuemin={low} aria-valuemax={high} aria-valuenow={sample}
            aria-valuetext={`Sample ${sample}, ${(sample / audio.sampleRate).toFixed(4)} seconds`}
            onpointerdown={event => start(event, edge, sample)} onpointermove={move}
            onpointerup={stop} onpointercancel={stop} onlostpointercapture={stop}
            onkeydown={event => key(event, edge, sample)}>{edge === 'in' ? 'In' : 'Out'}</div>
        {/each}
      {/if}
    </div>
    <div class="time"><span>0 s</span><span>{(audio.frames / audio.sampleRate).toFixed(3)} s</span></div>
    {#if !valid}<p role="status">Adjust the numeric trim or effects to restore the handles.</p>{/if}
  {/if}
</section>

<style>
  section { max-width: 640px; margin: 8px 0; padding: 0 18px; }
  p, .time { font-size: .85rem; }
  .plot { position: relative; height: 104px; background: var(--surface-dark, #20242b); }
  svg { width: 100%; height: 100%; display: block; }
  path { fill: none; vector-effect: non-scaling-stroke; }
  .axis { stroke: var(--accent-divider, #60636d); }
  .wave { stroke: var(--accent-text, #8ac7ff); }
  rect { fill: #0a111b; opacity: .65; }
  .handle { position: absolute; top: 2px; transform: translateX(-50%); padding: 2px 4px; min-width: 24px; text-align: center; background: #a4ddff; color: #102030; border: 1px solid #163e62; border-radius: 3px; font-size: 12px; cursor: ew-resize; touch-action: none; user-select: none; }
  .handle.out { top: auto; bottom: 2px; }
  .handle:focus-visible { outline: 2px solid #ffd45b; outline-offset: 2px; }
  .time { display: flex; justify-content: space-between; padding-top: 4px; }
</style>
