/**
 * Keeps the JSON text of every shape, keyframe, layer, symbol and scene of the editor's
 * reactive project, for project-text.ts. Each piece's text is a derived value: it is made
 * again only after something inside that piece changed, in place or by replacement.
 */
import type { Vector } from '../../../packages/document/src';
import type { ProjectTextCache } from './project-text';

class ShapeText {
  readonly shape: Vector;
  /** The text as of its last computation; read without reactive tracking. */
  last: string | undefined;
  readonly text = $derived.by(() => this.last = JSON.stringify(this.shape));
  constructor(shape: Vector) { this.shape = shape; }
}

class NodeText {
  readonly node: object;
  readonly encode: (node: object) => string | undefined;
  last: string | undefined;
  readonly text: string | undefined = $derived.by(() => this.last = this.encode(this.node));
  constructor(node: object, encode: (node: object) => string | undefined) { this.node = node; this.encode = encode; }
}

/**
 * A derived value does not depend on signals created while it runs, so a text made on
 * first use, inside the project text that reads it, would never be seen to change. Making
 * it inside a throwaway derived value of its own keeps it a dependency of its reader.
 */
function outsideReader<T>(make: () => T): T {
  const made = $derived.by(make);
  return made;
}

export function createProjectTextCache() {
  const shapes = new WeakMap<Vector, ShapeText>();
  const nodes = new WeakMap<object, NodeText>();
  const cache: ProjectTextCache = {
    shape(shape) {
      let kept = shapes.get(shape);
      if (!kept) shapes.set(shape, kept = outsideReader(() => new ShapeText(shape)));
      return kept.text;
    },
    node(node, encode) {
      let kept = nodes.get(node);
      if (!kept) nodes.set(node, kept = outsideReader(() => new NodeText(node, encode)));
      return kept.text;
    },
  };
  return {
    cache,
    /** The text of a shape, or of a keyed item, as last read for the project text, without reading it again. */
    lastShapeText: (shape: Vector) => shapes.get(shape)?.last,
    lastNodeText: (node: object) => nodes.get(node)?.last,
  };
}
