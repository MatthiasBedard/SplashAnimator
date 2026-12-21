import { clearPluginStorage, dispatch, exportedFiles, type PluginEditor, type PluginExportFile, type PluginSession } from './api';
import { PluginHost, type PluginEvent, type PluginLog } from './host';
import { grantSignature, PLUGIN_API_VERSION, type PluginFieldValue, type PluginManifest, type PluginPanel } from './manifest';
import { browserPackages, discoverDesktopPlugins, installBrowserPackage, loadDesktopPackage, removeBrowserPackage, type PluginPackage } from './sources';
import { pluginFolder } from '../desktop-plugins';

/** A plugin as the Plugins window lists it. */
export interface PluginEntry {
  manifest: PluginManifest;
  enabled: boolean;
  /** It was enabled, but this version asks for more than the user allowed. */
  needsConsent: boolean;
  running: boolean;
}
export interface OpenPanel { key: string; plugin: PluginManifest; panel: PluginPanel }
export interface PluginActivity { key: number; plugin: string; title: string; stop(): void }

const MAX_LOG = 300;
const BROWSER_FOLDER = 'browser';
/** A plugin's code must register its commands and exporters within this time. */
const START_TIMEOUT = 15_000;
const grantKey = (folder: string) => 'splash-plugin-grants-v1:' + folder;
const COMMAND_FILE_ID = 'local.command-file';

function readGrants(folder: string): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(grantKey(folder)) ?? '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch {
    return {};
  }
}

/**
 * The plugins of this editor: which exist, which the user enabled, and the ones running. Plugins
 * start on first use: a command, an exporter or a message from one of their panels.
 */
export class PluginManager {
  folder = $state('');
  scanning = $state(false);
  scanned = $state(false);
  problem = $state('');
  issues = $state.raw<string[]>([]);
  manifests = $state.raw<PluginManifest[]>([]);
  // These are replaced, never changed in place. Raw state keeps their items as they are, so an
  // item can be found again by identity.
  grants = $state.raw<Record<string, string>>({});
  running = $state.raw<Record<string, boolean>>({});
  logs = $state.raw<Record<string, PluginLog[]>>({});
  panels = $state.raw<OpenPanel[]>([]);
  activities = $state.raw<PluginActivity[]>([]);
  /* eslint-disable svelte/prefer-svelte-reactivity -- Bookkeeping that nothing on screen reads. */
  private readonly packages = new Map<string, PluginPackage>();
  private readonly hosts = new Map<string, PluginHost>();
  private readonly sessions = new Map<string, PluginSession>();
  private readonly panelFrames = new Map<string, HTMLIFrameElement>();
  private readonly loading = new Map<string, Promise<PluginPackage>>();
  /* eslint-enable svelte/prefer-svelte-reactivity */
  private editor?: PluginEditor;
  private nextActivity = 1;

  constructor(readonly desktop: boolean) {}

  attach(editor: PluginEditor) { this.editor = editor; }

  get entries(): PluginEntry[] {
    return this.manifests.map(manifest => {
      const granted = this.grants[manifest.id];
      const enabled = granted === grantSignature(manifest);
      return { manifest, enabled, needsConsent: granted !== undefined && !enabled, running: !!this.running[manifest.id] };
    });
  }
  /** Enabled plugins, by name. */
  get active(): PluginManifest[] {
    return this.manifests.filter(manifest => this.grants[manifest.id] === grantSignature(manifest));
  }
  get commands() {
    return this.active.flatMap(plugin => plugin.contributes.commands.map(command => ({ plugin, command })));
  }
  get exporters() {
    return this.active.flatMap(plugin => plugin.contributes.exporters.map(exporter => ({ plugin, exporter })));
  }
  get panelList() {
    return this.active.flatMap(plugin => plugin.contributes.panels.map(panel => ({ plugin, panel })));
  }
  get libraries() {
    return this.active.flatMap(plugin => plugin.contributes.scriptLibraries.map(library => ({ plugin, library })));
  }
  manifest(id: string) { return this.manifests.find(manifest => manifest.id === id); }
  isEnabled(id: string) {
    const manifest = this.manifest(id);
    return !!manifest && this.grants[id] === grantSignature(manifest);
  }

  private pendingScan?: Promise<void>;
  private scanAgain = false;
  /**
   * Finds the plugins: in the plugin folder on desktop, in this browser's storage otherwise. A scan
   * asked for while one runs (the folder changed, say) runs when it ends, and both callers wait for it.
   */
  scan(): Promise<void> {
    if (this.pendingScan) {
      this.scanAgain = true;
      return this.pendingScan;
    }
    this.scanning = true;
    this.pendingScan = (async () => {
      do {
        this.scanAgain = false;
        await this.scanOnce();
      } while (this.scanAgain);
    })().finally(() => {
      this.pendingScan = undefined;
      this.scanning = false;
      this.scanned = true;
    });
    return this.pendingScan;
  }

  private async scanOnce() {
    this.problem = '';
    try {
      let manifests: PluginManifest[], issues: string[], folder: string;
      this.packages.clear();
      if (this.desktop) {
        ({ manifests, issues, folder } = await discoverDesktopPlugins(pluginFolder()));
      } else {
        const found = await browserPackages();
        for (const item of found.packages) this.packages.set(item.manifest.id, item);
        manifests = found.packages.map(item => item.manifest);
        issues = found.issues;
        folder = BROWSER_FOLDER;
      }
      for (const [id] of this.hosts) if (!manifests.some(manifest => manifest.id === id)) this.stop(id, 'The plugin was removed.');
      this.folder = folder;
      this.grants = readGrants(folder);
      this.manifests = manifests.sort((a, b) => a.name.localeCompare(b.name));
      this.issues = issues;
      // A plugin whose permissions changed stops until the user allows them.
      for (const [id] of this.hosts) if (!this.isEnabled(id)) this.stop(id, 'The plugin needs to be enabled again.');
    } catch (cause) {
      this.problem = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : 'Could not find the plugins.';
    }
  }

  /** Enabling a plugin allows what its plugin.json asks for. */
  setEnabled(id: string, enabled: boolean) {
    const manifest = this.manifest(id);
    if (!manifest) return;
    const grants = { ...this.grants };
    if (enabled) grants[id] = grantSignature(manifest);
    else {
      delete grants[id];
      this.stop(id, 'The plugin was turned off.');
      this.closePanels(id);
    }
    if (Object.keys(grants).length) localStorage.setItem(grantKey(this.folder), JSON.stringify(grants));
    else localStorage.removeItem(grantKey(this.folder));
    this.grants = grants;
  }

  async install(files: readonly File[]) {
    const installed = await installBrowserPackage(files);
    this.stop(installed.manifest.id, 'The plugin was replaced.');
    this.closePanels(installed.manifest.id);
    await this.scan();
    return installed.manifest;
  }

  async remove(id: string) {
    this.setEnabled(id, false);
    await removeBrowserPackage(id);
    clearPluginStorage(id);
    const logs = { ...this.logs };
    delete logs[id];
    this.logs = logs;
    await this.scan();
  }

  log(id: string, level: PluginLog['level'], text: string) {
    const entries = [...(this.logs[id] ?? []), { at: Date.now(), level, text }];
    this.logs = { ...this.logs, [id]: entries.slice(-MAX_LOG) };
  }
  clearLog(id: string) {
    const logs = { ...this.logs };
    delete logs[id];
    this.logs = logs;
  }

  /** The package with its files. Desktop plugins are read from the plugin folder when first used. */
  private async package(id: string): Promise<PluginPackage> {
    const held = this.packages.get(id);
    if (held) return held;
    if (!this.desktop) throw Error('The plugin is not installed.');
    const known = this.manifest(id);
    if (!known) throw Error('The plugin is no longer in the plugin folder.');
    const loaded = await loadDesktopPackage(pluginFolder(), known);
    if (grantSignature(loaded.manifest) !== this.grants[id]) {
      // The plugin changed on disk and asks for something else now.
      this.manifests = this.manifests.map(manifest => manifest.id === id ? loaded.manifest : manifest);
      throw Error(`${loaded.manifest.name} changed what it asks for. Enable it again in Window > Plugins.`);
    }
    this.packages.set(id, loaded);
    this.manifests = this.manifests.map(manifest => manifest.id === id ? loaded.manifest : manifest);
    return loaded;
  }

  /** The running plugin, started if needed. */
  private async host(id: string): Promise<PluginHost> {
    if (!this.isEnabled(id)) throw Error('Enable the plugin in Window > Plugins first.');
    let host = this.hosts.get(id);
    if (!host) {
      let pending = this.loading.get(id);
      if (!pending) {
        pending = this.package(id).finally(() => this.loading.delete(id));
        this.loading.set(id, pending);
      }
      const item = await pending;
      host = this.hosts.get(id) ?? this.launch(item.manifest, item.manifest.main ? item.files[item.manifest.main] : '', item.manifest.main ?? 'plugin.js');
    }
    await host.start();
    return host;
  }

  private launch(manifest: PluginManifest, code: string, source: string, network = manifest.network): PluginHost {
    const session: PluginSession = { manifest };
    const editor = this.editor;
    if (!editor) throw Error('The editor is not ready for plugins.');
    const host: PluginHost = new PluginHost({
      manifest, code, source, desktop: this.desktop, network, startTimeout: START_TIMEOUT,
      api: (method, args) => dispatch(editor, session, method, args),
      log: entry => this.log(manifest.id, entry.level, entry.text),
      stopped: reason => {
        if (this.hosts.get(manifest.id) === host) {
          this.hosts.delete(manifest.id);
          this.sessions.delete(manifest.id);
          const running = { ...this.running };
          delete running[manifest.id];
          this.running = running;
        }
        this.log(manifest.id, 'host', reason);
      },
    });
    this.hosts.set(manifest.id, host);
    this.sessions.set(manifest.id, session);
    this.running = { ...this.running, [manifest.id]: true };
    this.log(manifest.id, 'host', `Started ${manifest.name} ${manifest.version}.`);
    return host;
  }

  stop(id: string, reason = 'Stopped.') {
    this.hosts.get(id)?.stop(reason);
  }
  stopAll() {
    for (const [id] of this.hosts) this.stop(id, 'The editor closed.');
  }

  /** Stops the plugin and reads it again, so the next use runs its current code. */
  async reload(id: string) {
    this.stop(id, 'Reloading.');
    this.closePanels(id);
    if (this.desktop) {
      this.packages.delete(id);
      try {
        await this.package(id);
      } catch (cause) {
        this.log(id, 'host', cause instanceof Error ? cause.message : String(cause));
        throw cause;
      }
    }
    this.log(id, 'host', 'Reloaded.');
  }

  private track<T>(plugin: PluginManifest, title: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const activity: PluginActivity = { key: this.nextActivity++, plugin: plugin.name, title, stop: () => controller.abort() };
    this.activities = [...this.activities, activity];
    return run(controller.signal).finally(() => {
      this.activities = this.activities.filter(item => item !== activity);
    });
  }

  async runCommand(pluginId: string, commandId: string) {
    const host = await this.host(pluginId);
    const manifest = this.manifest(pluginId)!;
    const command = manifest.contributes.commands.find(item => item.id === commandId);
    if (!command) throw Error(`${manifest.name} has no command "${commandId}".`);
    if (!host.registered.commands.includes(commandId))
      throw Error(`${manifest.name} did not register its command "${commandId}" with splash.commands.register.`);
    // Commands may wait for the user in a form, so they have no time limit: Stop ends them.
    await this.track(manifest, command.title, signal => host.invoke('command', commandId, null, Infinity, signal));
  }

  /** Runs an exporter with the options from the Export window and its frame range, counted from 0. */
  async runExporter(pluginId: string, exporterId: string, options: Record<string, PluginFieldValue>,
    range: { start: number; end: number }, signal: AbortSignal): Promise<PluginExportFile[]> {
    const host = await this.host(pluginId);
    const manifest = this.manifest(pluginId)!;
    if (!host.registered.exporters.includes(exporterId))
      throw Error(`${manifest.name} did not register its exporter "${exporterId}" with splash.exporters.register.`);
    const title = manifest.contributes.exporters.find(item => item.id === exporterId)?.title ?? exporterId;
    const value = await this.track(manifest, title, own => host.invoke('exporter', exporterId, { options, range }, Infinity, AbortSignal.any([signal, own])));
    return exportedFiles(value);
  }

  /**
   * Runs a script file the user chose, once, as a command that may change the document. It has no
   * network access and stops when it finishes.
   */
  async runCommandFile(name: string, text: string) {
    const title = name.replace(/\.[^.]*$/, '').slice(0, 80) || 'Command file';
    const manifest: PluginManifest = {
      id: COMMAND_FILE_ID, name: title, version: '1', apiVersion: PLUGIN_API_VERSION, description: '',
      main: 'command.js', permissions: ['document.write'], network: [],
      contributes: { commands: [{ id: 'run', title }], exporters: [], panels: [], scriptLibraries: [] },
    };
    this.stop(COMMAND_FILE_ID, 'Replaced by another command file.');
    const code = `splash.commands.register('run', async function () {\n${text}\n});`;
    const host = this.launch(manifest, code, name.replace(/[^\w. -]/g, '_') || 'command.js');
    try {
      await host.start();
      await this.track(manifest, title, signal => host.invoke('command', 'run', null, Infinity, signal));
    } finally {
      host.stop('Finished.');
    }
  }
  /** What the last command file printed. */
  get commandFileLog() { return this.logs[COMMAND_FILE_ID] ?? []; }

  /** Tells running plugins that listen about a change in the editor. */
  emit(event: PluginEvent, data: unknown) {
    for (const [, host] of this.hosts) if (host.subscriptions.has(event)) host.emit(event, data);
  }
  listening(event: PluginEvent) {
    for (const [, host] of this.hosts) if (host.subscriptions.has(event)) return true;
    return false;
  }

  openPanel(pluginId: string, panelId: string) {
    const plugin = this.manifest(pluginId);
    const panel = plugin?.contributes.panels.find(item => item.id === panelId);
    if (!plugin || !panel || !this.isEnabled(pluginId)) throw Error('Enable the plugin in Window > Plugins first.');
    const key = `${pluginId}/${panelId}`;
    if (!this.panels.some(item => item.key === key)) this.panels = [...this.panels, { key, plugin, panel }];
    return key;
  }
  closePanel(key: string) {
    const open = this.panels.find(item => item.key === key);
    if (!open) return;
    this.panels = this.panels.filter(item => item !== open);
    this.panelFrames.delete(key);
    this.hosts.get(open.plugin.id)?.emit('panelclose', { panel: open.panel.id });
  }
  private closePanels(pluginId: string) {
    for (const open of this.panels.filter(item => item.plugin.id === pluginId)) this.closePanel(open.key);
  }
  /** The panel's HTML, for its frame. */
  async panelHtml(pluginId: string, panelId: string): Promise<string> {
    const item = await this.package(pluginId);
    const panel = item.manifest.contributes.panels.find(entry => entry.id === panelId);
    if (!panel) throw Error('The plugin has no such panel.');
    return item.files[panel.html];
  }
  panelFrame(key: string, frame: HTMLIFrameElement | undefined) {
    if (frame) this.panelFrames.set(key, frame);
    else this.panelFrames.delete(key);
  }
  postToPanel(pluginId: string, panelId: string, data: unknown) {
    const frame = this.panelFrames.get(`${pluginId}/${panelId}`);
    if (!frame?.contentWindow) return false;
    frame.contentWindow.postMessage({ splashPlugin: data }, '*');
    return true;
  }
  /** A message from a panel to its plugin, which starts if needed. */
  async fromPanel(pluginId: string, panelId: string, data: unknown) {
    const plugin = this.manifest(pluginId);
    if (!plugin?.main) {
      this.log(pluginId, 'host', 'The panel sent a message, but the plugin has no code to receive it.');
      return;
    }
    const host = await this.host(pluginId);
    if (!host.subscriptions.has('panelmessage'))
      this.log(pluginId, 'host', 'The panel sent a message, but the plugin does not listen with splash.on("panelmessage", …).');
    host.emit('panelmessage', { panel: panelId, data });
  }

  /** The files of a script library, to copy into the project's scripts folder. */
  async libraryFiles(pluginId: string, libraryId: string) {
    const item = await this.package(pluginId);
    const library = item.manifest.contributes.scriptLibraries.find(entry => entry.id === libraryId);
    if (!library) throw Error('The plugin has no such script library.');
    return library.files.map(file => ({ path: file.to, text: item.files[file.from] }));
  }
}
