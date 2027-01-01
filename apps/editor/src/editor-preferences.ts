import { MAX_BLUR_RADIUS } from '../../../packages/document/src/blur';
import { BRUSH_PREVIEW_SCALES, type BrushPreviewScale } from '../../../packages/stage/src/brush-preview';
import type { WebImageQuality, WebImageSize } from './export-images';
import { normalizeToolbarLayout, TOOLBAR_DEFAULTS } from './toolbar-layout';
import { normalizeQuickMenu, normalizeQuickMenuShortcuts, QUICK_MENU_SHORTCUT_DEFAULTS, type QuickMenuLayout } from './quick-menu';

export type TouchMode = 'pan' | 'tool' | 'ignore';
export const AUTOSAVE_CHOICES = [0, 15, 60, 300] as const;
export type AutosaveSeconds = (typeof AUTOSAVE_CHOICES)[number];
export const EDITOR_PREFERENCES_CONTEXT = Symbol('editor preferences');
export const EDITOR_PREFERENCES_KEY = 'splash-editor-preferences-v1';
export const CANVAS_ZOOM_FLOOR = 0.001;
export const CANVAS_ZOOM_CEILING = 100;
export const SNAP_DISTANCE_MIN = 1;
export const SNAP_DISTANCE_MAX = 32;
export const VIEW_SETTLE_DELAY_MIN = 0;
export const VIEW_SETTLE_DELAY_MAX = 2000;
export const VIEW_CACHE_MARGIN_MIN = 0;
export const VIEW_CACHE_MARGIN_MAX = 128;
export const SELECTION_OUTLINE_CACHE_MIN = 1;
export const SELECTION_OUTLINE_CACHE_MAX = 100000;
export const IMPORT_IMAGE_SIDES = [1024, 2048, 4096, 8192] as const;
export const IMPORT_IMAGE_FILE_MIN = 1;
export const IMPORT_IMAGE_FILE_MAX = 64;
export const UNDO_HISTORY_MIB_MIN = 4;
export const UNDO_HISTORY_MIB_MAX = 512;
export const UNDO_HISTORY_STEPS_MIN = 1;
export const UNDO_HISTORY_STEPS_MAX = 1000;
/** The Android and iOS apps; their defaults suit a phone or tablet held in the hand. */
export const mobilePlatform = ['android', 'ios'].includes(String(import.meta.env?.TAURI_ENV_PLATFORM ?? ''));
export function preferenceDefaults(mobile: boolean) { return {
  pinchZoom: true,
  // On a phone or tablet one finger draws with the selected tool and two fingers pan and zoom.
  singleTouch: (mobile ? 'tool' : 'pan') as TouchMode,
  // Keeps the menus and timeline out from under the status bar and the system navigation buttons.
  avoidSystemBars: true,
  // Press and hold with a finger opens the context menu: on by default in the timeline, off on the
  // canvas, where holding still is part of drawing.
  longPressTimeline: true,
  longPressCanvas: false,
  wheelZoom: true,
  minCanvasZoom: 0.05,
  maxCanvasZoom: 20,
  maxBlur: 100,
  rulersVisible: true,
  guidesVisible: true,
  snapObjects: false,
  snapGrid: false,
  snapGuides: true,
  // Screen pixels, so snapping feels the same at every zoom.
  snapDistance: 6,
  pressureSize: true,
  pressureOpacity: 'off' as 'off' | 'initial' | 'continuous',
  contactOpacityMinimum: 10,
  contactOpacityResponse: 1,
  minimumSize: 0.1,
  brushResponse: 1,
  tiltNib: false,
  twistNib: false,
  brushScreenSize: false,
  brushSize: 24,
  stabilization: 0,
  brushSmoothing: 50,
  brushOptimize: true,
  pencilSmoothing: 50,
  pencilOptimize: true,
  /** The Eraser's Simplify (%) and Optimize, as for the Brush: smoother cut edges with fewer points. */
  eraserSmoothing: 50,
  eraserOptimize: true,
  /** The items each tool shows in the Quick Menu, in order; a tool left out shows its defaults. */
  quickMenu: {} as QuickMenuLayout,
  /** Keyboard shortcut commands shown as Quick Menu buttons for every tool. */
  quickMenuShortcuts: QUICK_MENU_SHORTCUT_DEFAULTS,
  /** The Quick Menu grows taller to show every item, instead of scrolling sideways. */
  quickMenuWrap: false,
  /** The left toolbar's tools, order, icon size and extra controls. */
  toolbar: TOOLBAR_DEFAULTS,
  /** Show the stroke's size and nib as the canvas cursor. */
  brushSizeCursor: false,
  /** The Eyedropper and the color picker's sampler show an enlarged view of the pixels at the pointer. */
  samplerZoom: true,
  /** The Clipboard tool's icon beside Export: copy a marked area of the drawing as a picture. */
  clipboardTool: true,
  closeColorSelectorOnPick: false,
  pencilSizeCursor: false,
  // New paint in Merge Drawing removes the parts of earlier lines it covers.
  removeCoveredStrokes: true,
  // The Selection tool's layer scope and drag gesture stay as last chosen.
  selectionLayers: 'active' as 'active' | 'visible',
  selectionGesture: 'box' as 'box' | 'lasso' | 'polygon',
  // Moving artwork on an in-between frame adds a keyframe at the playhead ('key'),
  // or edits the keyframe that frame shows ('source'). Inside a tween a move
  // always adds a keyframe.
  heldFrameMove: 'key' as 'key' | 'source',
  // Selecting a single keyframe in the timeline also selects the artwork on it.
  selectAllOnKeyframe: false,
  // Seconds between recovery snapshots of a project with a folder; 0 turns autosave off.
  autosaveSeconds: 15 as AutosaveSeconds,
  // Pan and zoom show the stage image already drawn, shifted or scaled, and draw the view
  // exactly once it rests for viewSettleDelay milliseconds.
  viewCache: true,
  viewSettleDelay: 150,
  // Megapixels drawn around the view so a pan can reuse them.
  viewCacheMargin: 24,
  // The Brush's live paint is drawn at this share of the screen's resolution per side; the finished paint is exact.
  brushPreviewScale: 1 as BrushPreviewScale,
  // From this many selected items, their outlines are drawn once and reused while the view moves.
  selectionOutlineCacheFrom: 64,
  // Imported images larger than this many pixels on a side are scaled down to it.
  importImageSide: 4096,
  // Imported files up to this many MiB are kept as they are; larger ones are re-encoded smaller.
  importImageFileMiB: 64,
  // Memory for Undo and Redo steps of each open document.
  undoHistoryMiB: 16,
  undoHistorySteps: 100,
  // The HTML export's image size and compression, as last chosen.
  webImageSize: 'original' as WebImageSize,
  webImageQuality: 'original' as WebImageQuality,
  // HTML export writes data/local-media.js so index.html also plays when opened from disk.
  webPlayFromDisk: true,
  // HTML export stores plain artwork tweens once and the page rebuilds their frames on load.
  webCompactTweens: false,
  // Saved preferences without this marker were written while the default was off for a while;
  // they drop that value once.
  paintCoversLines: true as const,
  // Saved preferences without this marker were written while one finger panned on mobile too;
  // they take the mobile one-finger default once.
  mobileTouchDefaults: true as const,
}; }
export type EditorPreferences = ReturnType<typeof preferenceDefaults>;
export const editorPreferenceDefaults: EditorPreferences = preferenceDefaults(mobilePlatform);

export function normalizeEditorPreferences(value: unknown, defaults: EditorPreferences = editorPreferenceDefaults): EditorPreferences {
  const data = value && typeof value === 'object' ? value as Partial<EditorPreferences> : {};
  const enabled = (key: keyof EditorPreferences) =>
    typeof data[key] === 'boolean' ? data[key] as boolean : defaults[key] as boolean;
  const number = (key: keyof EditorPreferences, min: number, max: number) => {
    const current = data[key];
    return typeof current === 'number' && Number.isFinite(current) && current >= min && current <= max
      ? current : defaults[key] as number;
  };
  const minCanvasZoom = number('minCanvasZoom', CANVAS_ZOOM_FLOOR, CANVAS_ZOOM_CEILING);
  const maxCanvasZoom = number('maxCanvasZoom', CANVAS_ZOOM_FLOOR, CANVAS_ZOOM_CEILING);
  const validZoomRange = minCanvasZoom <= maxCanvasZoom;
  return {
    pinchZoom: enabled('pinchZoom'),
    singleTouch: data.singleTouch === 'pan' || data.singleTouch === 'tool' || data.singleTouch === 'ignore'
      ? data.singleTouch : defaults.singleTouch,
    avoidSystemBars: enabled('avoidSystemBars'),
    longPressTimeline: enabled('longPressTimeline'), longPressCanvas: enabled('longPressCanvas'),
    wheelZoom: enabled('wheelZoom'), rulersVisible: enabled('rulersVisible'), guidesVisible: enabled('guidesVisible'),
    minCanvasZoom: validZoomRange ? minCanvasZoom : defaults.minCanvasZoom,
    maxCanvasZoom: validZoomRange ? maxCanvasZoom : defaults.maxCanvasZoom,
    maxBlur: Math.round(number('maxBlur', 1, MAX_BLUR_RADIUS)),
    snapObjects: enabled('snapObjects'), snapGrid: enabled('snapGrid'), snapGuides: enabled('snapGuides'),
    snapDistance: Math.round(number('snapDistance', SNAP_DISTANCE_MIN, SNAP_DISTANCE_MAX)),
    pressureSize: enabled('pressureSize'),
    pressureOpacity: data.pressureOpacity === 'initial' || data.pressureOpacity === 'continuous' ? data.pressureOpacity : 'off',
    contactOpacityMinimum: number('contactOpacityMinimum', 0, 100),
    contactOpacityResponse: number('contactOpacityResponse', 0.25, 4),
    minimumSize: number('minimumSize', 0.01, 1),
    brushResponse: number('brushResponse', 0.25, 4), tiltNib: enabled('tiltNib'), twistNib: enabled('twistNib'),
    brushScreenSize: enabled('brushScreenSize'), brushSize: number('brushSize', 1, 200),
    stabilization: number('stabilization', 0, 100), brushSmoothing: number('brushSmoothing', 0, 200),
    brushOptimize: enabled('brushOptimize'), pencilSmoothing: number('pencilSmoothing', 0, 200),
    pencilOptimize: enabled('pencilOptimize'),
    eraserSmoothing: number('eraserSmoothing', 0, 200), eraserOptimize: enabled('eraserOptimize'),
    samplerZoom: enabled('samplerZoom'),
    clipboardTool: enabled('clipboardTool'),
    closeColorSelectorOnPick: enabled('closeColorSelectorOnPick'),
    brushSizeCursor: enabled('brushSizeCursor'), pencilSizeCursor: enabled('pencilSizeCursor'), removeCoveredStrokes: enabled('removeCoveredStrokes'),
    selectionLayers: data.selectionLayers === 'visible' ? 'visible' : 'active',
    selectionGesture: data.selectionGesture === 'lasso' || data.selectionGesture === 'polygon' ? data.selectionGesture : 'box',
    heldFrameMove: data.heldFrameMove === 'source' ? 'source' : 'key',
    selectAllOnKeyframe: enabled('selectAllOnKeyframe'),
    autosaveSeconds: (AUTOSAVE_CHOICES as readonly unknown[]).includes(data.autosaveSeconds)
      ? data.autosaveSeconds as AutosaveSeconds : defaults.autosaveSeconds,
    viewCache: enabled('viewCache'),
    viewSettleDelay: Math.round(number('viewSettleDelay', VIEW_SETTLE_DELAY_MIN, VIEW_SETTLE_DELAY_MAX)),
    viewCacheMargin: Math.round(number('viewCacheMargin', VIEW_CACHE_MARGIN_MIN, VIEW_CACHE_MARGIN_MAX)),
    brushPreviewScale: (BRUSH_PREVIEW_SCALES as readonly unknown[]).includes(data.brushPreviewScale)
      ? data.brushPreviewScale as BrushPreviewScale : defaults.brushPreviewScale,
    selectionOutlineCacheFrom: Math.round(number('selectionOutlineCacheFrom', SELECTION_OUTLINE_CACHE_MIN, SELECTION_OUTLINE_CACHE_MAX)),
    importImageSide: (IMPORT_IMAGE_SIDES as readonly unknown[]).includes(data.importImageSide) ? data.importImageSide as number : defaults.importImageSide,
    importImageFileMiB: Math.round(number('importImageFileMiB', IMPORT_IMAGE_FILE_MIN, IMPORT_IMAGE_FILE_MAX)),
    undoHistoryMiB: Math.round(number('undoHistoryMiB', UNDO_HISTORY_MIB_MIN, UNDO_HISTORY_MIB_MAX)),
    undoHistorySteps: Math.round(number('undoHistorySteps', UNDO_HISTORY_STEPS_MIN, UNDO_HISTORY_STEPS_MAX)),
    webImageSize: (['original', '4096', '2048', '1024'] as unknown[]).includes(data.webImageSize) ? data.webImageSize! : defaults.webImageSize,
    webImageQuality: (['original', 'high', 'medium', 'low'] as unknown[]).includes(data.webImageQuality) ? data.webImageQuality! : defaults.webImageQuality,
    webPlayFromDisk: enabled('webPlayFromDisk'),
    webCompactTweens: enabled('webCompactTweens'),
    quickMenu: normalizeQuickMenu(data.quickMenu),
    quickMenuShortcuts: normalizeQuickMenuShortcuts(data.quickMenuShortcuts),
    quickMenuWrap: enabled('quickMenuWrap'),
    toolbar: normalizeToolbarLayout(data.toolbar),
    paintCoversLines: true,
    mobileTouchDefaults: true,
  };
}

export function loadEditorPreferences(): EditorPreferences {
  try { return savedEditorPreferences(JSON.parse(localStorage.getItem(EDITOR_PREFERENCES_KEY) ?? 'null')); }
  catch { return { ...editorPreferenceDefaults }; }
}

/** Reads stored preferences, dropping values that were saved under an older default. */
export function savedEditorPreferences(saved: unknown, mobile = mobilePlatform): EditorPreferences {
  if (saved && typeof saved === 'object') {
    const data = saved as Record<string, unknown>;
    if (data.paintCoversLines !== true) delete data.removeCoveredStrokes;
    if (mobile && data.mobileTouchDefaults !== true) delete data.singleTouch;
  }
  return normalizeEditorPreferences(saved, preferenceDefaults(mobile));
}
