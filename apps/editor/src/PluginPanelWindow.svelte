<script lang="ts">
  import PopupWindow from './PopupWindow.svelte';
  import { sandboxFrame } from './plugins/sandbox';
  import { panelTheme } from './plugins/theme';
  import type { OpenPanel, PluginManager } from './plugins/manager.svelte';

  let { manager, open }: { manager: PluginManager; open: OpenPanel } = $props();
  let host = $state<HTMLDivElement>();
  let problem = $state('');
  const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

  // A panel is a window that stays open beside the stage, like the editor's own panels.
  function showPanel(node: HTMLDialogElement) {
    node.show();
    return { destroy: () => { if (node.open) node.close(); } };
  }

  $effect(() => {
    const target = host, { plugin, panel, key } = open;
    if (!target) return;
    let frame: HTMLIFrameElement | undefined, booted = false, disposed = false;
    // The panel's page speaks first; it gets its HTML once, and a page that loads again gets nothing.
    const listen = (event: MessageEvent) => {
      if (!frame || event.source !== frame.contentWindow || !event.data || typeof event.data !== 'object') return;
      const data = event.data as Record<string, unknown>;
      if (data.splashPanelReady === 1 && !booted) {
        booted = true;
        manager.panelHtml(plugin.id, panel.id).then(html => {
          if (!disposed) frame?.contentWindow?.postMessage({ splashPanelBoot: 1, html, theme: panelTheme(), title: panel.title }, '*');
        }, cause => { problem = message(cause); });
      } else if (booted && 'splashPanel' in data) {
        manager.fromPanel(plugin.id, panel.id, data.splashPanel).catch(cause => { problem = message(cause); });
      }
    };
    window.addEventListener('message', listen);
    sandboxFrame('panel', plugin.network, manager.desktop).then(made => {
      if (disposed) return;
      frame = made;
      frame.title = panel.title;
      target.append(frame);
      manager.panelFrame(key, frame);
    }, cause => { problem = message(cause); });
    return () => {
      disposed = true;
      window.removeEventListener('message', listen);
      frame?.remove();
      manager.panelFrame(key, undefined);
    };
  });
</script>

<PopupWindow class="plugin-panel-window" title={open.panel.title} closeLabel={`Close ${open.panel.title}`}
  manage={showPanel} close={() => manager.closePanel(open.key)} data-plugin-panel={open.key}
  style={`width:${open.panel.width ?? 320}px;height:${open.panel.height ?? 420}px`}>
  {#if problem}<p role="alert">{problem}</p>{/if}
  <div class="panel-frame" bind:this={host}></div>
</PopupWindow>

<style>
  :global(dialog.plugin-panel-window) {
    position: fixed;
    inset: 72px 24px auto auto;
    margin: 0;
    z-index: 40;
    min-width: 200px;
    min-height: 160px;
    color: inherit;
    background: #242832;
    border: 1px solid var(--accent-divider);
    border-radius: 6px;
    box-shadow: 0 8px 28px #0008;
  }
  :global(dialog.plugin-panel-window .popup-body) { display: grid; grid-template-rows: auto 1fr; min-height: 0; padding: 0; }
  .panel-frame { min-height: 0; height: 100%; }
  .panel-frame :global(iframe) { display: block; width: 100%; height: 100%; border: 0; }
  p { margin: 8px; }
</style>
