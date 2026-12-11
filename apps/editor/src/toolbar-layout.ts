import { tools, type Tool } from '../../../packages/interaction/src';

/** How the left drawing toolbar looks: which tools it shows, in what order, and how large. */
export type ToolbarIconSize = 'small' | 'medium' | 'large';
export type ToolbarLayout = {
  /** Every tool, in toolbar order. Tools added in a later version go at the end. */
  order: Tool[];
  /** Tools left off the toolbar. Their keyboard shortcuts still choose them. */
  hidden: Tool[];
  iconSize: ToolbarIconSize;
  /** Columns of tool buttons; 0 fits as many as the toolbar's width allows. */
  columns: 0 | 1 | 2 | 3;
  /** The fill and stroke wells, No stroke and Simplify artwork under the tools. */
  showColors: boolean;
  /** The OBJ / MERGE drawing mode label at the bottom. */
  showMode: boolean;
};

export const TOOLBAR_ICON_SIZES: Record<ToolbarIconSize, { button: number; icon: number }> = {
  small: { button: 28, icon: 18 },
  medium: { button: 35, icon: 24 },
  large: { button: 44, icon: 30 },
};

export const TOOLBAR_DEFAULTS: ToolbarLayout = {
  order: tools.map(tool => tool.id),
  hidden: [],
  iconSize: 'medium',
  columns: 0,
  showColors: true,
  showMode: true,
};

const known = new Set<Tool>(tools.map(tool => tool.id));

export function normalizeToolbarLayout(value: unknown): ToolbarLayout {
  const data = value && typeof value === 'object' ? value as Partial<ToolbarLayout> : {};
  const list = (items: unknown) => Array.isArray(items)
    ? [...new Set(items.filter((id): id is Tool => known.has(id as Tool)))] : [];
  const saved = list(data.order);
  const order = [...saved, ...TOOLBAR_DEFAULTS.order.filter(id => !saved.includes(id))];
  // Selection always stays, so there is a way back from any other tool by clicking.
  const hidden = list(data.hidden).filter(id => id !== 'select');
  return {
    order,
    hidden,
    iconSize: data.iconSize === 'small' || data.iconSize === 'large' ? data.iconSize : 'medium',
    columns: data.columns === 1 || data.columns === 2 || data.columns === 3 ? data.columns : 0,
    showColors: typeof data.showColors === 'boolean' ? data.showColors : true,
    showMode: typeof data.showMode === 'boolean' ? data.showMode : true,
  };
}

/** The toolbar's buttons, in order, without hidden tools. */
export function toolbarTools(layout: ToolbarLayout) {
  const byId = new Map(tools.map(tool => [tool.id, tool]));
  return layout.order.filter(id => !layout.hidden.includes(id)).map(id => byId.get(id)!).filter(Boolean);
}

/** Moves a tool one place up (-1) or down (+1) in the toolbar order. */
export function moveToolbarTool(layout: ToolbarLayout, id: Tool, step: -1 | 1): ToolbarLayout {
  const order = [...layout.order];
  const from = order.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= order.length) return layout;
  [order[from], order[to]] = [order[to], order[from]];
  return { ...layout, order };
}

export function setToolbarToolShown(layout: ToolbarLayout, id: Tool, shown: boolean): ToolbarLayout {
  if (id === 'select') return layout;
  const hidden = layout.hidden.filter(tool => tool !== id);
  return { ...layout, hidden: shown ? hidden : [...hidden, id] };
}
