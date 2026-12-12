<script lang="ts">
  import { onMount } from 'svelte';

  /**
   * Reads a QR code with the device camera inside the page: the camera shows in a
   * video element and frames are decoded here (BarcodeDetector where the browser has
   * it, otherwise jsQR). No native camera view is involved.
   */
  let { onresult, oncancel }: { onresult: (text: string) => void; oncancel: (problem?: string) => void } = $props();
  let video = $state<HTMLVideoElement>(null!);
  let message = $state('Starting the camera…');

  type Detector = { detect(source: CanvasImageSource): Promise<{ rawValue: string }[]> };

  async function camera(): Promise<MediaStream> {
    const constraints = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };
    try {
      return await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      // The app asks Android for the camera permission first, then the page can use it.
      if ((error as DOMException)?.name !== 'NotAllowedError' || !('__TAURI_INTERNALS__' in window)) throw error;
      const scanner = await import('@tauri-apps/plugin-barcode-scanner');
      if (await scanner.requestPermissions() !== 'granted') throw error;
      return navigator.mediaDevices.getUserMedia(constraints);
    }
  }

  onMount(() => {
    let stream: MediaStream | undefined, timer: ReturnType<typeof setTimeout> | undefined, done = false;
    const stop = () => {
      done = true;
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
    };
    void (async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw Error('This device has no camera the app can use.');
      stream = await camera();
      if (done) { stop(); return; }
      video.srcObject = stream;
      await video.play();
      message = 'Point the camera at the QR code in the Web Server window.';
      const Native = (globalThis as { BarcodeDetector?: new (options: { formats: string[] }) => Detector }).BarcodeDetector;
      let detector: Detector | undefined;
      try { detector = Native ? new Native({ formats: ['qr_code'] }) : undefined; } catch { detector = undefined; }
      const { default: jsQR } = detector ? { default: undefined } : await import('jsqr');
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true })!;
      const read = async () => {
        if (done) return;
        let found: string | undefined;
        if (video.videoWidth) {
          if (detector) found = (await detector.detect(video).catch(() => []))[0]?.rawValue;
          else if (jsQR) {
            // A smaller copy decodes fast enough to keep the camera view smooth.
            const scale = Math.min(1, 640 / video.videoWidth);
            canvas.width = Math.round(video.videoWidth * scale);
            canvas.height = Math.round(video.videoHeight * scale);
            context.drawImage(video, 0, 0, canvas.width, canvas.height);
            const image = context.getImageData(0, 0, canvas.width, canvas.height);
            found = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })?.data;
          }
        }
        if (done) return;
        if (found) { stop(); onresult(found); return; }
        timer = setTimeout(() => void read(), 200);
      };
      void read();
    })().catch(error => {
      stop();
      const name = (error as DOMException)?.name;
      oncancel(name === 'NotAllowedError' ? 'Allow camera access to scan the code, or paste the link instead.'
        : name === 'NotFoundError' ? 'This device has no camera the app can use. Paste the link instead.'
        : `Could not start the camera: ${error instanceof Error ? error.message : String(error)}`);
    });
    return stop;
  });
</script>

<div class="scanner">
  <div class="view">
    <!-- svelte-ignore a11y_media_has_caption -->
    <video bind:this={video} playsinline muted></video>
    <span class="frame" aria-hidden="true"></span>
  </div>
  <p role="status">{message}</p>
  <button type="button" onclick={() => oncancel()}>Cancel scanning</button>
</div>

<style>
  .scanner { display: grid; gap: 10px; justify-items: center; }
  .view { position: relative; width: 100%; }
  video { display: block; width: 100%; max-height: 50vh; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 10px; background: #000; }
  .frame {
    position: absolute; left: 50%; top: 50%; translate: -50% -50%;
    height: 60%; aspect-ratio: 1; border: 3px solid #ffffffd0; border-radius: 14px; pointer-events: none;
  }
  p { margin: 0; font-size: 13px; color: color-mix(in srgb, var(--surface-text) 70%, transparent); text-align: center; }
  button { min-height: 36px; padding: 0 14px; border-radius: 6px; }
</style>
