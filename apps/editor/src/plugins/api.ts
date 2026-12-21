import type { Project } from '../../../../packages/document/src';
import { isScriptPath } from '../../../../packages/document/src/script-path';
import { parseFields, type PluginField, type PluginFieldValue, type PluginManifest } from './manifest';

export interface PluginDocument {
  project: Project;
  /** Goes up with every change of the document, Undo and Redo included. */
  revision: number;
  /** Inside a symbol the document is the symbol being edited, and plugins may not change it. */
  editingSymbol: boolean;
  /** Script files live in the project folder. */
  hasFolder: boolean;
}
export interface PluginSelection { layerId: string; frame: number; shapeIds: string[] }
export interface PluginForm { title: string; description?: string; submitLabel?: string; fields: PluginField[] }
export interface PluginExportFile { path: string; data: Uint8Array | string }
export type PlayerScaleMode = 'showAll' | 'noBorder' | 'exactFit' | 'noScale';

/** What the editor offers plugins. App.svelte provides it; everything a plugin sends is checked first. */
export interface PluginEditor {
  document(): PluginDocument;
  /** Replaces the document with `candidate` as one Undo step, if it is still at `revision`. Throws otherwise. */
  applyDocument(plugin: PluginManifest, candidate: unknown, label: string, revision: number): void;
  selection(): PluginSelection;
  select(selection: Partial<PluginSelection>): void;
  notify(plugin: PluginManifest, message: string, error: boolean): void;
  form(plugin: PluginManifest, form: PluginForm): Promise<Record<string, PluginFieldValue> | null>;
  renderFrame(options: { frame: number; scale: number; transparent: boolean }): Promise<Uint8Array>;
  exportPlayer(options: { format: 'html' | 'web-folder'; scaleMode?: PlayerScaleMode }): Promise<PluginExportFile[]>;
  openPanel(plugin: PluginManifest, panel: string): void;
  postToPanel(plugin: PluginManifest, panel: string, data: unknown): boolean;
  scripts: {
    list(): Promise<string[]>;
    read(path: string): Promise<string | null>;
    write(path: string, text: string): Promise<void>;
  };
}

/** What the editor remembers about one running plugin between its calls. */
export interface PluginSession {
  manifest: PluginManifest;
  /** The revision the plugin last read the document at. A change must start from it. */
  read?: number;
}

const MAX_STORAGE_BYTES = 1024 * 1024;
const storageKey = (id: string) => 'splash-plugin-storage-v1:' + id;
/** A plugin's own settings, kept in this browser profile. */
export function pluginStorage(id: string): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey(id)) ?? '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
function keepStorage(id: string, values: Record<string, unknown>) {
  const text = JSON.stringify(values);
  if (text.length > MAX_STORAGE_BYTES) throw Error('Plugin storage is limited to 1 MiB.');
  if (text === '{}') localStorage.removeItem(storageKey(id));
  else localStorage.setItem(storageKey(id), text);
}
export function clearPluginStorage(id: string) { localStorage.removeItem(storageKey(id)); }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
function permit(session: PluginSession, permission: PluginManifest['permissions'][number]) {
  if (!session.manifest.permissions.includes(permission))
    throw Error(`The plugin did not ask for the "${permission}" permission in its plugin.json.`);
}
function label(value: unknown, fallback: string, max = 80): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value))
    throw Error(`Use text of at most ${max} characters.`);
  return value.trim();
}
function key(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 200) throw Error('Storage keys are text of 1 to 200 characters.');
  return value;
}
function scriptPath(value: unknown): string {
  if (typeof value !== 'string' || !isScriptPath('scripts/' + value))
    throw Error('Name a TypeScript file below the scripts folder, such as "lib/Input.ts".');
  return value;
}
function panelId(session: PluginSession, value: unknown): string {
  if (typeof value !== 'string' || !session.manifest.contributes.panels.some(panel => panel.id === value))
    throw Error(`The plugin has no panel ${JSON.stringify(value)} in its plugin.json.`);
  return value;
}
/** About the size a value takes in a message, without its binary parts. */
function messageSize(value: unknown): number {
  try {
    return JSON.stringify(value, (_key, item: unknown) => (item instanceof Uint8Array || item instanceof ArrayBuffer ? null : item))?.length ?? 0;
  } catch {
    throw Error('The value cannot be sent: use plain data.');
  }
}

/** Carries out one call of the plugin API, after checking its arguments and the plugin's permissions. */
export async function dispatch(editor: PluginEditor, session: PluginSession, method: string, args: unknown[]): Promise<unknown> {
  const { manifest } = session;
  switch (method) {
    case 'document.get': {
      const state = editor.document();
      session.read = state.revision;
      return state.project;
    }
    case 'document.info': {
      const { project, revision, editingSymbol, hasFolder } = editor.document();
      const selection = editor.selection();
      return { id: project.id, name: project.name, revision, schemaVersion: project.schemaVersion, editingSymbol, hasFolder,
        width: project.width, height: project.height, fps: project.fps, duration: project.duration,
        frame: selection.frame, layerId: selection.layerId };
    }
    case 'document.update': {
      permit(session, 'document.write');
      if (!isRecord(args[0])) throw Error('Pass the changed document, as document.get() gave it.');
      if (session.read === undefined) throw Error('Read the document with document.get() before changing it.');
      editor.applyDocument(manifest, args[0], label(args[1], 'Plugin change'), session.read);
      session.read = editor.document().revision;
      return null;
    }
    case 'selection.get':
      return editor.selection();
    case 'selection.set': {
      const input = args[0];
      if (!isRecord(input)) throw Error('Pass { layerId, frame, shapeIds }.');
      const next: Partial<PluginSelection> = {};
      if (input.layerId !== undefined) {
        if (typeof input.layerId !== 'string') throw Error('layerId must be text.');
        next.layerId = input.layerId;
      }
      if (input.frame !== undefined) {
        if (typeof input.frame !== 'number' || !Number.isSafeInteger(input.frame) || input.frame < 0) throw Error('frame must be a whole number from 0.');
        next.frame = input.frame;
      }
      if (input.shapeIds !== undefined) {
        if (!Array.isArray(input.shapeIds) || input.shapeIds.length > 100_000 || input.shapeIds.some(id => typeof id !== 'string'))
          throw Error('shapeIds must be a list of shape ids.');
        next.shapeIds = [...new Set(input.shapeIds as string[])];
      }
      editor.select(next);
      return editor.selection();
    }
    case 'render.frame': {
      const input = isRecord(args[0]) ? args[0] : {};
      const frame = input.frame === undefined ? editor.selection().frame : input.frame;
      const scale = input.scale ?? 1;
      if (typeof frame !== 'number' || !Number.isSafeInteger(frame) || frame < 0 || frame >= editor.document().project.duration)
        throw Error('frame must be a frame of the document, counted from 0.');
      if (typeof scale !== 'number' || !(scale >= 0.05 && scale <= 8)) throw Error('scale must be from 0.05 to 8.');
      if (input.transparent !== undefined && typeof input.transparent !== 'boolean') throw Error('transparent must be true or false.');
      return editor.renderFrame({ frame, scale, transparent: input.transparent === true });
    }
    case 'export.player': {
      const input = isRecord(args[0]) ? args[0] : {};
      const format = input.format ?? 'html';
      if (format !== 'html' && format !== 'web-folder') throw Error('format must be "html" or "web-folder".');
      const scaleMode = input.scaleMode;
      if (scaleMode !== undefined && !['showAll', 'noBorder', 'exactFit', 'noScale'].includes(scaleMode as string))
        throw Error('scaleMode must be showAll, noBorder, exactFit or noScale.');
      return editor.exportPlayer({ format, ...(scaleMode ? { scaleMode: scaleMode as PlayerScaleMode } : {}) });
    }
    case 'ui.notify': {
      const options = isRecord(args[1]) ? args[1] : {};
      editor.notify(manifest, label(args[0], '', 500), options.error === true);
      return null;
    }
    case 'ui.form': {
      const input = args[0];
      if (!isRecord(input)) throw Error('Pass { title, fields }.');
      for (const name of Object.keys(input))
        if (!['title', 'description', 'submitLabel', 'fields'].includes(name)) throw Error(`The form has an unknown field "${name}".`);
      const form: PluginForm = {
        title: label(input.title, ''),
        ...(input.description !== undefined ? { description: label(input.description, '', 1000) } : {}),
        ...(input.submitLabel !== undefined ? { submitLabel: label(input.submitLabel, '', 40) } : {}),
        fields: parseFields(input.fields, 'fields'),
      };
      return editor.form(manifest, form);
    }
    case 'ui.openPanel':
      editor.openPanel(manifest, panelId(session, args[0]));
      return null;
    case 'ui.postMessage': {
      const panel = panelId(session, args[0]);
      if (messageSize(args[1]) > 4 * 1024 * 1024) throw Error('Messages to a panel are limited to 4 MiB.');
      return editor.postToPanel(manifest, panel, args[1]);
    }
    case 'storage.get':
      return pluginStorage(manifest.id)[key(args[0])] ?? null;
    case 'storage.keys':
      return Object.keys(pluginStorage(manifest.id));
    case 'storage.set': {
      const values = pluginStorage(manifest.id);
      values[key(args[0])] = JSON.parse(JSON.stringify(args[1] ?? null)) as unknown;
      keepStorage(manifest.id, values);
      return null;
    }
    case 'storage.delete': {
      const values = pluginStorage(manifest.id);
      delete values[key(args[0])];
      keepStorage(manifest.id, values);
      return null;
    }
    case 'scripts.list':
      return editor.scripts.list();
    case 'scripts.read':
      return editor.scripts.read(scriptPath(args[0]));
    case 'scripts.write': {
      permit(session, 'scripts.write');
      const path = scriptPath(args[0]);
      if (typeof args[1] !== 'string' || args[1].length > 1024 * 1024) throw Error('Script files are text of at most 1 MiB.');
      await editor.scripts.write(path, args[1]);
      return null;
    }
    default:
      throw Error(`Unknown plugin API call ${JSON.stringify(method).slice(0, 80)}.`);
  }
}

/** Check what an exporter gave back. Paths become the files' names, or their places in a ZIP. */
export function exportedFiles(value: unknown): PluginExportFile[] {
  const entries = isRecord(value) && Array.isArray(value.files) ? value.files : isRecord(value) && 'path' in value ? [value] : undefined;
  if (!entries?.length || entries.length > 4096) throw Error('An exporter returns { files: [{ path, data }] } with 1 to 4096 files.');
  let total = 0;
  const seen = new Set<string>();
  return entries.map(entry => {
    if (!isRecord(entry)) throw Error('Each exported file is { path, data }.');
    const path = entry.path;
    if (typeof path !== 'string' || path.length > 200 || !path.split('/').every(part => /^[A-Za-z0-9_][A-Za-z0-9 _.-]*$/.test(part) && !part.endsWith('.') && !part.endsWith(' ')))
      throw Error(`Invalid exported file path ${JSON.stringify(path).slice(0, 120)}: use plain names separated by "/".`);
    if (seen.has(path.toLowerCase())) throw Error(`The exporter gave "${path}" twice.`);
    seen.add(path.toLowerCase());
    const data = entry.data instanceof ArrayBuffer ? new Uint8Array(entry.data) : entry.data;
    if (!(data instanceof Uint8Array) && typeof data !== 'string') throw Error(`The data of "${path}" must be text, a Uint8Array or an ArrayBuffer.`);
    total += typeof data === 'string' ? data.length * 3 : data.byteLength;
    if (total > 512 * 1024 * 1024) throw Error('An export is limited to 512 MiB.');
    return { path, data };
  });
}
