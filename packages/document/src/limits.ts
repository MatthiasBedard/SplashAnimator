/**
 * How much one project can hold. Large productions carry libraries of hundreds or
 * thousands of symbols and timelines with hundreds of layers, so a library holds 16,000
 * symbols and a symbol's timeline as many layers and folders as the main timeline (1,000).
 */
export const MAX_SYMBOLS = 16000;
/** Layers in one symbol's timeline, counting its base layer: the same as a scene. */
export const MAX_TIMELINE_LAYERS = 1000;
/** Layer folders in one timeline. */
export const MAX_LAYER_FOLDERS = 1000;
