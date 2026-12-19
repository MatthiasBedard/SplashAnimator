import ts from 'typescript';
import { bundlePlayerParts, type PlayerParts } from '../../packages/player/player-plugin';
import { buildMovie, type BuildInput } from '../../packages/player/src/compile/publish';
import type { Layer, Project, SymbolDefinition, Vector } from '../../packages/document/src';

let parts: Promise<PlayerParts> | undefined;
export const playerParts = () => (parts ??= bundlePlayerParts());

let serial = 0;
export const rectangle = (x: number, y: number, width: number, height: number, fill = '#ff0000', extra: Partial<Vector> = {}): Vector =>
  ({ id: `shape-${++serial}`, kind: 'rectangle', x, y, width, height, rotation: 0, fill, stroke: '#000000', strokeWidth: 0, points: [], ...extra });
export const instance = (symbol: SymbolDefinition, x: number, y: number, extra: Partial<Vector> = {}): Vector =>
  ({ id: `instance-${++serial}`, kind: 'symbol', symbolId: symbol.id, x, y, width: symbol.width, height: symbol.height, rotation: 0, fill: '#000000', stroke: '#000000', strokeWidth: 0, points: [], symbolPlayback: { mode: 'movie', firstFrame: 0 }, ...extra });
export const layer = (id: string, ...keys: [number, Vector[]][]): Layer => ({ id, name: id, visible: true, locked: false, keys: keys.map(([frame, shapes]) => ({ frame, shapes })) });
export const symbol = (name: string, shapes: Vector[], extra: Partial<SymbolDefinition> = {}): SymbolDefinition => ({ id: `symbol-${name}`, name, width: 40, height: 40, shapes, ...extra });
export const project = (extra: Partial<Project>): Project =>
  ({ id: 'p', name: 'Test movie', width: 400, height: 300, fps: 24, background: '#ffffff', duration: 1, layers: [], assets: [], symbols: [], ...extra }) as unknown as Project;
export const build = async (p: Project, files: Record<string, string> = {}, extra: Partial<BuildInput> = {}) =>
  buildMovie({ project: p, files, parts: await playerParts(), typescript: ts, ...extra });
