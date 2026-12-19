<script lang="ts">
  import { useScripts } from './script-context';
  let { name, source }: { name: string; source: () => string } = $props();
  const scripts = useScripts();
  let button = $state<HTMLButtonElement>(), said = $state('');
  async function copy() {
    try {
      await scripts?.refresh();
      const [{ default: types }, { scriptBrief }] = await Promise.all([import('virtual:splash-player-types'), import('./script-brief')]);
      // The panel can be in a window of its own, with its own clipboard permission.
      await button!.ownerDocument.defaultView!.navigator.clipboard.writeText(scriptBrief(types, scripts?.info, { name, source: source() }));
      said = 'Copied for AI';
    } catch {
      said = 'Could not copy';
    }
    setTimeout(() => (said = ''), 2500);
  }
</script>

<button type="button" bind:this={button} onclick={copy} aria-live="polite"
  title="Copy the scripting API, this project's names and scripts, and the open script. Paste it into an AI assistant, then ask for what you want.">{said || 'Copy for AI'}</button>
