<script lang="ts">
  import { MAX_AUDIO_FILE_BYTES } from '../../../packages/document/src/audio-limits';
  import type { AudioClip } from '../../../packages/document/src';
  import { needsStereoClipMix } from '../../../packages/audio/src/clip-timing';
  import { audioWaveformPath } from './audio-waveform';

  let { path, audio, fps, timeUnit = $bindable(), clip, masterVolume, invalidGain, clipNumber, first, end, minimum, load, change }: {
    path: string;
    audio: { frames: number; sampleRate: number; channels: number };
    fps: number;
    timeUnit: 'seconds' | 'frames';
    clip: AudioClip;
    masterVolume: number;
    invalidGain: boolean;
    clipNumber: number;
    first: number;
    end: number;
    minimum: number;
    load: (path: string, signal: AbortSignal) => Promise<Blob>;
    change: (edge: 'in' | 'out', sample: number) => void;
  } = $props();

  const columns = 640;
  const edges = ['in', 'out'] as const;
  const frames = $derived(audio.frames);
  const sampleRate = $derived(audio.sampleRate);
  const channelCount = $derived(audio.channels);
  let samples = $state.raw<Float32Array[]>();
  let waveforms = $state<string[]>([]);
  const stereo = $derived(channelCount === 2);
  const plotHeight = $derived(46 * channelCount);
  let issue = $state('');
  let plot = $state<HTMLDivElement>();
  let zoom = $state(0), viewStart = $state(0);
  const maxZoom = $derived(Math.ceil(Math.log2(frames)));
  const visibleSamples = $derived(Math.max(1, Math.ceil(frames / 2 ** zoom)));
  const viewEnd = $derived(viewStart + visibleSamples);
  const valid = $derived(Number.isSafeInteger(first) && Number.isSafeInteger(end) &&
    Number.isSafeInteger(minimum) && first >= 0 && end <= frames && end - first >= minimum);
  let drag: { pointer: number; edge: 'in' | 'out'; x: number; sample: number } | undefined;
  type Audition = { context: AudioContext; controller: AbortController; source?: AudioBufferSourceNode };
  let audition = $state.raw<Audition>();
  let auditionIssue = $state('');
  const mixClip = $derived({
    startFrame: 0,
    offsetSamples: first,
    endSamples: end,
    gain: clip.muted ? 0 : clip.gain * masterVolume / 100,
    balance: clip.balance,
    balanceEnvelope: clip.balanceEnvelope?.map(({ sample, balance }) => ({ sample, balance })),
    volumeEnvelope: clip.volumeEnvelope?.map(({ sample, gain }) => ({ sample, gain })),
    leftVolumeEnvelope: clip.leftVolumeEnvelope?.map(({ sample, gain }) => ({ sample, gain })),
    rightVolumeEnvelope: clip.rightVolumeEnvelope?.map(({ sample, gain }) => ({ sample, gain })),
    fadeInSamples: clip.fadeInSamples,
    fadeOutSamples: clip.fadeOutSamples,
  });
  const canAudition = $derived(valid && !invalidGain && Number.isFinite(clip.gain) && Math.abs(clip.gain) <= 16 &&
    Number.isFinite(masterVolume) && masterVolume >= 0 && masterVolume <= 100);

  $effect(() => {
    // Replacing the source or changing the draft invalidates an in-flight audition.
    void [samples, sampleRate, issue, canAudition, mixClip];
    auditionIssue = '';
    return stopAudition;
  });

  function stopAudition() {
    const current = audition;
    if (!current) return;
    audition = undefined;
    const { controller, source, context } = current;
    controller.abort();
    if (source) {
      source.onended = null;
      try { source.stop(); } catch { /* The source may already have ended. */ }
      source.disconnect();
    }
    void context.close().catch(() => {});
  }

  async function toggleAudition() {
    if (audition) { stopAudition(); return; }
    const channels = samples, settings = mixClip, rate = sampleRate;
    if (!channels || !canAudition) return;
    auditionIssue = '';
    let current: Audition | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const context = new AudioContext({ sampleRate: rate });
      const controller = new AbortController();
      current = { context, controller };
      audition = current;
      const { signal } = controller;
      timer = setTimeout(() => {
        if (audition !== current) return;
        auditionIssue = 'Trim playback did not start in time.';
        stopAudition();
      }, 10000);
      const length = settings.endSamples - settings.offsetSamples;
      const stereo = channels.length === 2 || needsStereoClipMix(settings);
      const [, mixed] = await Promise.all([
        context.resume(),
        import('../../../packages/audio/src/pcm-async').then(({ mixTimelinePcmAsync }) =>
          mixTimelinePcmAsync([{ ...settings, channels, sampleRate: rate }], {
            // A single synthetic frame contains exactly the selected source span.
            startFrame: 0, endFrame: 1, fps: rate / length, sampleRate: rate,
            channelCount: stereo ? 2 : 1, convertChannels: stereo,
          }, { signal })),
      ]);
      if (signal.aborted) return;
      if (context.state !== 'running') throw Error('Audio playback could not start.');
      const buffer = context.createBuffer(mixed.channels.length, length, rate);
      mixed.channels.forEach((channel, index) => buffer.copyToChannel(channel, index));
      const source = context.createBufferSource();
      current.source = source;
      source.buffer = buffer;
      source.connect(context.destination);
      source.onended = stopAudition;
      source.start();
    } catch (cause) {
      if (audition === current) {
        stopAudition();
        auditionIssue = cause instanceof Error ? cause.message : String(cause);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  $effect(() => {
    const source = path, expectedFrames = frames, expectedRate = sampleRate, expectedChannels = channelCount, read = load;
    const controller = new AbortController(), signal = controller.signal;
    const deadline = Date.now() + 10000;
    const timer = setTimeout(() => {
      issue = 'Source waveform preparation timed out.';
      controller.abort();
    }, 10000);
    samples = undefined;
    issue = '';
    void (async () => {
      try {
        const { decodePcm16WavAsync } = await import('../../../packages/audio/src/wav-async');
        signal.throwIfAborted();
        const blob = await read(source, signal);
        signal.throwIfAborted();
        if (blob.size < 12 || blob.size > MAX_AUDIO_FILE_BYTES) throw Error('Invalid or oversized source WAV.');
        const data = new Uint8Array(await blob.arrayBuffer());
        signal.throwIfAborted();
        if (data.length !== blob.size) throw Error('The source WAV size changed.');
        const pcm = await decodePcm16WavAsync(data, { signal, maxPcmBytes: expectedFrames * expectedChannels * 4,
          timeoutMs: Math.max(1, deadline - Date.now()) });
        if (pcm.frames !== expectedFrames || pcm.sampleRate !== expectedRate || pcm.channels.length !== expectedChannels)
          throw Error('The source WAV does not match its library metadata.');
        signal.throwIfAborted();
        samples = pcm.channels;
      } catch (cause) {
        if (!signal.aborted) issue = cause instanceof Error ? cause.message : String(cause);
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => { clearTimeout(timer); controller.abort(); };
  });

  $effect(() => {
    const pcm = samples, left = viewStart, right = viewEnd, rate = sampleRate;
    waveforms = [];
    if (!pcm) return;
    const controller = new AbortController(), signal = controller.signal;
    // The channel plots share the same sample range and horizontal coordinates.
    void Promise.all(pcm.map(channel => audioWaveformPath(
      [channel.subarray(left, right)], rate, rate / (right - left), 0, columns, columns, signal,
    )))
      .then(result => { if (!signal.aborted) waveforms = result; })
      .catch(cause => { if (!signal.aborted) issue = String(cause); });
    return () => controller.abort();
  });

  function scroll(sample: number) {
    viewStart = Math.max(0, Math.min(frames - visibleSamples, Math.round(sample)));
  }

  function centerOn(sample: number) {
    scroll(sample - visibleSamples / 2);
  }

  function zoomTo(level: number) {
    const center = zoom === 0 && valid ? (first + end) / 2 : (viewStart + viewEnd) / 2;
    zoom = level;
    centerOn(center);
  }

  function scrollKey(event: KeyboardEvent) {
    const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!direction) return;
    event.preventDefault();
    scroll(viewStart + direction * Math.max(1, Math.round(visibleSamples / 8)));
  }

  function plotFraction(sample: number) {
    return Math.max(0, Math.min(1, (sample - viewStart) / visibleSamples));
  }

  function viewTime(sample: number) {
    const seconds = sample / sampleRate;
    return timeUnit === 'frames'
      ? `${Number((seconds * fps).toFixed(6))} frames`
      : `${Number(seconds.toFixed(6))} s`;
  }

  function bounds(edge: 'in' | 'out') {
    return edge === 'in' ? { low: 0, high: end - minimum } : { low: first + minimum, high: frames };
  }

  function update(edge: 'in' | 'out', value: number, follow = false) {
    if (!valid) return;
    const { low, high } = bounds(edge);
    const sample = Math.max(low, Math.min(high, Math.round(value)));
    change(edge, sample);
    if (follow && sample < viewStart) scroll(sample);
    if (follow && sample > viewEnd) scroll(sample - visibleSamples);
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
    if (width) {
      const target = drag.sample + (event.clientX - drag.x) * visibleSamples / width;
      update(drag.edge, Math.max(viewStart, Math.min(viewEnd, target)));
    }
  }

  function stop(event: PointerEvent) {
    if (drag?.pointer === event.pointerId) drag = undefined;
  }

  function key(event: KeyboardEvent, edge: 'in' | 'out', sample: number) {
    const step = event.shiftKey ? 10 : 1, { low, high } = bounds(edge);
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') update(edge, sample - step, true);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') update(edge, sample + step, true);
    else if (event.key === 'Home') update(edge, low, true);
    else if (event.key === 'End') update(edge, high, true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<section aria-label={`Clip ${clipNumber} source trim waveform`}>
  {#if issue}
    <p role="status">{issue} You can still enter trim points below.</p>
  {:else if !samples}
    <p role="status">Preparing source waveform…</p>
  {:else}
    <p>Drag In and Out to trim. Arrow keys move one sample, and Shift moves ten.</p>
    <div class="view-controls">
      <button type="button" disabled={!canAudition} title="Play the trimmed clip once with its draft effects"
        onclick={toggleAudition}>{audition ? 'Stop trim' : 'Play trim'}</button>
      <button type="button" disabled={zoom >= maxZoom} onclick={() => zoomTo(zoom + 1)}>Zoom in</button>
      <button type="button" disabled={zoom === 0} onclick={() => zoomTo(zoom - 1)}>Zoom out</button>
      <button type="button" disabled={zoom === 0} onclick={() => zoomTo(0)}>Fit source</button>
      {#if zoom && valid}
        <button type="button" onclick={() => centerOn(first)}>Center on In</button>
        <button type="button" onclick={() => centerOn(end)}>Center on Out</button>
      {/if}
      <label class="time-unit">Time units
        <select bind:value={timeUnit}>
          <option value="seconds">Seconds</option>
          <option value="frames">Frames ({fps} fps)</option>
        </select>
      </label>
    </div>
    {#if auditionIssue}<p role="status">{auditionIssue}</p>{/if}
    <div class="plot-row" class:stereo>
      {#if stereo}
        <div class="channel-labels" aria-hidden="true"><span>L</span><span>R</span></div>
      {/if}
      <div class="plot" bind:this={plot} data-source-trim-plot data-source-trim-range={`${viewStart}:${viewEnd}`}>
        <svg viewBox={`0 0 ${columns} ${plotHeight}`} preserveAspectRatio="none" role="img"
          aria-label={stereo ? 'Stereo source waveform, left above right' : 'Mono source waveform'}>
          {#each samples as channel, index (channel)}
            <g transform={`translate(0,${index * 46})`}>
              <path class="axis" d={`M0 23H${columns}`} />
              <path class="wave" d={waveforms[index] ?? ''} data-source-trim-samples />
            </g>
          {/each}
          {#if valid}
            <rect x="0" y="0" width={plotFraction(first) * columns} height={plotHeight} />
            <rect x={plotFraction(end) * columns} y="0" width={(1 - plotFraction(end)) * columns} height={plotHeight} />
          {/if}
        </svg>
        {#if valid}
          {#each edges as edge (edge)}
            {@const sample = edge === 'in' ? first : end}
            {@const { low, high } = bounds(edge)}
            {#if sample >= viewStart && sample <= viewEnd}
            <div role="slider" tabindex="0" class="handle" class:out={edge === 'out'}
              style:left={`${plotFraction(sample) * 100}%`}
              aria-label={`Clip ${clipNumber} waveform ${edge} point`}
              aria-valuemin={low} aria-valuemax={high} aria-valuenow={sample}
              aria-valuetext={`Sample ${sample}, ${viewTime(sample)}`}
              onpointerdown={event => start(event, edge, sample)} onpointermove={move}
              onpointerup={stop} onpointercancel={stop} onlostpointercapture={stop}
              onkeydown={event => key(event, edge, sample)}>{edge === 'in' ? 'In' : 'Out'}</div>
            {/if}
          {/each}
        {/if}
      </div>
    </div>
    <div class="time" class:stereo><span>{viewTime(viewStart)}</span><span>{viewTime(viewEnd)}</span></div>
    {#if valid}
      <div class="trim-times" role="group" aria-label="Source trim positions">
        <span>In {viewTime(first)}</span>
        <span>Out {viewTime(end)}</span>
      </div>
    {/if}
    {#if zoom}
      <input class="scroll" type="range" min="0" max={frames - visibleSamples} value={viewStart}
        aria-label="Source waveform scroll" aria-valuetext={`${viewTime(viewStart)} to ${viewTime(viewEnd)}`}
        oninput={event => scroll(event.currentTarget.valueAsNumber)} onkeydown={scrollKey} />
    {/if}
    {#if !valid}<p role="status">Adjust the numeric trim or effects to restore the handles.</p>{/if}
  {/if}
</section>

<style>
  section { max-width: 640px; margin: 8px 0; padding: 0 18px; }
  p, .time, .trim-times, .time-unit { font-size: .85rem; }
  .view-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 6px; }
  .time-unit { display: flex; align-items: center; gap: 4px; }
  .scroll { width: 100%; margin: 3px 0 0; }
  .plot-row { display: flex; }
  .plot { flex: 1; min-width: 0; position: relative; height: 104px; background: var(--surface-dark, #20242b); }
  .stereo .plot { height: 128px; }
  .channel-labels { display: grid; flex: 0 0 18px; grid-template-rows: repeat(2, 1fr); align-items: center; font-size: .75rem; }
  .time.stereo { padding-inline-start: 18px; }
  svg { width: 100%; height: 100%; display: block; }
  path { fill: none; vector-effect: non-scaling-stroke; }
  .axis { stroke: var(--accent-divider, #60636d); }
  .wave { stroke: var(--accent-text, #8ac7ff); }
  rect { fill: #0a111b; opacity: .65; }
  .handle { position: absolute; top: 2px; transform: translateX(-50%); padding: 2px 4px; min-width: 24px; text-align: center; background: #a4ddff; color: #102030; border: 1px solid #163e62; border-radius: 3px; font-size: 12px; cursor: ew-resize; touch-action: none; user-select: none; }
  .handle.out { top: auto; bottom: 2px; }
  .handle:focus-visible { outline: 2px solid #ffd45b; outline-offset: 2px; }
  .time { display: flex; justify-content: space-between; padding-top: 4px; }
  .trim-times { display: flex; flex-wrap: wrap; gap: 8px 18px; padding-top: 4px; }
</style>
