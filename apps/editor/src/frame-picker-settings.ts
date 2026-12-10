import type { FramePickerCell, FramePickerFilter } from './frame-picker-cache';

/** Animate's looping choices for a graphic instance. */
export type FramePickerAction = 'loop' | 'once' | 'single';
export type FramePickerSettings = {
  filter: FramePickerFilter;
  /** Thumbnail width and height in CSS pixels. */
  size: number;
  action: FramePickerAction;
  createKeyframe: boolean;
};
export const FRAME_PICKER_MIN_SIZE = 40, FRAME_PICKER_MAX_SIZE = 240;
const STORAGE = 'splash-frame-picker';

export function loadFramePickerSettings(): FramePickerSettings {
  const fallback: FramePickerSettings = { filter: 'all', size: 96, action: 'single', createKeyframe: true };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? '{}') as Partial<FramePickerSettings>;
    return {
      filter: saved.filter === 'keyframes' || saved.filter === 'labels' ? saved.filter : fallback.filter,
      size: typeof saved.size === 'number' && saved.size >= FRAME_PICKER_MIN_SIZE && saved.size <= FRAME_PICKER_MAX_SIZE ? saved.size : fallback.size,
      action: saved.action === 'loop' || saved.action === 'once' ? saved.action : fallback.action,
      createKeyframe: saved.createKeyframe !== false,
    };
  } catch {
    return fallback;
  }
}

export function saveFramePickerSettings(settings: FramePickerSettings) {
  try { localStorage.setItem(STORAGE, JSON.stringify(settings)); } catch { /* Private mode: keep them for this visit. */ }
}

export function visibleCells(cells: FramePickerCell[], filter: FramePickerFilter) {
  return filter === 'all' ? cells : cells.filter((cell) => filter === 'keyframes' ? cell.keyframe : cell.label !== undefined);
}
