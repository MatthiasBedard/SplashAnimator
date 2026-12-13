import { symbolLayers, type Project, type Vector } from '../../document/src';
import { expandSymbols } from '../../geometry/src/symbols';
import { type RootButton } from './button-preview';
import { compileGraphicButtonPlan, sampleGraphicButtonPlan, type GraphicPlanTrace } from './graphic-button-plan';
import { movieLeafPlacement, placeMovieLeaf, type MovieLeafPlacement } from './movie-leaf';

/** Optional observer of how a button parent's state artwork is placed (as a movie clip places its leaves). */
export type ButtonChildTrace = GraphicPlanTrace & {
  movie?: (placed: Vector, local: Vector, placement: MovieLeafPlacement, instance: Vector, localLayer: string) => void;
};

export function buttonChildToken(parent: string, frame: number, layer: string, path: string,
  exposures: readonly (readonly [string, number, number])[]) {
  return JSON.stringify(['button-child', parent, frame, layer, path, exposures]);
}

/** Cached mapped-state discovery for recursive button routing. Movies remain clock-scope leaves.
 * The caller owns parent state transitions and supplies the parent's current lifetime token.
 */
export function createButtonChildViewBank(project: Project, trace?: ButtonChildTrace) {
  const definitions = new Map(project.symbols?.map((d) => [d.id, d]));
  const plans = new Map<string, ReturnType<typeof compileGraphicButtonPlan>>();
  return {
    sample(parent: RootButton, state: 'up' | 'over' | 'down') {
      const definition = definitions.get(parent.shape.symbolId!);
      if (parent.shape.kind !== 'symbol' || !definition?.buttonStates)
        throw new Error('Choose a button parent.');
      let plan = plans.get(definition.id);
      if (!plan) {
        plan = compileGraphicButtonPlan({
          ...project,
          duration: definition.timeline?.duration ?? 1,
          layers: symbolLayers(definition),
        }, undefined, undefined, trace);
        plans.set(definition.id, plan);
      }
      const frame = definition.buttonStates[state];
      const buttons: RootButton[] = [];
      const artwork = sampleGraphicButtonPlan(plan, frame, undefined, undefined, trace).map((pose) => {
        // State artwork sits on the button's parent as a movie clip's artwork does.
        const placement = movieLeafPlacement(parent.shape, definition, pose.layerId);
        const shape: Vector = placeMovieLeaf(pose.shape, placement);
        trace?.movie?.(shape, pose.shape, placement, parent.shape, pose.layerId);
        if (!pose.button) return { shape };
        const child = definitions.get(shape.symbolId!)!;
        const poses = {} as RootButton['poses'];
        for (const state of ['up', 'over', 'down', 'hit'] as const)
          poses[state] = expandSymbols(project, [
            {
              ...shape,
              symbolPlayback: { mode: 'single', firstFrame: child.buttonStates![state] },
            },
          ]);
        const button: RootButton = {
          token: buttonChildToken(parent.token, frame, pose.layerId, pose.shape.id,
            pose.exposures.map((e) => [e.path, e.start, e.end])),
          start: parent.start,
          end: parent.end,
          layerId: parent.layerId,
          name: child.name,
          shape,
          poses,
        };
        buttons.push(button);
        return { shape, button };
      });
      return {
        frame,
        buttons,
        render(
          over: string | null,
          down: string | null,
          animated?: Map<string, Vector[]>,
        ): Vector[] {
          return artwork.flatMap(({ shape, button }) =>
            button
              ? (animated?.get(button.token) ??
                button.poses[
                  button.token === down ? 'down' : button.token === over ? 'over' : 'up'
                ])
              : [shape],
          );
        },
      };
    },
  };
}
