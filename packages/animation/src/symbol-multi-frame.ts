import {
  clone,
  newProject,
  symbolLayers,
  type Project,
  type SymbolDefinition,
} from '../../document/src';

/** Detached adapter for the shared whole-exposure editing operations. */
export function symbolMultiFrameProject(
  definition: SymbolDefinition,
  symbols: SymbolDefinition[],
  assets: Project['assets'],
) {
  const project = newProject();
  project.id = definition.id;
  project.duration = definition.timeline?.duration ?? 1;
  project.layers = clone(symbolLayers(definition));
  if (definition.timeline?.frameLabels) project.frameLabels = clone(definition.timeline.frameLabels);
  if (definition.timeline?.frameScripts) project.frameScripts = clone(definition.timeline.frameScripts);
  if (definition.timeline?.frameComments) project.frameComments = clone(definition.timeline.frameComments);
  project.assets = assets;
  project.symbols = symbols.map((s) => s.id !== definition.id ? s : definition.timeline?.frameScripts
    ? { ...definition, timeline: { ...definition.timeline, frameScripts: undefined } }
    : definition);
  if (project.symbols.some(symbol => symbol.buttonSounds !== undefined)) project.schemaVersion = 76;
  else if (project.layers.some(layer => layer.keys.at(-1)?.endOfLayer) ||
      project.symbols.some(symbol => symbolLayers(symbol).some(layer => layer.keys.at(-1)?.endOfLayer)))
    project.schemaVersion = 72;
  return project;
}

export function symbolFromMultiFrameProject(definition: SymbolDefinition, project: Project) {
  const result = clone(definition);
  const base = project.layers.find((l) => l.id === '@base');
  if (!base) throw new Error('Missing symbol base layer.');
  result.shapes = clone(base.keys[0].shapes);
  if (base.keys[0].openMotionTween) result.openMotionTween = clone(base.keys[0].openMotionTween);
  else delete result.openMotionTween;
  if (result.timeline) {
    result.timeline.keys = clone(base.keys.filter((k) => k.frame > 0));
    if (project.frameLabels) result.timeline.frameLabels = clone(project.frameLabels);
    else delete result.timeline.frameLabels;
    if (project.frameScripts) result.timeline.frameScripts = clone(project.frameScripts);
    else delete result.timeline.frameScripts;
    if (project.frameComments) result.timeline.frameComments = clone(project.frameComments);
    else delete result.timeline.frameComments;
    if (result.timeline.layers)
      result.timeline.layers = clone(project.layers.filter((l) => l.id !== '@base'));
  }
  return result;
}
