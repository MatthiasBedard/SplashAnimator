<script lang="ts">
  import type { Asset } from '../../../packages/document/src';
  import { movieExport as settings, networkPlaces } from './movie-export.svelte';
  import { webFolderName } from './export-web-folder';

  let { app = false, assets, projectName, folderName = $bindable(''), soundFolder, soundFiles, chooseSound, opus, busy, allowed, exporting, publish, cancel }: {
    /** Show what matters for apps only. */
    app?: boolean;
    assets: Asset[];
    projectName: string;
    folderName?: string;
    /** The project has a folder its sounds are read from. */
    soundFolder: boolean;
    soundFiles: Record<string, File>;
    chooseSound: (path: string, file: File | undefined) => void;
    /** This browser can write Opus. */
    opus: boolean;
    busy: boolean;
    allowed: boolean;
    exporting: boolean;
    publish: () => void;
    cancel: () => void;
  } = $props();
  const sounds = $derived(assets.filter((a) => a.audio));
  const wrong = $derived(settings.network ? networkPlaces(settings.sites).wrong : []);
</script>

{#if !app}
  <label>Files<select aria-label="HTML export files" disabled={busy} bind:value={settings.files}>
    <option value="html">One HTML file</option>
    <option value="web-folder">Web folder</option>
  </select></label>
  <p>{settings.files === 'html' ? 'Everything in one file that plays anywhere, also when opened from disk.' : 'Pictures and sounds are files of their own, so the page starts sooner. Upload the folder to a website to play it; some browsers don’t play it from disk.'}</p>
  <label title="Letters, digits, spaces, '_', '-' and '.' are kept; other characters become '_'.">Name<input aria-label="HTML export name" disabled={busy} maxlength="74" placeholder={webFolderName('', projectName)} bind:value={folderName} /></label>
{/if}
<label>Scale<select aria-label="Movie scale" disabled={busy} bind:value={settings.scaleMode}>
  <option value="showAll">Show all: fit the window</option>
  <option value="noBorder">No border: fill the window and crop</option>
  <option value="exactFit">Exact fit: fill the window and stretch</option>
  <option value="noScale">No scale: scripts lay out the stage</option>
</select></label>
<label>Around the movie<select aria-label="Color around the movie" disabled={busy} bind:value={settings.surround}>
  <option value="">Stage color</option>
  <option value="#000000">Black</option>
  <option value="#ffffff">White</option>
</select></label>
{#if assets.some((a) => a.bitmap)}
  <label title="Scale exported pictures down so their longest side is no larger than this. The project keeps its original pictures.">Picture size<select aria-label="Movie picture size" disabled={busy} bind:value={settings.imageSize}>
    <option value="original">Original size</option>
    <option value="4096">Up to 4096 pixels</option>
    <option value="2048">Up to 2048 pixels</option>
    <option value="1024">Up to 1024 pixels</option>
  </select></label>
  <label title="Keep each picture as it was imported, or compress it as WebP. The project keeps its original pictures.">Picture compression<select aria-label="Movie picture compression" disabled={busy} bind:value={settings.imageQuality}>
    <option value="original">Keep original files</option>
    <option value="high">WebP, high quality</option>
    <option value="medium">WebP, medium quality</option>
    <option value="low">WebP, smallest files</option>
  </select></label>
{/if}
{#if sounds.length}
  <label>Sound<select aria-label="Movie sound format" disabled={busy} value={settings.sound || (opus ? 'opus' : 'wav')} onchange={(e) => (settings.sound = e.currentTarget.value as 'wav' | 'opus')}>
    <option value="opus" disabled={!opus}>Opus (much smaller)</option>
    <option value="wav">WAV (as imported)</option>
  </select></label>
  {#if !soundFolder}
    <p>This project isn’t in a folder yet. Choose the sound files it uses.</p>
    {#each sounds as asset (asset.id)}
      <label>{asset.audio?.name ?? asset.path}<input type="file" accept=".wav,audio/wav" aria-label={`Sound file for ${asset.path}`} disabled={busy}
        onchange={(e) => chooseSound(asset.path, e.currentTarget.files?.[0])} />{#if soundFiles[asset.path]}<span>Chosen</span>{/if}</label>
    {/each}
  {/if}
{/if}
{#if !app}
  <label title="Scripts can use loadText, loadJSON and loadBitmap, and browser requests, with other websites. Files in the web folder can always be loaded."><input type="checkbox" disabled={busy} bind:checked={settings.network} />Allow network access</label>
  {#if settings.network}
    <label>Sites<input aria-label="Sites the movie may use" disabled={busy} placeholder="Any secure site, or scores.example.com" bind:value={settings.sites} /></label>
    {#if wrong.length}<p role="alert">These are not site addresses: {wrong.join(', ')}</p>{/if}
  {/if}
  <p>The export holds only the parts of the Splash player that your movie and its scripts use.</p>
  {#if allowed}
    <button class="primary-button" disabled={busy || !!wrong.length} onclick={publish}>Export movie…</button>
  {/if}
{/if}
{#if exporting}<button onclick={cancel}>Cancel export</button>{/if}
