/**
 * The plugin.json of a plugin package: what it is, what it may do and what it adds to the editor.
 * The desktop scanner (src-tauri/src/desktop_plugins.rs) checks the same top-level fields; this
 * module checks everything, for packages from the plugin folder and from the browser alike.
 */
import { isScriptPath } from '../../../../packages/document/src/script-path';

export const PLUGIN_API_VERSION = 1;

export type PluginPermission = 'document.write' | 'scripts.write';
/** What each permission lets a plugin do, as the Plugins window shows it. */
export const permissionLabels: Record<PluginPermission, string> = {
  'document.write': 'Change the open document',
  'scripts.write': "Add and change files in the project's scripts folder",
};

interface FieldBase { id: string; label: string; hint?: string }
/** A setting a plugin asks for: in a dialog of its own, or in the Export window for an exporter. */
export type PluginField = FieldBase & (
  | { type: 'text'; default?: string; maxLength?: number; placeholder?: string }
  | { type: 'textarea'; default?: string; maxLength?: number }
  | { type: 'number'; default?: number; min?: number; max?: number; step?: number }
  | { type: 'checkbox'; default?: boolean }
  | { type: 'select'; default?: string; options: { value: string; label: string }[] }
  | { type: 'color'; default?: string }
);
export type PluginFieldValue = string | number | boolean;

export interface PluginCommand { id: string; title: string; description?: string }
export interface PluginExporter { id: string; title: string; description?: string; options: PluginField[] }
export interface PluginPanel { id: string; title: string; html: string; width?: number; height?: number }
export interface PluginScriptLibrary {
  id: string;
  title: string;
  description?: string;
  /** `from` is a file of the package; `to` is its place below the project's scripts folder. */
  files: { from: string; to: string }[];
}
export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  apiVersion: typeof PLUGIN_API_VERSION;
  description: string;
  /** The plugin's code: a script that runs in the plugin sandbox. */
  main?: string;
  permissions: PluginPermission[];
  /** The only places the plugin's code may connect to. */
  network: string[];
  author?: string;
  homepage?: string;
  contributes: {
    commands: PluginCommand[];
    exporters: PluginExporter[];
    panels: PluginPanel[];
    scriptLibraries: PluginScriptLibrary[];
  };
}

export const MAX_MANIFEST_BYTES = 16 * 1024;
export const MAX_MAIN_BYTES = 4 * 1024 * 1024;
export const MAX_PANEL_BYTES = 1024 * 1024;
export const MAX_LIBRARY_FILE_BYTES = 1024 * 1024;
export const MAX_PACKAGE_BYTES = 16 * 1024 * 1024;

const topFields = new Set(['id', 'name', 'version', 'apiVersion', 'description', 'main', 'permissions', 'network', 'author', 'homepage', 'contributes']);
const contributionFields = new Set(['commands', 'exporters', 'panels', 'scriptLibraries']);
const fieldTypes = new Set(['text', 'textarea', 'number', 'checkbox', 'select', 'color']);

class ManifestError extends Error {}
function fail(message: string): never {
  throw new ManifestError(message);
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const controls = /[\u0000-\u001f\u007f-\u009f]/;

function text(value: unknown, where: string, max: number, required = true): string {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || (required && !value.trim()) || value.length > max || controls.test(value))
    fail(`${where} must be ${required ? 'a non-empty ' : ''}text of at most ${max} characters without control characters.`);
  return value as string;
}
function only(value: Record<string, unknown>, allowed: readonly string[], where: string) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`${where} has an unknown field "${key}".`);
}
function list(value: unknown, where: string, max: number): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) fail(`${where} must be a list of at most ${max} entries.`);
  return value as unknown[];
}
/** Short names for commands, exporters, panels, libraries and fields. */
function name(value: unknown, where: string): string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(value))
    fail(`${where} must be a short lowercase name such as "make-grid".`);
  return value as string;
}
function unique<T extends { id: string }>(entries: T[], where: string): T[] {
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.id)) fail(`${where} uses "${entry.id}" twice.`);
    seen.add(entry.id);
  }
  return entries;
}

export function isPluginId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 128 && value.includes('.') &&
    value.split('.').every(part => /^[a-z][a-z0-9-]*$/.test(part));
}

/** A file of a package: a relative path with plain names, never leaving the package folder. */
export function isPackagePath(path: unknown): path is string {
  if (typeof path !== 'string' || !path || path.length > 200) return false;
  const parts = path.split('/');
  return parts.length <= 8 && parts.every(part => /^[A-Za-z0-9_][A-Za-z0-9 _.-]*$/.test(part) && !part.endsWith('.') &&
    !part.endsWith(' ') && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part));
}
function packagePath(value: unknown, where: string, extensions: readonly string[]): string {
  if (!isPackagePath(value) || !extensions.some(extension => value.toLowerCase().endsWith(extension)))
    fail(`${where} must be a relative path inside the package ending in ${extensions.join(' or ')}.`);
  return value as string;
}

/** Places a plugin may connect to: secure sites, and this computer for local tools. */
export function isNetworkOrigin(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 200) return false;
  const match = /^(https|wss|http|ws):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::(\d{1,5}))?$/.exec(value);
  if (!match) return false;
  const [, scheme, host, port] = match;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535 || port.startsWith('0'))) return false;
  if (host.split('.').some(label => label.length > 63 || label.startsWith('-') || label.endsWith('-'))) return false;
  // Names below localhost are the desktop app's own addresses, such as its IPC.
  if (host.endsWith('.localhost')) return false;
  const local = host === 'localhost' || host === '127.0.0.1';
  return scheme === 'https' || scheme === 'wss' || local;
}

function field(value: unknown, where: string): PluginField {
  if (!isRecord(value)) return fail(`${where} must be an object.`);
  const type = value.type;
  if (typeof type !== 'string' || !fieldTypes.has(type)) fail(`${where}.type must be one of ${[...fieldTypes].join(', ')}.`);
  const base = { id: name(value.id, `${where}.id`), label: text(value.label, `${where}.label`, 80),
    ...(value.hint !== undefined ? { hint: text(value.hint, `${where}.hint`, 300) } : {}) };
  const number = (key: string) => {
    const entry = value[key];
    if (entry !== undefined && (typeof entry !== 'number' || !Number.isFinite(entry))) fail(`${where}.${key} must be a number.`);
    return entry as number | undefined;
  };
  const optional = <T>(key: string, read: () => T) => (value[key] === undefined ? {} : { [key]: read() });
  switch (type) {
    case 'text':
    case 'textarea': {
      only(value, ['id', 'label', 'hint', 'type', 'default', 'maxLength', ...(type === 'text' ? ['placeholder'] : [])], where);
      const maxLength = number('maxLength');
      if (maxLength !== undefined && (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > 100_000)) fail(`${where}.maxLength must be a whole number from 1 to 100000.`);
      const limit = maxLength ?? (type === 'text' ? 1000 : 100_000);
      return { ...base, type, ...optional('default', () => text(value.default, `${where}.default`, limit, false)),
        ...optional('maxLength', () => maxLength), ...optional('placeholder', () => text(value.placeholder, `${where}.placeholder`, 200, false)) } as PluginField;
    }
    case 'number': {
      only(value, ['id', 'label', 'hint', 'type', 'default', 'min', 'max', 'step'], where);
      const min = number('min'), max = number('max'), step = number('step'), initial = number('default');
      if (min !== undefined && max !== undefined && min > max) fail(`${where}.min must not be above max.`);
      if (step !== undefined && step <= 0) fail(`${where}.step must be above 0.`);
      if (initial !== undefined && ((min !== undefined && initial < min) || (max !== undefined && initial > max))) fail(`${where}.default must be within min and max.`);
      return { ...base, type, ...optional('default', () => initial), ...optional('min', () => min), ...optional('max', () => max), ...optional('step', () => step) } as PluginField;
    }
    case 'checkbox':
      only(value, ['id', 'label', 'hint', 'type', 'default'], where);
      if (value.default !== undefined && typeof value.default !== 'boolean') fail(`${where}.default must be true or false.`);
      return { ...base, type, ...optional('default', () => value.default) } as PluginField;
    case 'select': {
      only(value, ['id', 'label', 'hint', 'type', 'default', 'options'], where);
      const options = list(value.options, `${where}.options`, 64).map((option, index) => {
        const at = `${where}.options[${index}]`;
        if (!isRecord(option)) return fail(`${at} must be an object.`);
        only(option, ['value', 'label'], at);
        return { value: text(option.value, `${at}.value`, 200), label: text(option.label, `${at}.label`, 120) };
      });
      if (!options.length) fail(`${where}.options must list at least one choice.`);
      if (value.default !== undefined && !options.some(option => option.value === value.default)) fail(`${where}.default must be one of its options.`);
      return { ...base, type, options, ...optional('default', () => value.default) } as PluginField;
    }
    default:
      only(value, ['id', 'label', 'hint', 'type', 'default'], where);
      if (value.default !== undefined && (typeof value.default !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.default))) fail(`${where}.default must be a color such as #ff8800.`);
      return { ...base, type: 'color', ...optional('default', () => value.default) } as PluginField;
  }
}
export function parseFields(value: unknown, where: string, max = 32): PluginField[] {
  return unique(list(value, where, max).map((entry, index) => field(entry, `${where}[${index}]`)), where);
}

/** Read a plugin.json. Throws with a message that names the first problem. */
export function parseManifest(input: unknown): PluginManifest {
  if (!isRecord(input)) return fail('plugin.json must hold an object.');
  for (const key of Object.keys(input)) if (!topFields.has(key)) fail(`plugin.json has an unknown field "${key}".`);
  if (!isPluginId(input.id)) fail('Use a lowercase namespaced plugin ID (for example, example.my-plugin).');
  if (input.apiVersion !== PLUGIN_API_VERSION) fail(`Unsupported plugin API version ${String(input.apiVersion)}.`);
  const manifest: PluginManifest = {
    id: input.id as string,
    name: text(input.name, 'name', 128),
    version: text(input.version, 'version', 64),
    apiVersion: PLUGIN_API_VERSION,
    description: text(input.description, 'description', 1024, false),
    permissions: [],
    network: [],
    contributes: { commands: [], exporters: [], panels: [], scriptLibraries: [] },
  };
  if (input.main !== undefined) manifest.main = packagePath(input.main, 'main', ['.js']);
  const permissions = list(input.permissions, 'permissions', 8);
  for (const permission of permissions) {
    if (typeof permission !== 'string' || !(permission in permissionLabels)) fail(`Unknown permission ${JSON.stringify(permission)}.`);
    if (manifest.permissions.includes(permission as PluginPermission)) fail(`permissions lists ${permission} twice.`);
    manifest.permissions.push(permission as PluginPermission);
  }
  for (const origin of list(input.network, 'network', 8)) {
    if (!isNetworkOrigin(origin)) fail(`network entry ${JSON.stringify(origin)} must be an origin such as https://api.example.com.`);
    if (!manifest.network.includes(origin)) manifest.network.push(origin);
  }
  if (input.author !== undefined) manifest.author = text(input.author, 'author', 128);
  if (input.homepage !== undefined) {
    const homepage = text(input.homepage, 'homepage', 300);
    if (!/^https:\/\/[^\s"<>]+$/.test(homepage)) fail('homepage must be an https address.');
    manifest.homepage = homepage;
  }
  const contributes = input.contributes ?? {};
  if (!isRecord(contributes)) return fail('contributes must be an object.');
  for (const key of Object.keys(contributes)) if (!contributionFields.has(key)) fail(`contributes has an unknown field "${key}".`);
  manifest.contributes.commands = unique(list(contributes.commands, 'contributes.commands', 64).map((entry, index) => {
    const at = `contributes.commands[${index}]`;
    if (!isRecord(entry)) return fail(`${at} must be an object.`);
    only(entry, ['id', 'title', 'description'], at);
    return { id: name(entry.id, `${at}.id`), title: text(entry.title, `${at}.title`, 80),
      ...(entry.description !== undefined ? { description: text(entry.description, `${at}.description`, 500) } : {}) };
  }), 'contributes.commands');
  manifest.contributes.exporters = unique(list(contributes.exporters, 'contributes.exporters', 16).map((entry, index) => {
    const at = `contributes.exporters[${index}]`;
    if (!isRecord(entry)) return fail(`${at} must be an object.`);
    only(entry, ['id', 'title', 'description', 'options'], at);
    return { id: name(entry.id, `${at}.id`), title: text(entry.title, `${at}.title`, 80),
      ...(entry.description !== undefined ? { description: text(entry.description, `${at}.description`, 500) } : {}),
      options: parseFields(entry.options, `${at}.options`) };
  }), 'contributes.exporters');
  manifest.contributes.panels = unique(list(contributes.panels, 'contributes.panels', 8).map((entry, index) => {
    const at = `contributes.panels[${index}]`;
    if (!isRecord(entry)) return fail(`${at} must be an object.`);
    only(entry, ['id', 'title', 'html', 'width', 'height'], at);
    const size = (key: 'width' | 'height') => {
      const value = entry[key];
      if (value === undefined) return {};
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 160 || value > 1600) fail(`${at}.${key} must be a whole number of pixels from 160 to 1600.`);
      return { [key]: value as number };
    };
    return { id: name(entry.id, `${at}.id`), title: text(entry.title, `${at}.title`, 80),
      html: packagePath(entry.html, `${at}.html`, ['.html', '.htm']), ...size('width'), ...size('height') };
  }), 'contributes.panels');
  manifest.contributes.scriptLibraries = unique(list(contributes.scriptLibraries, 'contributes.scriptLibraries', 8).map((entry, index) => {
    const at = `contributes.scriptLibraries[${index}]`;
    if (!isRecord(entry)) return fail(`${at} must be an object.`);
    only(entry, ['id', 'title', 'description', 'files'], at);
    const files = list(entry.files, `${at}.files`, 64).map((file, fileIndex) => {
      const where = `${at}.files[${fileIndex}]`;
      if (!isRecord(file)) return fail(`${where} must be an object.`);
      only(file, ['from', 'to'], where);
      const to = file.to;
      if (typeof to !== 'string' || !isScriptPath('scripts/' + to)) fail(`${where}.to must be a TypeScript file below the scripts folder, such as "lib/Input.ts".`);
      return { from: packagePath(file.from, `${where}.from`, ['.ts']), to: to as string };
    });
    if (!files.length) fail(`${at}.files must list at least one file.`);
    if (new Set(files.map(file => file.to.toLowerCase())).size !== files.length) fail(`${at}.files writes one file twice.`);
    return { id: name(entry.id, `${at}.id`), title: text(entry.title, `${at}.title`, 80),
      ...(entry.description !== undefined ? { description: text(entry.description, `${at}.description`, 500) } : {}), files };
  }), 'contributes.scriptLibraries');
  if (!manifest.main && (manifest.contributes.commands.length || manifest.contributes.exporters.length))
    fail('A plugin with commands or exporters needs "main", the file with its code.');
  return manifest;
}

/** Text of a plugin's problem for the Plugins window. */
export function manifestProblem(cause: unknown): string {
  return cause instanceof ManifestError ? cause.message : `Invalid plugin.json: ${cause instanceof Error ? cause.message : String(cause)}`;
}

/** Files a package must bring along, besides plugin.json, with their size limits. */
export function packageFiles(manifest: PluginManifest): { path: string; limit: number }[] {
  const files = new Map<string, number>();
  if (manifest.main) files.set(manifest.main, MAX_MAIN_BYTES);
  for (const panel of manifest.contributes.panels) files.set(panel.html, MAX_PANEL_BYTES);
  for (const library of manifest.contributes.scriptLibraries)
    for (const file of library.files) files.set(file.from, MAX_LIBRARY_FILE_BYTES);
  return [...files].map(([path, limit]) => ({ path, limit }));
}

/**
 * What a user agrees to by enabling a plugin. A new version that asks for more is turned off
 * until the user enables it again.
 */
export function grantSignature(manifest: Pick<PluginManifest, 'permissions' | 'network'>): string {
  return JSON.stringify([[...manifest.permissions].sort(), [...manifest.network].sort()]);
}

/** The default value of each field, as the dialog starts. */
export function fieldDefaults(fields: readonly PluginField[]): Record<string, PluginFieldValue> {
  return Object.fromEntries(fields.map(entry => [entry.id, entry.type === 'checkbox' ? entry.default ?? false
    : entry.type === 'number' ? entry.default ?? entry.min ?? 0
      : entry.type === 'select' ? entry.default ?? entry.options[0].value
        : entry.type === 'color' ? entry.default ?? '#000000' : entry.default ?? '']));
}

/** Check the values a dialog gives back against its fields. Throws on the first wrong one. */
export function checkFieldValues(fields: readonly PluginField[], values: Record<string, unknown>): Record<string, PluginFieldValue> {
  const checked: Record<string, PluginFieldValue> = {};
  for (const entry of fields) {
    const value = values[entry.id];
    const wrong = () => fail(`${entry.label} has an invalid value.`);
    switch (entry.type) {
      case 'checkbox': if (typeof value !== 'boolean') wrong(); break;
      case 'number':
        if (typeof value !== 'number' || !Number.isFinite(value) || (entry.min !== undefined && value < entry.min) ||
          (entry.max !== undefined && value > entry.max)) fail(`${entry.label} must be a number${entry.min !== undefined ? ` from ${entry.min}` : ''}${entry.max !== undefined ? ` to ${entry.max}` : ''}.`);
        break;
      case 'select': if (!entry.options.some(option => option.value === value)) wrong(); break;
      case 'color': if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) wrong(); break;
      default:
        if (typeof value !== 'string' || value.length > (entry.maxLength ?? (entry.type === 'text' ? 1000 : 100_000))) wrong();
    }
    checked[entry.id] = value as PluginFieldValue;
  }
  return checked;
}

