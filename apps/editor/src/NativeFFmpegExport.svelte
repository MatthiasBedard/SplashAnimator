<script module lang="ts">
  import PopupWindow from './PopupWindow.svelte';
  export type CaptureAudio = { channels: 1 | 2; load: (path: string, signal: AbortSignal) => Promise<Blob> };
</script>

<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { Project } from '@splash/document';
  import type { PNGFrameRange } from './export-png';
  import { focusDialogFooter, wrapDialogTab } from './dialog-focus';
  import { defaultMp4AudioBitrate, mp4AudioBitrates } from '../../../packages/export-video/src/aac-presets';
  import { defaultOpusBitrate, opusBitratePresets } from '../../../packages/export-video/src/opus-presets';

  let { validate, close, capture }: { validate: () => void; close: () => void;
    capture?: { snapshot: Project; range: PNGFrameRange; scale: number; transparent: boolean; hasSoundtrack: boolean; audioError: string; audio?: CaptureAudio; audioFormat?: 'mp4' | 'webm' };
  } = $props();
  const audioFormat = $derived(capture?.audioFormat);
  const title = $derived(audioFormat === 'mp4' ? 'Save MP4 with project audio'
    : audioFormat === 'webm' ? 'Save WebM with project audio'
    : capture ? 'Encode desktop timeline' : 'Encode FFmpeg input bundle');
  let phase = $state<'idle' | 'choosing' | 'capturing' | 'encoding' | 'saving'>('idle');
  let message = $state('');
  let error = $state('');
  let includeAudio = $state(false);
  let audioChannels = $state<'authored' | 'mono' | 'stereo'>('authored');
  let aacBitrate = $state(defaultMp4AudioBitrate);
  let opusBitrate = $state(defaultOpusBitrate);
  let rejectClipping = $state(false);
  const formats = {
    matroska: { label: 'lossless Matroska', saving: 'Matroska', option: 'Lossless Matroska (.mkv)' },
    quickTime: { label: 'lossless QuickTime MOV', saving: 'QuickTime MOV', option: 'QuickTime Animation (.mov)' },
    avi: { label: 'lossless AVI', saving: 'AVI', option: 'Lossless AVI (.avi)' },
    mpeg: { label: 'MPEG-2', saving: 'MPEG-2', option: 'MPEG-2 (.mpg)' },
    webm: { label: 'WebM', saving: 'WebM', option: 'VP8 / Opus (.webm)' },
    avc: { label: 'H.264 MP4', saving: 'H.264 MP4', option: 'H.264 / AAC (.mp4)' },
    hevc: { label: 'HEVC MP4', saving: 'HEVC MP4', option: 'HEVC / PCM (.mp4)' },
  } as const;
  let format = $state<keyof typeof formats>(untrack(() => audioFormat === 'mp4' ? 'avc' : audioFormat === 'webm' ? 'webm' : 'matroska'));
  function audioCodec(profile: keyof typeof formats) { return profile === 'avc' ? 'AAC' : profile === 'webm' ? 'Opus' : 'PCM'; }
  let dialog = $state<HTMLDialogElement>();
  let job: AbortController | undefined;

  onDestroy(() => job?.abort());
  $effect(() => { if (phase !== 'choosing') void focusDialogFooter(dialog); });

  async function run() {
    if (job) return;
    const request = new AbortController();
    const input = capture;
    const selectedFormat = format;
    const selectedProfile = formats[selectedFormat];
    const withAudio = !!audioFormat || includeAudio;
    const soundtrack = withAudio ? input?.audio : undefined;
    const requestedChannels = audioChannels;
    const getBitrate = () => selectedFormat === 'avc' ? aacBitrate : selectedFormat === 'webm' ? opusBitrate : undefined;
    const requestedBitrate = soundtrack ? getBitrate() : undefined;
    const protectMix = rejectClipping;
    const active = () => {
      request.signal.throwIfAborted();
      validate();
      if (format !== selectedFormat) throw Error('The desktop output format changed. Retry export.');
      if ((!!audioFormat || includeAudio) !== withAudio || (withAudio && (audioChannels !== requestedChannels || rejectClipping !== protectMix ||
        (requestedBitrate !== undefined && getBitrate() !== requestedBitrate))))
        throw Error('The desktop audio settings changed. Retry export.');
    };
    job = request;
    phase = 'choosing';
    error = '';
    message = input ? 'Choose the FFmpeg executable and a new destination.' :
      'Choose the input manifest, FFmpeg executable and a new destination.';
    let id: string | undefined;
    let clippingSummary = '';
    let discard: (() => Promise<void>) | undefined;
    let cancellation: Promise<void> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      validate();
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
        format: selectedFormat, ...(video && { video, audio }),
        ...(requestedBitrate !== undefined && { audioBitrate: requestedBitrate }),
      });
      if (!selection) {
        message = 'FFmpeg export cancelled.';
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
        message = 'Preparing desktop frame capture…';
        timer = setTimeout(() => request.abort(Error('Desktop capture timed out.')), 60000);
        if (soundtrack && audio) {
          message = 'Preparing project audio…';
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
            message = `Captured ${frame - input.range.start + 1} of ${video.frameCount} frames…`;
          });
        clearTimeout(timer);
        active();
      }
      phase = 'encoding';
      const codec = audioCodec(selectedFormat);
      const targetLabel = selection.audioBitrate === null ? '' : ` at target ${selection.audioBitrate / 1000} kbps`;
      const audioLabel = selection.audioChannels ? ` with ${selection.audioChannels === 1 ? 'mono' : 'stereo'} ${codec} audio${targetLabel}` : '';
      message = `Encoding ${selection.frameCount} frames at ${selection.width} × ${selection.height}${audioLabel}…`;
      await invoke('ffmpeg_encode', { id });
      active();
      phase = 'saving';
      message = `Saving the complete ${selectedProfile.saving} file…`;
      await invoke('ffmpeg_publish', { id });
      id = undefined;
      message = `Saved ${selection.frameCount} frames as ${selectedProfile.label}${audioLabel}.${clippingSummary}`;
    } catch (cause) {
      if (request.signal.aborted && request.signal.reason?.name === 'AbortError') message = 'FFmpeg export cancelled.';
      else {
        error = String(cause);
        message = '';
      }
    } finally {
      clearTimeout(timer);
      if (id) {
        try { await discard?.(); }
        catch (cause) { error = 'Could not release the FFmpeg job. ' + String(cause); }
      }
      job = undefined;
      phase = 'idle';
    }
  }
</script>

  <PopupWindow {title} close={close} closeDisabled={phase !== 'idle'} closeLabel="Close" class="panel popup-native-ffmpeg-export"
    bind:dialog focus='select:not(:disabled)' aria-label={title} onkeydown={wrapDialogTab}
    oncancel={event => { event.preventDefault(); if (phase === 'idle') close(); }}>
    {#if audioFormat !== 'webm'}
      <label>Desktop video format
        <select bind:value={format} disabled={phase !== 'idle'}>
          {#each Object.entries(formats) as [id, profile] (id)}
            {#if !audioFormat || id === 'avc' || id === 'hevc'}
              <option value={id}>{profile.option}</option>
            {/if}
          {/each}
        </select>
      </label>
    {/if}
    {#if format === 'webm'}
      <p>VP8 video and 48 kHz Opus audio when included. Transparent areas use white. FFmpeg must support libvpx and libopus.</p>
    {:else if format === 'avc'}
      <p>H.264 video and 48 kHz AAC audio when included. Transparent areas use white. FFmpeg must support libx264 and AAC.</p>
    {:else if format === 'mpeg'}
      <p>MPEG-2 fills transparent areas with white. Use even output dimensions and a standard MPEG-2 frame rate.</p>
    {:else if format === 'hevc'}
      <p>HEVC fills transparent areas with white. It requires FFmpeg with libx265, plus PCM in MP4 support if you include audio.</p>
    {/if}
    {#if capture}
      <p>Frames {capture.range.start + 1}–{capture.range.end + 1} · {capture.scale}×</p>
      {#if capture.audio}
        {#if !audioFormat}
          <label><input type="checkbox" bind:checked={includeAudio} disabled={phase !== 'idle'} />Include project audio (48 kHz {audioCodec(format)})</label>
        {/if}
        {#if audioFormat || includeAudio}
          {#if format === 'avc'}
            <label>AAC target bitrate
              <select aria-label="AAC target bitrate" bind:value={aacBitrate} disabled={phase !== 'idle'}>
                {#each mp4AudioBitrates as bitrate (bitrate)}
                  <option value={bitrate}>{bitrate / 1000} kbps</option>
                {/each}
              </select>
            </label>
          {:else if format === 'webm'}
            <label>Opus target bitrate
              <select aria-label="Opus target bitrate" bind:value={opusBitrate} disabled={phase !== 'idle'}>
                {#each opusBitratePresets as bitrate}<option value={bitrate}>{bitrate / 1000} kbps</option>{/each}
              </select>
            </label>
          {/if}
          <label>Audio channels
            <select aria-label="Audio channels" bind:value={audioChannels} disabled={phase !== 'idle'}>
              <option value="authored">Authored channels</option>
              <option value="mono">Mono</option>
              <option value="stereo">Stereo</option>
            </select>
          </label>
          {#if audioChannels === 'mono'}<p>Mono averages the left and right channels after balance.</p>{/if}
          <label><input type="checkbox" bind:checked={rejectClipping} disabled={phase !== 'idle'} />Stop export if the mix clips</label>
        {/if}
      {:else if capture.audioError}
        <p role="alert">{capture.audioError}</p>
      {:else if capture.hasSoundtrack}
        <p>Save the project before including its audio.</p>
      {/if}
    {:else}
      <p>Choose ffmpeg.json from an extracted Splash Animator input bundle. If the bundle includes mixed audio, keep its audio.wav beside the PNG frames. Select your FFmpeg executable and a new destination file.</p>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
    <p role="status">{message}</p>
    <footer>
      {#if phase === 'idle'}
        <button type="button" disabled={!!audioFormat && !capture?.audio} onclick={run}>Choose files and encode…</button>
      {:else if phase === 'encoding' || phase === 'capturing' || phase === 'saving'}
        <button type="button" onclick={() => job?.abort()}>{phase === 'saving' ? 'Cancel save' : 'Cancel encoding'}</button>
      {/if}
    </footer>
  </PopupWindow>

<style>
  :global(.popup-native-ffmpeg-export::backdrop) {
    background: #0009;
  }
  :global(.popup-native-ffmpeg-export) {
    position: fixed;
    inset: 0;
    box-sizing: border-box;
    background: #25272d;
    color: #eee;
    border: 1px solid #60636d;
    border-radius: 8px;
    padding: 20px;
    width: min(600px, 90vw);
    max-height: 85vh;
    overflow: auto;
  }
  p { font-size: 13px; line-height: 1.5; }
  button { border-color: #777c8b; }
  [role='alert'] { color: #ffb8aa; }
</style>
