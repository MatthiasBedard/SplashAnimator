import type { Tool } from '../../../packages/interaction/src';
import { EDITOR_SHORTCUTS, type ShortcutAction } from './editor-shortcuts';
import { TOOL_PROPERTIES, TOOL_PROPERTY_DEFS, type ToolPropertyId } from './tool-properties';

/**
 * The Quick Menu is the bar above the stage. It shows a chosen few of the active tool's
 * properties (see tool-properties.ts), with the same names and controls as its property panel.
 * Preferences choose which ones each tool shows, and in what order.
 */
export type QuickMenuTool = Tool;
export type QuickMenuItem = ToolPropertyId;
/** Each tool's items in the order they show; a tool left out uses its default. */
export type QuickMenuLayout = Partial<Record<QuickMenuTool, QuickMenuItem[]>>;

export const QUICK_MENU_DEFAULTS: Record<QuickMenuTool, readonly QuickMenuItem[]> = {
  select: ['selectionLayers', 'gesture', 'snap', 'snapDistance'],
  subselect: ['snap', 'snapDistance'],
  lasso: [],
  pen: ['strokeWidth', 'snap', 'snapDistance', 'smoothAnchors', 'coveredLines'],
  text: [],
  line: ['strokeWidth', 'snap', 'snapDistance'],
  rectangle: ['strokeWidth', 'snap', 'snapDistance'],
  rounded: ['strokeWidth', 'cornerRadius', 'snap', 'snapDistance'],
  ellipse: ['strokeWidth', 'snap', 'snapDistance'],
  star: ['strokeWidth', 'starPoints', 'innerRadius', 'snap', 'snapDistance'],
  path: ['strokeWidth', 'pencilSimplify', 'pencilOptimize', 'snap', 'snapDistance'],
  brush: ['brushSize', 'brushLockSize', 'brushSimplify', 'brushOptimize'],
  shade: ['brushSize', 'recolorMode', 'recolorScope', 'recolorColor', 'recolorTolerance', 'recolorAllLayers', 'recolorShade'],
  bucket: ['bucketGap'],
  ink: ['inkScope'],
  eyedropper: [],
  eraser: ['eraserSize', 'eraserMode', 'eraserSimplify', 'eraserOptimize'],
  hand: [],
  zoom: [],
  gradient: [],
  bone: [],
};

/** The items a tool can show, by id, with the names its property panel uses. */
export function quickMenuChoices(tool: QuickMenuTool): readonly (readonly [QuickMenuItem, string])[] {
  return (TOOL_PROPERTIES[tool] as readonly ToolPropertyId[]).map(id => [id, TOOL_PROPERTY_DEFS[id].label] as const);
}

/** The items the tool shows, in order. */
export function quickMenuFor(layout: QuickMenuLayout, tool: Tool): readonly QuickMenuItem[] {
  return layout[tool] ?? QUICK_MENU_DEFAULTS[tool];
}
export const quickMenuTools = Object.keys(TOOL_PROPERTIES) as QuickMenuTool[];

/** Saved choices, keeping only known tools and each tool's own items, without repeats. */
export function normalizeQuickMenu(value: unknown): QuickMenuLayout {
  const layout: QuickMenuLayout = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return layout;
  for (const tool of quickMenuTools) {
    const list = (value as Record<string, unknown>)[tool];
    if (!Array.isArray(list)) continue;
    const known = new Set<string>(quickMenuChoices(tool).map(([id]) => id));
    layout[tool] = [...new Set(list.filter((id): id is QuickMenuItem => typeof id === 'string' && known.has(id)))];
  }
  return layout;
}

/** Show or hide one item; a newly shown item goes at the end. */
export function toggleQuickMenuItem(layout: QuickMenuLayout, tool: QuickMenuTool, item: QuickMenuItem): QuickMenuLayout {
  const current = quickMenuFor(layout, tool);
  return { ...layout, [tool]: current.includes(item) ? current.filter(id => id !== item) : [...current, item] };
}

/** Move a shown item one place earlier (-1) or later (1). */
export function moveQuickMenuItem(layout: QuickMenuLayout, tool: QuickMenuTool, item: QuickMenuItem, by: -1 | 1): QuickMenuLayout {
  const list = [...quickMenuFor(layout, tool)];
  const from = list.indexOf(item), to = from + by;
  if (from < 0 || to < 0 || to >= list.length) return layout;
  [list[from], list[to]] = [list[to], list[from]];
  return { ...layout, [tool]: list };
}

/** Back to the default items for one tool. */
export function resetQuickMenuTool(layout: QuickMenuLayout, tool: QuickMenuTool): QuickMenuLayout {
  const next = { ...layout };
  delete next[tool];
  return next;
}

/**
 * Keyboard shortcut commands can also sit in the Quick Menu as buttons, for every tool. Keyboard
 * Shortcuts preferences add them; the Quick Menu page orders them and puts them before or after
 * the tool's own items.
 */
export type QuickMenuShortcuts = {
  /** The commands, in the order their buttons show. */
  actions: ShortcutAction[];
  /** Whether the buttons come before the tool's items (or after them). */
  first: boolean;
};
export const QUICK_MENU_SHORTCUT_DEFAULTS: QuickMenuShortcuts = { actions: [], first: false };

export function normalizeQuickMenuShortcuts(value: unknown): QuickMenuShortcuts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...QUICK_MENU_SHORTCUT_DEFAULTS, actions: [] };
  const data = value as Record<string, unknown>, known = new Set<string>(EDITOR_SHORTCUTS.map(({ id }) => id));
  const actions = Array.isArray(data.actions)
    ? [...new Set(data.actions.filter((id): id is ShortcutAction => typeof id === 'string' && known.has(id)))]
    : [];
  return { actions, first: data.first === true };
}

/** Add a command's button at the end of the shortcut buttons, or take it away. */
export function toggleQuickMenuShortcut(value: QuickMenuShortcuts, action: ShortcutAction): QuickMenuShortcuts {
  const actions = value.actions.includes(action) ? value.actions.filter(id => id !== action) : [...value.actions, action];
  return { ...value, actions };
}

/** Move a shortcut button one place earlier (-1) or later (1). */
export function moveQuickMenuShortcut(value: QuickMenuShortcuts, action: ShortcutAction, by: -1 | 1): QuickMenuShortcuts {
  const actions = [...value.actions];
  const from = actions.indexOf(action), to = from + by;
  if (from < 0 || to < 0 || to >= actions.length) return value;
  [actions[from], actions[to]] = [actions[to], actions[from]];
  return { ...value, actions };
}

/** The name a shortcut button shows: its command's name in Keyboard Shortcuts. */
export function quickMenuShortcutLabel(action: ShortcutAction) {
  return EDITOR_SHORTCUTS.find(({ id }) => id === action)?.label ?? action;
}
