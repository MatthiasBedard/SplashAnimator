import type { Tool } from '../../../packages/interaction/src';

/**
 * The Quick Menu is the bar above the stage. It shows a chosen few of the active tool's
 * properties, the same settings its property panel edits. Preferences choose which ones each
 * tool shows, and in what order.
 */
export const QUICK_MENU_ITEMS = {
  select: [
    ['selectionLayers', 'Selection layers'], ['gesture', 'Gesture'], ['snap', 'Snap'], ['snapDistance', 'Snap distance'],
  ],
  subselect: [['apply', 'Apply edits'], ['snap', 'Snap'], ['snapDistance', 'Snap distance']],
  lasso: [['lassoMode', 'Mode'], ['selectionMode', 'Selection']],
  pen: [
    ['lineSize', 'Line size'], ['snap', 'Snap'], ['snapDistance', 'Snap distance'],
    ['smoothAnchors', 'Smooth anchors on finish'], ['coveredLines', 'Remove covered lines'],
  ],
  text: [['textSize', 'Size'], ['textBold', 'Bold'], ['textItalic', 'Italic'], ['textAlign', 'Align']],
  line: [['lineSize', 'Line size'], ['snap', 'Snap'], ['snapDistance', 'Snap distance']],
  rectangle: [['lineSize', 'Line size'], ['snap', 'Snap'], ['snapDistance', 'Snap distance'], ['coveredLines', 'Remove covered lines']],
  rounded: [
    ['lineSize', 'Line size'], ['cornerRadius', 'Corner radius'], ['snap', 'Snap'], ['snapDistance', 'Snap distance'],
    ['coveredLines', 'Remove covered lines'],
  ],
  ellipse: [['lineSize', 'Line size'], ['snap', 'Snap'], ['snapDistance', 'Snap distance'], ['coveredLines', 'Remove covered lines']],
  star: [
    ['lineSize', 'Line size'], ['starPoints', 'Points'], ['innerRadius', 'Inner radius'], ['snap', 'Snap'],
    ['snapDistance', 'Snap distance'], ['coveredLines', 'Remove covered lines'],
  ],
  path: [
    ['lineSize', 'Line size'], ['pencilMode', 'Mode'], ['simplify', 'Simplify'], ['optimize', 'Optimize'], ['snap', 'Snap'],
    ['snapDistance', 'Snap distance'], ['objectDrawing', 'Object drawing'],
  ],
  brush: [
    ['brushSize', 'Size'], ['lockSize', 'Lock size to canvas'], ['simplify', 'Simplify'], ['optimize', 'Optimize'],
    ['paintMode', 'Paint mode'], ['objectDrawing', 'Separate brush objects'], ['coveredLines', 'Remove covered lines'],
    ['stabilizer', 'Stabilizer distance'],
  ],
  bucket: [['closeGaps', 'Close gaps up to'], ['lockFill', 'Lock fill']],
  ink: [['inkScope', 'Paint'], ['lineSize', 'Line size']],
  eyedropper: [['eyedropperSource', 'Source'], ['keepSampling', 'Keep sampling']],
  eraser: [['eraserSize', 'Size'], ['eraserMode', 'Mode'], ['simplify', 'Simplify'], ['optimize', 'Optimize'], ['selectedOnly', 'Selected only']],
  hand: [['fit', 'Fit stage']],
  zoom: [['zoomLevel', 'Zoom'], ['fit', 'Fit stage']],
  gradient: [],
} as const satisfies Record<Tool, readonly (readonly [string, string])[]>;

export type QuickMenuTool = keyof typeof QUICK_MENU_ITEMS;
export type QuickMenuItem = (typeof QUICK_MENU_ITEMS)[QuickMenuTool][number][0];
/** Each tool's items in the order they show; a tool left out uses its default. */
export type QuickMenuLayout = Partial<Record<QuickMenuTool, QuickMenuItem[]>>;

export const QUICK_MENU_DEFAULTS: Record<QuickMenuTool, readonly QuickMenuItem[]> = {
  select: ['selectionLayers', 'gesture', 'snap', 'snapDistance'],
  subselect: ['snap', 'snapDistance'],
  lasso: [],
  pen: ['lineSize', 'snap', 'snapDistance', 'smoothAnchors', 'coveredLines'],
  text: [],
  line: ['lineSize', 'snap', 'snapDistance'],
  rectangle: ['lineSize', 'snap', 'snapDistance'],
  rounded: ['lineSize', 'cornerRadius', 'snap', 'snapDistance'],
  ellipse: ['lineSize', 'snap', 'snapDistance'],
  star: ['lineSize', 'starPoints', 'innerRadius', 'snap', 'snapDistance'],
  path: ['lineSize', 'simplify', 'optimize', 'snap', 'snapDistance'],
  brush: ['brushSize', 'lockSize', 'simplify', 'optimize'],
  bucket: ['closeGaps'],
  ink: ['inkScope'],
  eyedropper: [],
  eraser: ['eraserSize', 'eraserMode', 'simplify', 'optimize'],
  hand: [],
  zoom: [],
  gradient: [],
};

export const quickMenuTools = Object.keys(QUICK_MENU_ITEMS) as QuickMenuTool[];

/** The items a tool can show, by id. */
export function quickMenuChoices(tool: QuickMenuTool): readonly (readonly [QuickMenuItem, string])[] {
  return QUICK_MENU_ITEMS[tool] as readonly (readonly [QuickMenuItem, string])[];
}

/** The items the tool shows, in order. */
export function quickMenuFor(layout: QuickMenuLayout, tool: Tool): readonly QuickMenuItem[] {
  return layout[tool] ?? QUICK_MENU_DEFAULTS[tool];
}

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
