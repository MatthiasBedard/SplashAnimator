<script lang="ts">
  import PopupWindow from './PopupWindow.svelte';
  import { onMount } from 'svelte';
  import { version } from '../src-tauri/tauri.conf.json';
  import { wrapDialogTab } from './dialog-focus';
  import { license } from './license.svelte';

  let { onclose, onregister }: { onclose: () => void; onregister: () => void } = $props();
  let dialog = $state<HTMLDialogElement>(null!);
  onMount(() => dialog.showModal());
</script>

<PopupWindow title="About Splash Animator" closeLabel="Close About" class="dialog popup-about-dialog" titleId="about-title" bind:dialog {onclose} onkeydown={wrapDialogTab}>
  <p>Splash Animator is a 2D vector animation editor for drawing artwork and animating it on a timeline.</p>
  <dl>
    <dt>Version</dt>
    <dd>{version}</dd>
    <dt>Owned by</dt>
    <dd>Premstream</dd>
    <dt>Website</dt>
    <dd><a href="https://splashanimator.com" target="_blank" rel="noopener noreferrer">splashanimator.com</a></dd>
    <dt>Git repository</dt>
    <dd>Link coming soon</dd>
  </dl>
  <section aria-labelledby="license-title">
    <h3 id="license-title">Licensing</h3>
    {#if license.claims}
      {@const claims = license.claims}
      <dl>
        {#if claims.name}<dt>Licensed to</dt><dd>{claims.name}</dd>{/if}
        {#if claims.company_name}<dt>Company</dt><dd>{claims.company_name}</dd>{/if}
        <dt>Email</dt><dd>{claims.email}</dd>
      </dl>
    {:else}
      <p class="unlicensed">Unlicensed</p>
    {/if}
  </section>
  <button type="button" onclick={onregister}>Register…</button>
</PopupWindow>

<style>
  :global(.popup-about-dialog) {
    position: fixed;
    box-sizing: border-box;
    width: min(480px, calc(100vw - 32px));
    color: inherit;
  }
  :global(.popup-about-dialog::backdrop) {
    background: #11151cbf;
    backdrop-filter: blur(4px);
  }
  a {
    color: var(--accent-text);
  }
  section { overflow-wrap: anywhere; }
  .unlicensed { color: #ff8585; font-weight: 600; }
</style>
