import { tools, type Tool } from '../../../packages/interaction/src';
import type { PropertyDef } from './properties/property-types';

/**
 * The items each drawing tool offers: settings, action buttons and a few readouts. A tool's property
 * panel and its Quick Menu are both built from these lists, so an item has one name, one control
 * and one set of limits wherever it shows.
 */
type Grouped = {
  /** Items with the same group sit under one heading in the property panel. */
  group?: string;
};
/** A button that does something now, such as closing a path. */
export type ToolActionDef = { type: 'action'; label: string; tooltip?: string; ariaLabel?: string; disabled?: boolean; danger?: boolean };
/** A read-only value, such as how many anchors are selected. */
export type ToolReadoutDef = { type: 'readout'; label: string; tooltip?: string; ariaLabel?: string; disabled?: boolean };
/** A control with its own layout, such as the font picker. */
export type ToolCustomDef = { type: 'custom'; label: string; tooltip?: string; ariaLabel?: string; disabled?: boolean };
export type ToolPropertyDef = (PropertyDef | ToolActionDef | ToolReadoutDef | ToolCustomDef) & Grouped;

// The same limits as the Snap distance preference (editor-preferences.ts, which imports this file).
const SNAP_DISTANCE_MIN = 1, SNAP_DISTANCE_MAX = 32;
const snapping = 'Snapping';
const smoothing = 'Smoothing';
const pressure = 'Pen pressure and tilt';
const region = 'Paint region';
const shades = 'Shades';

export const TOOL_PROPERTY_DEFS = {
  strokeWidth: {
    type: 'number', label: 'Stroke width', ariaLabel: 'Drawing stroke width', unit: 'px', min: 0, max: 200, live: true,
    tooltip: 'Width of the lines and outlines this tool draws, in pixels. 0 draws no outline.',
  },
  coveredLines: {
    type: 'bool', label: 'Remove covered lines', ariaLabel: 'Cut lines covered by new paint',
    tooltip: 'In Merge Drawing, new solid fills and Normal Brush paint remove the portions of earlier lines they cover.',
  },
  snap: {
    type: 'bool', label: 'Snap to artwork', ariaLabel: 'Snap to artwork while drawing', group: snapping,
    tooltip: 'Snap points to existing anchors, crossings and lines while drawing, editing anchors or moving a selection. This is the same setting as Snap to objects. Hold Alt to bypass.',
  },
  snapDistance: {
    type: 'int', label: 'Snap distance', ariaLabel: 'Snapping distance', unit: 'px', min: SNAP_DISTANCE_MIN, max: SNAP_DISTANCE_MAX,
    group: snapping, live: true,
    tooltip: 'How close the pointer must be, in screen pixels, before a point snaps. Shared by every snapping tool.',
  },
  selectionLayers: {
    type: 'choice', label: 'Selection layers', ariaLabel: 'Layers to select from',
    tooltip: 'Select current exposures on the active layer or visible unlocked layers. Masks and tween artwork retain their existing editors.',
    options: [{ value: 'active', label: 'Active layer' }, { value: 'visible', label: 'Visible unlocked layers' }],
  },
  gesture: {
    type: 'choice', label: 'Gesture', ariaLabel: 'Selection drag gesture',
    tooltip: 'Drag from empty space to select, or for Polygon click corners from empty space and finish on the first corner, with a double-click or with Enter. Press on artwork to select and move it.',
    options: [{ value: 'box', label: 'Marquee' }, { value: 'lasso', label: 'Lasso' }, { value: 'polygon', label: 'Polygon' }],
  },
  insertPosition: {
    type: 'int', label: 'Segment position', ariaLabel: 'Anchor insertion position', unit: '%', min: 1, max: 99, default: 50, live: true,
    tooltip: 'Where Insert anchor places the new anchor along the next segment, in percent.',
  },
  lassoMode: {
    type: 'choice', label: 'Mode', ariaLabel: 'Lasso mode',
    tooltip: 'Polygon: click vertices, then Enter or the first vertex to finish. Backspace removes the last vertex; Escape cancels.',
    options: [{ value: 'freehand', label: 'Freehand' }, { value: 'polygon', label: 'Polygon' }],
  },
  lassoSelection: {
    type: 'choice', label: 'Selection', ariaLabel: 'Lasso selection mode',
    tooltip: 'Contains whole transformed boxes, expanding groups. At the first point: Shift adds, Alt subtracts, Shift+Alt intersects.',
    options: [{ value: 'replace', label: 'Replace' }, { value: 'add', label: 'Add' }, { value: 'subtract', label: 'Subtract' }, { value: 'intersect', label: 'Intersect' }],
  },
  smoothAnchors: {
    type: 'bool', label: 'Smooth anchors on finish', ariaLabel: 'Pen smooths anchors on finish',
    tooltip: 'Rebuild curve handles while keeping anchor positions. Turn off to preserve manual handles.',
  },
  textSize: {
    type: 'number', label: 'Size', ariaLabel: 'Text size', unit: 'px', min: 1, max: 1000, default: 32, live: true,
    tooltip: 'Font size in pixels, of the selected text or else of new text.',
  },
  textBold: { type: 'bool', label: 'Bold', ariaLabel: 'Text bold', tooltip: 'Bold for the selected text, or else for new text.' },
  textItalic: { type: 'bool', label: 'Italic', ariaLabel: 'Text italic', tooltip: 'Italic for the selected text, or else for new text.' },
  textAlign: {
    type: 'choice', label: 'Align', ariaLabel: 'Text alignment', tooltip: 'How lines of the selected text, or else of new text, line up.',
    options: [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }, { value: 'justify', label: 'Justify' }],
  },
  cornerRadius: {
    type: 'number', label: 'Corner radius', ariaLabel: 'Corner radius', unit: 'px', min: 0, max: 1000, default: 20, live: true,
    tooltip: 'Roundness of new rectangle corners, in pixels. 0 draws square corners.',
  },
  starPoints: {
    type: 'int', label: 'Points', ariaLabel: 'Star points', min: 3, max: 32, default: 5, live: true,
    tooltip: 'Number of points on a new star, or sides on a new polygon.',
  },
  innerRadius: {
    type: 'choice', label: 'Inner radius', ariaLabel: 'Star inner radius',
    tooltip: "Depth of the star's inner points as a share of its size. Polygon draws flat sides with no inner points.",
    options: [{ value: 0.25, label: '25%' }, { value: 0.45, label: '45%' }, { value: 0.7, label: '70%' }, { value: 1, label: 'Polygon' }],
  },
  pencilMode: {
    type: 'choice', label: 'Mode', ariaLabel: 'Pencil mode in Properties',
    tooltip: 'Ink keeps the line as drawn. Simplify smooths it into curves. Straight line draws straight segments.',
    options: [{ value: 'ink', label: 'Off (Ink)' }, { value: 'smooth', label: 'Simplify' }, { value: 'straight', label: 'Straight line' }],
  },
  pencilSimplify: {
    type: 'int', label: 'Simplify', ariaLabel: 'Pencil finish simplify', unit: '%', min: 0, max: 200, live: true,
    tooltip: 'How much a Simplify line is smoothed and reduced to fewer points. 0 keeps every point.',
  },
  pencilOptimize: {
    type: 'bool', label: 'Optimize', ariaLabel: 'Pencil optimize in Properties',
    tooltip: 'Fit the finished line with smooth curves, so it has far fewer points to edit.',
  },
  pencilObjects: {
    type: 'bool', label: 'Object drawing', ariaLabel: 'Pencil object drawing',
    tooltip: 'Keep each new Pencil stroke as a separate object instead of merging it with earlier artwork.',
  },
  brushSize: {
    type: 'int', label: 'Size', ariaLabel: 'Brush size', unit: 'px', min: 1, max: 200, live: true,
    tooltip: 'Width of the brush. Use [ and ] to change it. Document width is limited to 200 pixels.',
  },
  brushLockSize: {
    type: 'bool', label: 'Lock size to canvas', ariaLabel: 'Brush lock size to canvas in Properties',
    tooltip: 'Keep the same brush width in canvas pixels at every zoom, so zooming in makes the brush appear larger. Turn off to keep the brush the same size on screen.',
  },
  brushPaintMode: {
    type: 'choice', label: 'Paint mode', ariaLabel: 'Brush paint mode',
    tooltip: 'Constrained modes preserve outlines and create editable filled contours when released. Selected fills needs a selection. Inside stays in the starting fill, or avoids existing fills when started in empty space.',
    options: [{ value: 'normal', label: 'Normal' }, { value: 'behind', label: 'Behind artwork' }, { value: 'fills', label: 'Fills and empty space' }, { value: 'selection', label: 'Selected fills' }, { value: 'inside', label: 'Inside starting fill' }],
  },
  recolorMode: {
    type: 'choice', label: 'Mode', ariaLabel: 'Replace and shade mode',
    tooltip: 'Replace color paints the fill color over existing fills. Shade makes the fills it paints over darker or lighter.',
    options: [{ value: 'replace', label: 'Replace color' }, { value: 'shade', label: 'Shade' }],
  },
  recolorScope: {
    type: 'choice', label: 'Paint over', ariaLabel: 'Colors to paint over',
    tooltip: 'Paint over every solid fill, or only over fills of one color. Alt-click a fill on the stage to choose its color.',
    options: [{ value: 'all', label: 'All colors' }, { value: 'color', label: 'Selected color' }],
  },
  recolorColor: {
    type: 'custom', label: 'Selected color',
    tooltip: 'The color this brush paints over. Alt-click a fill on the stage to choose its color.',
  },
  recolorTolerance: {
    type: 'int', label: 'Tolerance', ariaLabel: 'Selected color tolerance', min: 0, max: 100, default: 0, live: true,
    tooltip: '0 paints only over the selected color. Higher values also paint over colors close to it.',
  },
  recolorAllLayers: {
    type: 'bool', label: 'Sample all layers', ariaLabel: 'Sample all layers',
    tooltip: 'Also paint over the fills of the visible layers under this one. The new paint goes on this layer, cut along those fills, so shading and replaced colors can be kept on a layer of their own.',
  },
  recolorRange: {
    type: 'int', label: 'Range', ariaLabel: 'Shade range', min: 1, max: 10, default: 3, group: shades, live: true,
    tooltip: 'How many darker and how many lighter shades there are to choose from.',
  },
  recolorStep: {
    type: 'int', label: 'Step', ariaLabel: 'Shade step', unit: '%', min: 1, max: 50, default: 10, group: shades, live: true,
    tooltip: 'How much darker or lighter each shade is than the one before it.',
  },
  recolorShade: {
    type: 'custom', label: 'Shade', group: shades,
    tooltip: 'The shade to paint, from darkest to lightest. The small swatch in the middle is the unchanged color.',
  },
  brushObjects: {
    type: 'bool', label: 'Separate brush objects',
    tooltip: 'By default strokes merge into fill shapes and join overlapping fills; use Subselection (A) to edit outline points. Separate objects keep pressure samples and object transforms.',
  },
  brushStabilizer: {
    type: 'int', label: 'Stabilizer distance', ariaLabel: 'Brush stabilizer distance', min: 0, max: 100, group: smoothing, live: true,
    tooltip: 'How far the stroke trails behind the pointer, in stage units. Higher values give steadier lines. 0 turns it off.',
  },
  brushSimplify: {
    type: 'int', label: 'Simplify', ariaLabel: 'Brush finish simplify', unit: '%', min: 0, max: 200, group: smoothing, live: true,
    tooltip: "How much the finished stroke's outline is smoothed and reduced to fewer points. 0 keeps every point.",
  },
  brushOptimize: {
    type: 'bool', label: 'Optimize', ariaLabel: 'Brush optimize in Properties', group: smoothing,
    tooltip: 'Fit the finished stroke with smooth curves, so it has far fewer points to edit.',
  },
  pressureSize: {
    type: 'bool', label: 'Pressure controls size', group: pressure,
    tooltip: 'Press harder for a wider stroke, or a wider cut with the Eraser. A mouse and a finger always work at full size. The Brush and the Eraser share the pen pressure settings.',
  },
  minimumSize: {
    type: 'int', label: 'Minimum size', ariaLabel: 'Minimum brush size', unit: '%', min: 1, max: 100, default: 10, group: pressure, live: true,
    tooltip: 'Width of the lightest touch, as a share of the size. 100 turns pressure off.',
  },
  pressureResponse: {
    type: 'number', label: 'Response', ariaLabel: 'New brush pressure response', min: 0.25, max: 4, step: 0.25, default: 1,
    group: pressure, live: true,
    tooltip: '1 is linear. Lower values make light pressure wider; higher values need firmer pressure.',
  },
  tiltNib: {
    type: 'bool', label: 'Tilt controls nib', group: pressure,
    tooltip: 'Tilting the pen flattens and turns the nib, like a real brush or marker.',
  },
  twistNib: {
    type: 'bool', label: 'Twist rotates nib', group: pressure,
    tooltip: 'Rotating the pen in your hand turns the nib. Needs a pen that reports twist.',
  },
  nib: {
    type: 'choice', label: 'Nib', ariaLabel: 'Brush nib', group: pressure,
    tooltip: 'Round paints an even line. Calligraphy uses a flat nib, so the width changes with direction.',
    options: [{ value: 1, label: 'Round' }, { value: 0.3, label: 'Calligraphy' }],
  },
  nibAngle: {
    type: 'int', label: 'Nib angle', unit: '°', min: -180, max: 180, default: 0, group: pressure, live: true,
    tooltip: 'Angle of the calligraphy nib, in degrees.',
  },
  bucketGap: {
    type: 'int', label: 'Close gaps up to', ariaLabel: 'Bucket gap tolerance', min: 0, max: 40, default: 0, live: true,
    tooltip: 'Stage units. Zero requires closed outlines. Nearby open endpoints can be bridged for the fill without changing strokes. Uses this layer and group.',
  },
  lockFill: {
    type: 'bool', label: 'Lock fill',
    tooltip: 'With a gradient fill, spread one gradient across the stage instead of fitting it to each fill.',
  },
  inkScope: {
    type: 'choice', label: 'Paint', ariaLabel: 'Ink bottle scope',
    tooltip: 'Choose a whole object, contour, edge or touching network. Edge edits use existing anchors; grouped artwork stays protected.',
    options: [{ value: 'object', label: 'Whole object' }, { value: 'contour', label: 'One compound contour' }, { value: 'edge', label: 'One edge' }, { value: 'network', label: 'Connected contours' }],
  },
  eyedropperSource: {
    type: 'choice', label: 'Source', ariaLabel: 'Eyedropper source',
    tooltip: 'Stored paint copies the fill or stroke you click. Rendered artwork samples the visible composite into Drawing fill, including gradients, opacity and the stage background. Alt-click temporarily samples rendered artwork.',
    options: [{ value: 'stored', label: 'Stored fill or stroke' }, { value: 'object', label: 'Whole object style' }, { value: 'rendered', label: 'Rendered artwork' }],
  },
  keepSampling: { type: 'bool', label: 'Keep sampling', tooltip: 'Stay on the Eyedropper after sampling stored paint' },
  eraserSize: {
    type: 'int', label: 'Size', ariaLabel: 'Eraser diameter', unit: 'px', min: 2, max: 200, default: 24, live: true,
    tooltip: 'Size of the eraser in pixels. Use [ and ] to change it.',
  },
  eraserMode: {
    type: 'choice', label: 'Mode', ariaLabel: 'Eraser mode',
    tooltip: 'Vector modes cut fill and stroke outlines when you release the pointer. Inside starting fill affects only the fill under the first contact. Text is handled by Whole objects. Enter a group to erase its members.',
    options: [{ value: 'all', label: 'All vector paint' }, { value: 'fills', label: 'Fills only' }, { value: 'strokes', label: 'Stroke segments' }, { value: 'inside', label: 'Inside starting fill' }, { value: 'objects', label: 'Whole objects' }],
  },
  eraserSelectedOnly: {
    type: 'bool', label: 'Selected only', ariaLabel: 'Erase selected only', tooltip: 'Protects unselected artwork; select objects first.',
  },
  eraserSimplify: {
    type: 'int', label: 'Simplify', ariaLabel: 'Eraser simplify', unit: '%', min: 0, max: 200, default: 50, live: true,
    tooltip: "How much the eraser's path is smoothed before it cuts, as with the Brush. 0 follows every point of the drag.",
  },
  eraserOptimize: {
    type: 'bool', label: 'Optimize', ariaLabel: 'Eraser optimize',
    tooltip: "Fit the eraser's outline with smooth curves, so cut edges are curves with few points instead of many short lines.",
  },
  zoom: {
    type: 'choice', label: 'Zoom', ariaLabel: 'View zoom in Properties', tooltip: 'How large the stage is shown.', options: [],
  },
  fitStage: { type: 'action', label: 'Fit stage in view', tooltip: 'Show the whole stage.' },
  selectAll: { type: 'action', label: 'Select all', tooltip: 'Select all artwork on the active layer, or on every visible layer when Selection layers is Visible unlocked layers.' },
  clearSelection: { type: 'action', label: 'Clear selection', tooltip: 'Clear the selection (Escape).' },
  finishPolygon: { type: 'action', label: 'Finish polygon', tooltip: 'Finish the polygon selection (Enter).' },
  cancelPolygon: { type: 'action', label: 'Cancel polygon', tooltip: 'Discard the polygon corners without selecting (Escape).' },
  selectionCount: { type: 'readout', label: 'Selection count', tooltip: 'How much is selected.' },
  anchorCount: { type: 'readout', label: 'Selected anchors', tooltip: 'How many anchors are selected.' },
  toggleClosed: { type: 'action', label: 'Close or open path', tooltip: 'Open the path between its last and first anchor, or join them to close it.' },
  splitPath: { type: 'action', label: 'Split path at anchor', tooltip: 'Cut the path in two at the selected anchor.' },
  continuePath: { type: 'action', label: 'Continue from endpoint', tooltip: 'Keep drawing from the selected end of this open path with the Pen.' },
  insertAnchor: { type: 'action', label: 'Insert anchor after selection', tooltip: 'Add an anchor on the segment after the selected anchor, at the segment position above.' },
  dissolveAnchor: { type: 'action', label: 'Dissolve anchor', tooltip: 'Remove the selected anchor, keeping the curve as close as possible.' },
  smoothSelectedAnchors: { type: 'action', label: 'Smooth selected anchors', tooltip: 'Give the selected anchors smooth, aligned handles.' },
  cornerSelectedAnchors: { type: 'action', label: 'Corner selected anchors', tooltip: 'Make the selected anchors sharp corners with independent handles.' },
  applyEdits: {
    type: 'action', label: 'Apply edits', ariaLabel: 'Resolve edited paint',
    tooltip: 'Resolve paint overlaps and stroke intersections while keeping the artwork selected',
  },
  finishLasso: { type: 'action', label: 'Finish lasso', tooltip: 'Finish polygon (Enter)' },
  cancelLasso: { type: 'action', label: 'Cancel lasso', tooltip: 'Discard the lasso points without selecting.' },
  partialPaint: {
    type: 'bool', label: 'Partial paint region', group: region,
    tooltip: 'Merge Drawing only. Copy, cut or delete portions of vector fills and strokes; text stays intact. Cut strokes become fill outlines. Escape clears the region.',
  },
  dragPaintRegion: {
    type: 'bool', label: 'Drag paint region', group: region,
    tooltip: 'Drag inside the region to preview its outline; paint commits on release. Escape cancels.',
  },
  regionMoveX: {
    type: 'number', label: 'Move X', ariaLabel: 'Paint region move X', unit: 'px', min: -100000, max: 100000, default: 0, group: region, live: true,
    tooltip: 'Pixels to move the paint region right; negative moves it left.',
  },
  regionMoveY: {
    type: 'number', label: 'Move Y', ariaLabel: 'Paint region move Y', unit: 'px', min: -100000, max: 100000, default: 0, group: region, live: true,
    tooltip: 'Pixels to move the paint region down; negative moves it up.',
  },
  movePaintRegion: { type: 'action', label: 'Move paint region', group: region, tooltip: 'Move the paint inside the region by Move X and Move Y. Arrow keys also move it.' },
  copyPaintRegion: { type: 'action', label: 'Copy paint region', group: region, tooltip: 'Copy the paint inside the region.' },
  cutPaintRegion: { type: 'action', label: 'Cut paint region', group: region, tooltip: 'Copy the paint inside the region and remove it from the drawing.' },
  deletePaintRegion: { type: 'action', label: 'Delete paint region', group: region, danger: true, tooltip: 'Remove the paint inside the region.' },
  finishPath: { type: 'action', label: 'Finish path', tooltip: 'Finish path (Enter)' },
  closePath: { type: 'action', label: 'Close path', tooltip: 'Close the path by joining the last anchor to the first.' },
  textFont: { type: 'custom', label: 'Font', tooltip: 'Font of the selected text, or else of new text.' },
  brushWidth: { type: 'readout', label: 'Current width', tooltip: 'The brush width in document and screen pixels at the current zoom.' },
  contactOpacity: { type: 'custom', label: 'Contact opacity', tooltip: 'Pen pressure changes the opacity of separate brush objects.' },
} as const satisfies Record<string, ToolPropertyDef>;

export type ToolPropertyId = keyof typeof TOOL_PROPERTY_DEFS;

const shapes = ['strokeWidth', 'coveredLines', 'snap', 'snapDistance'] as const;

/** Each tool's properties, in the order its property panel shows them. */
export const TOOL_PROPERTIES = {
  select: [
    'selectionLayers', 'gesture', 'selectionCount', 'selectAll', 'clearSelection', 'finishPolygon', 'cancelPolygon',
    'snap', 'snapDistance',
  ],
  subselect: [
    'anchorCount', 'toggleClosed', 'splitPath', 'continuePath', 'insertPosition', 'insertAnchor', 'dissolveAnchor',
    'smoothSelectedAnchors', 'cornerSelectedAnchors', 'applyEdits', 'snap', 'snapDistance',
  ],
  lasso: [
    'lassoMode', 'lassoSelection', 'finishLasso', 'cancelLasso', 'partialPaint', 'dragPaintRegion', 'regionMoveX', 'regionMoveY',
    'movePaintRegion', 'copyPaintRegion', 'cutPaintRegion', 'deletePaintRegion',
  ],
  pen: ['finishPath', 'closePath', 'strokeWidth', 'smoothAnchors', 'coveredLines', 'snap', 'snapDistance'],
  text: ['textFont', 'textSize', 'textBold', 'textItalic', 'textAlign'],
  line: ['strokeWidth', 'snap', 'snapDistance'],
  rectangle: shapes,
  rounded: ['strokeWidth', 'cornerRadius', 'coveredLines', 'snap', 'snapDistance'],
  ellipse: shapes,
  star: ['strokeWidth', 'starPoints', 'innerRadius', 'coveredLines', 'snap', 'snapDistance'],
  path: ['strokeWidth', 'pencilMode', 'pencilSimplify', 'pencilOptimize', 'pencilObjects', 'snap', 'snapDistance'],
  brush: [
    'brushSize', 'brushWidth', 'brushLockSize', 'brushPaintMode', 'coveredLines', 'brushObjects', 'contactOpacity',
    'brushStabilizer', 'brushSimplify', 'brushOptimize',
    'pressureSize', 'minimumSize', 'pressureResponse', 'tiltNib', 'twistNib', 'nib', 'nibAngle',
  ],
  shade: [
    'recolorMode', 'recolorScope', 'recolorColor', 'recolorTolerance', 'recolorAllLayers', 'recolorRange', 'recolorStep', 'recolorShade',
    'brushSize', 'brushWidth', 'brushLockSize',
    'brushStabilizer', 'brushSimplify', 'brushOptimize',
    'pressureSize', 'minimumSize', 'pressureResponse', 'tiltNib', 'twistNib', 'nib', 'nibAngle',
  ],
  bucket: ['bucketGap', 'lockFill'],
  ink: ['inkScope', 'strokeWidth'],
  eyedropper: ['eyedropperSource', 'keepSampling'],
  eraser: ['eraserSize', 'eraserMode', 'eraserSelectedOnly', 'eraserSimplify', 'eraserOptimize', 'pressureSize', 'minimumSize', 'pressureResponse'],
  hand: ['fitStage'],
  zoom: ['zoom', 'fitStage'],
  gradient: [],
  bone: [],
} as const satisfies Record<Tool, readonly ToolPropertyId[]>;

/** The tool's name, as the tool bar, its property panel and the Quick Menu show it. */
export function toolName(tool: Tool): string {
  return tools.find(t => t.id === tool)?.label ?? tool;
}

/** Each tool's property panel id; the ids are kept so saved panel layouts still apply. */
export const TOOL_PANEL_IDS = {
  select: 'select', subselect: 'anchors', lasso: 'lasso', pen: 'pen', text: 'text', line: 'line',
  rectangle: 'rectangle', rounded: 'rounded', ellipse: 'oval', star: 'star', path: 'pencil', brush: 'brush', shade: 'shade',
  bucket: 'bucket', ink: 'ink', eyedropper: 'eyedropper', eraser: 'eraser', hand: 'hand', zoom: 'zoom', gradient: 'gradient',
  bone: 'bone',
} as const satisfies Record<Tool, string>;

/** Help shown at the top of a tool's property panel. */
export const TOOL_HELP: Partial<Record<Tool, string>> = {
  subselect: 'Drag a selection box to select vertices across editable artwork in this layer. Shift adds, Alt subtracts, Shift+Alt intersects. Shift-click anchors to add or remove them. Drag a selected anchor to move the set. Arrow keys nudge; Shift nudges ten pixels. Delete removes selected anchors when enough remain. Alt-click a selected curve to insert an anchor.',
  pen: 'Click an anchor; drag to pull its tangent handles. Alt-drag creates a corner. Click the first anchor to close. Enter finishes an open path; Escape cancels. To extend an existing open object path, select its endpoint with Subselection and choose Continue from endpoint.',
  shade: 'Paints like the Brush, with the same size, smoothing and pressure settings, but only over fills that are already there. Replace color paints the fill color; Shade makes the fills darker or lighter. Alt-click a fill to choose the color to paint over. Lines and outlines are kept. With Sample all layers, the fills of the layers under this one are painted over too, and the new paint stays on this layer.',
  eyedropper: 'Click takes the fill or stroke under the pointer. Right-click takes that color as the stroke color. The color shows at the pointer, with an enlarged view of the pixels around it.',
  hand: 'Drag to move the view. Hold Space with any tool to pan for a moment.',
  zoom: 'Click to zoom in, Alt-click to zoom out, or drag up and down.',
  gradient: 'Select a shape with a gradient or bitmap fill, then drag its handles to move, scale, rotate or skew the paint.',
  bone: 'Drag from one instance or drawing object to another to join them with a bone; drag inside a drawing to give it shape bones. The artwork moves to a new armature layer. Drag from a bone\'s tail joint to add a child bone. Drag a bone (also with Selection) to pose the chain with IK; Shift-drag turns only that bone; drag the root joint to move the armature. Posing on another frame adds a pose keyframe. Delete removes the selected bone and the bones below it.',
};

/**
 * Splits a list of items into runs for the property panel: items that share a group sit under one
 * heading, and action buttons next to each other share a row.
 */
export function toolPropertyRuns(ids: readonly ToolPropertyId[]): { group?: string; rows: { actions: boolean; ids: ToolPropertyId[] }[] }[] {
  const groups: { group?: string; rows: { actions: boolean; ids: ToolPropertyId[] }[] }[] = [];
  for (const id of ids) {
    const def = TOOL_PROPERTY_DEFS[id] as ToolPropertyDef;
    const actions = def.type === 'action';
    let last = groups.at(-1);
    if (!last || last.group !== def.group) groups.push(last = { group: def.group, rows: [] });
    const row = last.rows.at(-1);
    if (row && row.actions === actions) row.ids.push(id);
    else last.rows.push({ actions, ids: [id] });
  }
  return groups;
}
