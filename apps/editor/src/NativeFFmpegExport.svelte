<script module lang="ts">
  import type { Project } from '@splash/document';
  import type { PNGFrameRange } from './export-png';
  export type VideoProfile = 'avc' | 'hevc' | 'webm' | 'matroska' | 'quickTime' | 'avi' | 'mpeg' | 'ivf';
  export type Capture = { snapshot: Project; range: PNGFrameRange; scale: number; transparent: boolean; audio?: CaptureAudio; validate: () => void };
  export type CaptureAudio = { channels: 1 | 2; load: (path: string, signal: AbortSignal) => Promise<Blob> };
</script>

<script lang="ts">
  import { deliveryPresets, type DeliveryPreset } from './video-presets';
  import { onDestroy, tick, untrack } from 'svelte';
  import { defaultMp4AudioBitrate, mp4AudioBitrates } from '../../../packages/export-video/src/aac-presets';
  import { defaultOpusBitrate, opusBitratePresets } from '../../../packages/export-video/src/opus-presets';

  let { profile, prepare, hasSoundtrack, audioAvailable, working, setBusy, report, validate }: {
    profile: VideoProfile; prepare?: (audio: boolean, scale: number, transparent: boolean) => Capture;
    hasSoundtrack: boolean; audioAvailable: boolean; working: boolean;
    setBusy: (value: boolean) => void; report: (message: string) => void; validate: () => void;
  } = $props();
  let panel: HTMLFieldSetElement;
  let advanced: HTMLDetailsElement;
  let phase = $state<'idle' | 'choosing' | 'capturing' | 'encoding' | 'saving'>('idle');

  let error = $state('');
  let includeAudio = $state(untrack(() => hasSoundtrack));
  let scale = $state(1), transparent = $state(false);
  let mp4Codec = $state<'avc' | 'hevc'>('avc');
  let audioChannels = $state<'authored' | 'mono' | 'stereo'>('authored');
  let aacBitrate = $state(defaultMp4AudioBitrate);
  let opusBitrate = $state(defaultOpusBitrate);
  let rejectClipping = $state(false);
  const formats = {
    ivf: { label: 'IVF', saving: 'IVF' },
    matroska: { label: 'lossless Matroska', saving: 'Matroska' },
    quickTime: { label: 'lossless QuickTime MOV', saving: 'QuickTime MOV' },
    avi: { label: 'lossless AVI', saving: 'AVI' },
    mpeg: { label: 'MPEG-2', saving: 'MPEG-2' },
    webm: { label: 'WebM', saving: 'WebM' },
    avc: { label: 'H.264 MP4', saving: 'H.264 MP4' },
    hevc: { label: 'HEVC MP4', saving: 'HEVC MP4' },
  } as const;
  const format = $derived(profile === 'avc' ? mp4Codec : profile);
  const lossless = $derived(['matroska','quickTime','avi'].includes(format));
  const vp8 = $derived(format === 'webm' || format === 'ivf');
  const h26x = $derived(format === 'avc' || format === 'hevc');
  let preset = $state<DeliveryPreset | 'custom'>('balanced');
  let mbps = $state(4), crf = $state(18), vp8Quality = $state(12), mpegQuality = $state(4);
  let speed = $state(1), interval = $state(60), samples = $state(1);
  let rateMode = $state('quality'), rangeCoder = $state(true);
  function applyPreset(choice: DeliveryPreset) {
    const values = deliveryPresets[choice];
    preset = choice;
    mbps = values.mbps; crf = values.crf; vp8Quality = values.vp8; mpegQuality = values.mpeg;
    speed = values.speed; interval = values.interval; samples = values.samples; rateMode = 'quality';
    scale = 1; transparent = false; rangeCoder = true;
  }
  const encoding = $derived({
    ...(format !== 'avi' && {keyInterval:interval}),
    ...((vp8 || (!lossless && rateMode === 'bitrate')) && {bitrate:Math.round(mbps*1_000_000)}),
    ...(h26x && rateMode === 'quality' && {quality:crf}),
    ...(format === 'mpeg' && rateMode === 'quality' && {quality:mpegQuality}),
    ...(format === 'webm' && {quality:vp8Quality}),
    ...((h26x || vp8) && {speed}),
    ...((format === 'matroska' || format === 'avi') && {rangeCoder}),
  });
  function audioCodec(profile: keyof typeof formats) { return profile === 'avc' ? 'AAC' : profile === 'webm' ? 'Opus' : 'PCM'; }
  let job: AbortController | undefined;
  let exportButton = $state<HTMLButtonElement>();

  onDestroy(() => job?.abort());

  async function run() {
    if (job || working) return;
    const invalid = panel.querySelector<HTMLInputElement>('input:invalid');
    if (invalid) { advanced.open = true; invalid.reportValidity(); return; }
    const request = new AbortController();
    let input: Capture | undefined;
    const selectedFormat = format;
    const compression = JSON.stringify(encoding), sampling = samples;
    const selectedProfile = formats[selectedFormat];
    const withAudio = !!prepare && hasSoundtrack && includeAudio && format !== 'ivf';

    const requestedChannels = audioChannels;
    const getBitrate = () => selectedFormat === 'avc' ? aacBitrate : selectedFormat === 'webm' ? opusBitrate : undefined;
    const requestedBitrate = withAudio ? getBitrate() : undefined;
    const protectMix = rejectClipping;
    const active = () => {
      request.signal.throwIfAborted();
      validate();
      input?.validate();
      if (format !== selectedFormat || JSON.stringify(encoding) !== compression || samples !== sampling) throw Error('The desktop output format changed. Retry export.');
      if ((!!prepare && hasSoundtrack && includeAudio && format !== 'ivf') !== withAudio || (withAudio && (audioChannels !== requestedChannels || rejectClipping !== protectMix ||
        (requestedBitrate !== undefined && getBitrate() !== requestedBitrate))))
        throw Error('The desktop audio settings changed. Retry export.');
    };
    job = request;
    phase = 'choosing';
    error = '';
    setBusy(true);
    report(prepare ? 'Choose where to save the video.' : 'Choose the bundle manifest and video destination.');
    let id: string | undefined;
    let clippingSummary = '';
    let discard: (() => Promise<void>) | undefined;
    let cancellation: Promise<void> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      validate();
      input = prepare?.(withAudio, scale, transparent);
      const soundtrack = input?.audio;
      if (withAudio && !soundtrack) throw Error('The project audio source changed. Reopen export.');
      const bitratePresets = selectedFormat === 'avc' ? mp4AudioBitrates : opusBitratePresets;
      if (requestedBitrate !== undefined && !bitratePresets.includes(requestedBitrate))
        throw Error(`Choose a supported ${audioCodec(selectedFormat)} target bitrate.`);
      const { invoke } = await import('@tauri-apps/api/core');
      request.signal.throwIfAborted();
      const plan = input ? (await import('./ffmpeg-bundle-plan')).ffmpegBundlePlan(
        input.snapshot, input.range, input.scale, input.transparent, !!soundtrack) : undefined;
      const video = plan?.video;
      const audio = plan?.audio && soundtrack ? {
        ...plan.audio, frames: plan.audio.end - plan.audio.start,
        channels: requestedChannels === 'mono' ? 1 : requestedChannels === 'stereo' ? 2 : soundtrack.channels,
      } : undefined;
      active();
      const selection = await invoke<{
        id: string; frameCount: number; width: number; height: number; audioChannels: 1 | 2 | null;
        format: typeof selectedFormat; audioBitrate: number | null;
      } | null>(video ? 'ffmpeg_choose_capture' : 'ffmpeg_choose', {
        format: selectedFormat, encoding, ...(video && { video, audio }),
        ...(requestedBitrate !== undefined && { audioBitrate: requestedBitrate }),
      });
      if (!selection) {
        report('FFmpeg export cancelled.');
        return;
      }
      id = selection.id;
      discard = () => cancellation ??= invoke<void>('ffmpeg_cancel', { id });
      request.signal.addEventListener('abort', () => { void discard?.().catch(() => {}); }, { once: true });
      active();
      if (selection.format !== selectedFormat) throw Error('The desktop output format changed. Retry export.');
      if (input && video) {
        if (selection.frameCount !== video.frameCount || selection.width !== video.width ||
            selection.height !== video.height || selection.audioChannels !== (audio?.channels ?? null) ||
            selection.audioBitrate !== (requestedBitrate ?? null))
          throw Error('The desktop capture settings changed. Reopen export.');
        phase = 'capturing';
        report('Preparing desktop frame capture…');
        timer = setTimeout(() => request.abort(Error('Desktop capture timed out.')), 60000);
        if (soundtrack && audio) {
          report('Preparing project audio…');
          const deadline = performance.now() + 60000;
          const remaining = () => {
            active();
            return Math.max(1, Math.ceil(deadline - performance.now()));
          };
          const { prepareFixedRateVideoAudio } = await import('./export-video-audio');
          active();
          const mixed = await prepareFixedRateVideoAudio(input.snapshot, async (path, signal) => {
            active();
            const blob = await soundtrack.load(path, signal);
            active();
            return blob;
          }, {
            signal: request.signal, remaining, startFrame: video.sourceStartFrame,
            endFrame: video.sourceEndFrameExclusive, sampleRate: audio.sampleRate, channelCount: audio.channels,
            rejectClipping: protectMix,
          });
          active();
          if (mixed.sampleRate !== audio.sampleRate || mixed.startSample !== audio.start || mixed.endSample !== audio.end ||
              mixed.channels.length !== audio.channels || mixed.channels.some(channel => channel.length !== audio.frames))
            throw Error('Prepared WAV timing changed.');
          if (mixed.clippedSamples > 0) {
            const peak = mixed.peak.toFixed(3);
            clippingSummary = ` ${mixed.clippedSamples} channel samples clipped (peak ${peak}).`;
          }
          const { encodePcm16WavAsync } = await import('../../../packages/audio/src/wav-encode-async');
          active();
          const wav = await encodePcm16WavAsync(mixed.channels, audio.sampleRate, {
            signal: request.signal, timeoutMs: remaining(),
          });
          active();
          const buffer = wav.buffer;
          if (!(buffer instanceof ArrayBuffer) || wav.byteOffset !== 0 || wav.byteLength !== buffer.byteLength)
            throw Error('Prepared WAV does not own its complete bytes.');
          await invoke('ffmpeg_push_audio', buffer, { headers: { 'x-splash-job': selection.id } });
          active();
        }
        const { captureDesktopPNGSequence } = await import('./desktop-png');
        await captureDesktopPNGSequence(input.snapshot, input.range, input.scale, input.transparent,
          request.signal, active, async (frame, png) => {
            if (png.size > 512 * 1024 * 1024) throw Error('Desktop PNG exceeds its input budget.');
            const bytes = await png.arrayBuffer();
            active();
            await invoke('ffmpeg_push_frame', bytes, { headers: {
              'x-splash-job': selection.id, 'x-splash-frame': String(frame + 1),
            } });
            report(`Captured ${frame - video.sourceStartFrame + 1} of ${video.frameCount} frames…`);
          }, sampling);
        clearTimeout(timer);
        active();
      }
      phase = 'encoding';
      const codec = audioCodec(selectedFormat);
      const targetLabel = selection.audioBitrate === null ? '' : ` at target ${selection.audioBitrate / 1000} kbps`;
      const audioLabel = selection.audioChannels ? ` with ${selection.audioChannels === 1 ? 'mono' : 'stereo'} ${codec} audio${targetLabel}` : '';
      report(`Encoding ${selection.frameCount} frames at ${selection.width} × ${selection.height}${audioLabel}…`);
      await invoke('ffmpeg_encode', { id });
      active();
      phase = 'saving';
      report(`Saving the complete ${selectedProfile.saving} file…`);
      await invoke('ffmpeg_publish', { id });
      id = undefined;
      report(`Saved ${selection.frameCount} frames as ${selectedProfile.label}${audioLabel}.${clippingSummary}`);
    } catch (cause) {
      if (request.signal.aborted && request.signal.reason?.name === 'AbortError') report('FFmpeg export cancelled.');
      else {
        error = String(cause);
        report('');
      }
    } finally {
      clearTimeout(timer);
      if (id) {
        try { await discard?.(); }
        catch (cause) { error = 'Could not release the FFmpeg job. ' + String(cause); }
      }
      job = undefined;
      phase = 'idle';
      setBusy(false);
      await tick();
      exportButton?.focus({ preventScroll: true });
    }
  }
</script>

<fieldset bind:this={panel}><legend>{prepare ? 'Video settings' : 'Encode extracted FFmpeg bundle'}</legend>
    {#if profile === 'avc'}
      <label>MP4 codec <select bind:value={mp4Codec} disabled={working}>
        <option value="avc">H.264</option><option value="hevc">HEVC</option>
      </select></label>
    {/if}
    <label>Video preset
      <select aria-label="Video preset" value={preset === 'custom' ? 'custom' : lossless ? 'lossless' : preset}
        disabled={working} onchange={e=>applyPreset(e.currentTarget.value === 'lossless' ? 'balanced' : e.currentTarget.value as DeliveryPreset)}>
        {#if lossless}<option value="lossless">Lossless</option>{:else}
          {#each Object.entries(deliveryPresets) as [key, settings]}<option value={key}>{settings.label}</option>{/each}
        {/if}
        {#if preset === 'custom'}<option value="custom" disabled>Custom</option>{/if}
      </select>
    </label>
    <details bind:this={advanced} class="video-advanced"><summary>Advanced video settings</summary>
      <div onchange={()=>preset='custom'}>
      {#if !lossless}
        {#if !vp8}<label>Rate control <select bind:value={rateMode} disabled={working}><option value="quality">Constant quality</option><option value="bitrate">Target bitrate</option></select></label>{/if}
        {#if vp8 || rateMode === 'bitrate'}<label>Video bitrate (Mbps) <input type="number" required min="0.1" max="100" step="0.1" bind:value={mbps} disabled={working}/></label>{/if}
        {#if h26x && rateMode === 'quality'}<label>Quality (CRF, lower is better) <input type="number" required min="0" max="51" step="1" bind:value={crf} disabled={working}/></label>{/if}
        {#if format === 'webm'}<label>VP8 quality (lower is better) <input type="number" required min="4" max="63" step="1" bind:value={vp8Quality} disabled={working}/></label>{/if}
        {#if format === 'mpeg' && rateMode === 'quality'}<label>MPEG quality (lower is better) <input type="number" required min="2" max="31" step="1" bind:value={mpegQuality} disabled={working}/></label>{/if}
        {#if h26x || vp8}<label>Encoding speed <select bind:value={speed} disabled={working}><option value={0}>Fastest</option><option value={1}>Balanced</option><option value={2}>Slower</option></select></label>{/if}
      {:else if format !== 'quickTime'}
        <label><input type="checkbox" bind:checked={rangeCoder} disabled={working}/>Use FFV1 range compression</label>
      {/if}
      {#if format !== 'avi'}<label>Maximum keyframe interval (frames) <input type="number" required min="1" max="300" step="1" bind:value={interval} disabled={working}/></label>{/if}
      {#if prepare}<label>Anti-aliasing <select bind:value={samples} disabled={working}><option value={1}>Standard</option><option value={2}>2× supersampling</option><option value={4}>4× supersampling</option></select></label>{/if}
    {#if prepare}
      <label>Resolution <select bind:value={scale} disabled={working}>
        <option value={0.5}>Half size</option><option value={1}>Document size</option>
        <option value={2}>2× size</option><option value={4}>4× size</option>
      </select></label>
      {#if format !== 'mpeg'}
        <label><input type="checkbox" bind:checked={transparent} disabled={working}/>{lossless ? 'Transparent background' : 'White background'}</label>
      {/if}
    {/if}
      </div>
    </details>
    {#if prepare}
      {#if hasSoundtrack && format !== 'ivf'}
        <label><input type="checkbox" bind:checked={includeAudio} disabled={working}/>Include project audio</label>
        {#if includeAudio}
          {#if !audioAvailable}<p>Project audio files are unavailable. Restore the audio files or turn off Include project audio to export a silent video.</p>{/if}
          {#if format === 'avc'}
            <label>AAC target bitrate
              <select aria-label="AAC target bitrate" bind:value={aacBitrate} disabled={working}>
                {#each mp4AudioBitrates as bitrate (bitrate)}
                  <option value={bitrate}>{bitrate / 1000} kbps</option>
                {/each}
              </select>
            </label>
          {:else if format === 'webm'}
            <label>Opus target bitrate
              <select aria-label="Opus target bitrate" bind:value={opusBitrate} disabled={working}>
                {#each opusBitratePresets as bitrate}<option value={bitrate}>{bitrate / 1000} kbps</option>{/each}
              </select>
            </label>
          {/if}
          <label>Audio channels
            <select aria-label="Audio channels" bind:value={audioChannels} disabled={working}>
              <option value="authored">Authored channels</option>
              <option value="mono">Mono</option>
              <option value="stereo">Stereo</option>
            </select>
          </label>
          {#if audioChannels === 'mono'}<p>Mono averages the left and right channels after balance.</p>{/if}
          <label><input type="checkbox" bind:checked={rejectClipping} disabled={working} />Stop export if the mix clips</label>
        {/if}
      {/if}
    {:else}
      <p>Choose the manifest from an extracted FFmpeg input bundle when exporting.</p>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
    {#if phase === 'idle'}
      <button bind:this={exportButton} class="primary-button" type="button" disabled={working || (!!prepare && format !== 'ivf' && hasSoundtrack && includeAudio && !audioAvailable)} onclick={run}>
        {prepare ? `Export ${profile === 'avc' ? 'MP4' : formats[format].saving} video…` : 'Export bundle as video…'}
      </button>
    {:else if phase !== 'choosing'}
      <button type="button" onclick={() => job?.abort()}>{phase === 'saving' ? 'Cancel save' : 'Cancel encoding'}</button>
    {/if}
</fieldset>
