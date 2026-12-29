import { projectScenes, projectWithSceneData, type SceneData } from '../../../document/src/scenes';
import { symbolLayers, type Layer, type Project } from '../../../document/src';
import { clickActionText } from '../../../document/src/click-action';
import type { ScriptPlace } from '../compile/scripts';

/** One timeline as scripts see it. */
export interface TimelineInfo {
  id: string;
  name: string;
  scene: boolean;
  button: boolean;
  cls?: string;
  /** Named instances and the symbol they show, or 'text'. */
  instances: [name: string, shows: string][];
  /** Instances with an "On click" action set in the editor: the instance name or the symbol's id, and what the click does. */
  clicks?: [who: string, does: string][];
  scripts: { frame: number; source: string; layerId?: string }[];
  labels: string[];
}
/** What the script editor knows about a project. Plain data, to be sent to a worker or another window. */
export interface ScriptInfo {
  timelines: TimelineInfo[];
  /** Class files by path below scripts/. */
  files: Record<string, string>;
  /** Library items by the name scripts use for them: the id of a symbol, or the kind. */
  library: [name: string, kind: 'symbol' | 'bitmap' | 'sound', id: string][];
}

export function scriptInfo(project: Project, files: Readonly<Record<string, string>>): ScriptInfo {
  const named = (layers: readonly Layer[]): TimelineInfo['instances'] => {
    const found = new Map<string, string>();
    for (const layer of layers) for (const key of layer.keys) for (const shape of key.shapes) {
      if (shape.kind === 'symbol' && shape.instanceName) found.set(shape.instanceName, shape.symbolId!);
      else if (shape.text?.dynamicBinding) found.set(shape.text.dynamicBinding, 'text');
    }
    return [...found];
  };
  const clicked = (layers: readonly Layer[]): Pick<TimelineInfo, 'clicks'> => {
    const found = new Map<string, string>();
    for (const layer of layers) for (const key of layer.keys) for (const shape of key.shapes)
      if (shape.clickAction) found.set(shape.instanceName ?? shape.symbolId ?? '', clickActionText(shape.clickAction));
    return found.size ? { clicks: [...found] } : {};
  };
  const catalog = projectScenes(project), timelines: TimelineInfo[] = [];
  for (const entry of catalog.entries) {
    const scene = entry.id === catalog.activeId ? project : projectWithSceneData(project, entry.data as SceneData);
    timelines.push({ id: entry.id, name: entry.name, scene: true, button: false, instances: named(scene.layers), ...clicked(scene.layers), scripts: scene.frameScripts ?? [], labels: (scene.frameLabels ?? []).map((l) => l.name) });
  }
  for (const d of project.symbols ?? [])
    timelines.push({ id: d.id, name: d.name, scene: false, button: !!d.buttonStates, ...(d.scriptClass ? { cls: d.scriptClass } : {}),
      instances: named(symbolLayers(d)), ...clicked(symbolLayers(d)), scripts: d.timeline?.frameScripts ?? [], labels: (d.timeline?.frameLabels ?? []).map((l) => l.name) });
  const library = new Map<string, ScriptInfo['library'][number]>();
  const add = (name: string | undefined, kind: 'symbol' | 'bitmap' | 'sound', id: string) => {
    if (name && !library.has(name)) library.set(name, [name, kind, id]);
  };
  for (const { kind, id, name } of project.libraryLinks ?? []) add(name, kind === 'audio' ? 'sound' : (kind as 'symbol'), id);
  for (const d of project.symbols ?? []) add(d.name, 'symbol', d.id);
  for (const { id, bitmap, audio } of project.assets) {
    add(bitmap?.name.replace(/\.[a-z0-9]{2,5}$/i, ''), 'bitmap', id);
    add(audio?.name.replace(/\.[a-z0-9]{2,5}$/i, ''), 'sound', id);
  }
  return { timelines, files: { ...files }, library: [...library.values()] };
}
/** The timeline a frame script belongs to. */
export const timelinePlace = (info: TimelineInfo, script: { frame: number; layerId?: string }): ScriptPlace =>
  ({ kind: 'frame', symbol: info.id, symbolName: info.name, scene: info.scene, frame: script.frame + 1, ...(script.layerId ? { layerId: script.layerId } : {}) });
