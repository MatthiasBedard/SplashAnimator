<script lang="ts">
  import { defaultEncoderSource, encoderSource, saveEncoderSource } from './encoder-source';
  let source = $state(encoderSource());
  let message = $state('');
  function save(value: string) {
    try {
      source = saveEncoderSource(value);
      message = 'Download source saved.';
    } catch { message = 'Enter a valid HTTPS release metadata URL.'; }
  }
</script>

<label for="encoder-source">Video encoder download source</label>
<input id="encoder-source" type="url" bind:value={source} oninput={() => message = ''} />
<p class="hint">Use a trusted imageio-ffmpeg release URL in PyPI JSON format. The Update window checks this source.</p>
<div><button onclick={() => save(source)}>Save source</button>
  <button onclick={() => save(defaultEncoderSource)}>Restore default</button></div>
{#if message}<p role="status">{message}</p>{/if}
