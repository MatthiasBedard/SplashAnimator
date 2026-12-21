/**
 * Types for Splash Animator plugins, plugin API version 1.
 *
 * A plugin's code (the `main` file of its plugin.json) runs in a sealed worker with one global,
 * `splash`. Every call that reaches the editor returns a promise. Copy this file next to your
 * plugin and start your code with `// @ts-check` and `/// <reference path="splash-plugin.d.ts" />`
 * for checking and completion in your editor, or list it in a tsconfig.json. It needs TypeScript 5.7
 * or later.
 *
 * The guide is docs/PLUGINS.md in the Splash Animator repository.
 */

declare namespace SplashPlugin {
  // ── The document ────────────────────────────────────────────────────────────────────────────

  interface Point { x: number; y: number }
  type ShapeKind = 'rectangle' | 'ellipse' | 'line' | 'path' | 'brush' | 'bezier' | 'polygon' | 'text' | 'symbol';

  /**
   * A piece of artwork on a keyframe. `x`, `y`, `width` and `height` are its box in stage pixels,
   * before `rotation` (degrees, around the box's center). Colors are `#rrggbb` or `#rrggbbaa`.
   * Shapes have more fields than listed here (gradients, filters, text runs...): keep the ones you
   * don't know when you change a shape.
   */
  interface Shape {
    id: string;
    kind: ShapeKind;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    fill: string;
    stroke: string;
    strokeWidth: number;
    /** Points of lines and paths, relative to `x` and `y`. */
    points: Point[];
    /** false: the shape has no fill. */
    fillEnabled?: boolean;
    cornerRadius?: number;
    opacity?: number;
    /** For `kind: 'symbol'`: the symbol this instance shows. */
    symbolId?: string;
    /** For symbol instances: the name scripts use for it. */
    instanceName?: string;
    /** For `kind: 'text'`. */
    text?: { content: string; font: string; size: number; bold: boolean; italic: boolean; [field: string]: unknown };
    /** Groups the shape belongs to, outermost first. */
    groups?: string[];
    [field: string]: unknown;
  }
  /** The artwork of a layer from `frame` (counted from 0) until its next keyframe. */
  interface Keyframe { frame: number; shapes: Shape[]; [field: string]: unknown }
  /** Keyframes are sorted by frame; the first is on frame 0. */
  interface Layer {
    id: string;
    name: string;
    visible: boolean;
    locked: boolean;
    keys: Keyframe[];
    /** 'merge' layers join touching paint, as Flash's Merge Drawing does. */
    drawingMode?: 'object' | 'merge';
    [field: string]: unknown;
  }
  /** A symbol of the Library. Its own artwork and timeline are in its other fields. */
  interface SymbolDefinition { id: string; name: string; width: number; height: number; shapes: Shape[]; scriptClass?: string; [field: string]: unknown }
  interface Asset { id: string; path: string; [field: string]: unknown }
  /**
   * The open document as the editor saves it. `layers` are listed top first. Change it and pass it to
   * `splash.document.update`; the editor checks it and refuses a document it cannot open.
   */
  interface Project {
    id: string;
    name: string;
    schemaVersion: number;
    width: number;
    height: number;
    fps: number;
    /** Frames of the main timeline. */
    duration: number;
    background: string;
    layers: Layer[];
    assets: Asset[];
    symbols?: SymbolDefinition[];
    [field: string]: unknown;
  }

  interface DocumentInfo {
    id: string;
    name: string;
    /** Goes up with every change, Undo and Redo included. */
    revision: number;
    schemaVersion: number;
    /** While a symbol is being edited, the document is that symbol and plugins cannot change it. */
    editingSymbol: boolean;
    /** The project is saved to a folder, so it has a scripts folder. */
    hasFolder: boolean;
    width: number;
    height: number;
    fps: number;
    duration: number;
    /** The current frame, counted from 0. */
    frame: number;
    /** The active layer. */
    layerId: string;
  }
  /** The active layer, the current frame (from 0) and the selected shapes on them. */
  interface Selection { layerId: string; frame: number; shapeIds: string[] }

  // ── Settings forms ──────────────────────────────────────────────────────────────────────────

  interface FieldBase {
    /** Lowercase letters, digits and dashes: the key of the value. */
    id: string;
    label: string;
    hint?: string;
  }
  type Field = FieldBase & (
    | { type: 'text'; default?: string; maxLength?: number; placeholder?: string }
    | { type: 'textarea'; default?: string; maxLength?: number }
    | { type: 'number'; default?: number; min?: number; max?: number; step?: number }
    | { type: 'checkbox'; default?: boolean }
    | { type: 'select'; default?: string; options: { value: string; label: string }[] }
    /** `#rrggbb`. */
    | { type: 'color'; default?: string }
  );
  type FieldValue = string | number | boolean;
  interface Form {
    title: string;
    description?: string;
    /** The label of the button that accepts the form. */
    submitLabel?: string;
    fields: Field[];
  }

  // ── Exporters ───────────────────────────────────────────────────────────────────────────────

  /** What an exporter gets: the values of its options and the frames chosen in the Export window. */
  interface ExporterInput {
    options: Record<string, FieldValue>;
    /** First and last frame, counted from 0. */
    range: { start: number; end: number };
  }
  /**
   * A file an exporter makes. `path` is its name, or its place in the ZIP when there are several
   * files: plain names separated by "/".
   */
  interface ExportFile { path: string; data: Uint8Array | ArrayBuffer | string }
  /**
   * One file is saved as it is when it is an image, sound, video, text, data or ZIP file; other
   * files, and several files, are saved as a ZIP.
   */
  type ExportResult = { files: ExportFile[] } | ExportFile;
  /** A file of a published movie. */
  interface PlayerFile { path: string; data: Uint8Array<ArrayBuffer> | string }

  // ── Events ──────────────────────────────────────────────────────────────────────────────────

  interface Events {
    /** The document changed. Sent once edits rest for a moment, not for every step of a drag. */
    documentchange: { revision: number };
    selectionchange: Selection;
    /** A panel of this plugin sent `data` with `splashPanel.post(data)`. */
    panelmessage: { panel: string; data: unknown };
    /** The user closed a panel of this plugin. */
    panelclose: { panel: string };
  }

  // ── New document parts ──────────────────────────────────────────────────────────────────────

  interface BoxOptions {
    x?: number;
    y?: number;
    width: number;
    height: number;
    rotation?: number;
    fill?: string;
    stroke?: string;
    /** 0 (the default) draws no outline. At most 200. */
    strokeWidth?: number;
    fillEnabled?: boolean;
  }

  interface Api {
    readonly apiVersion: 1;
    /** This plugin, from its plugin.json. */
    readonly plugin: { readonly id: string; readonly name: string; readonly version: string };

    readonly commands: {
      /**
       * Runs `handler` when the user picks the command, from the Commands menu. Register every
       * command of plugin.json when the code first runs. Throw to show the user a message.
       */
      register(id: string, handler: () => unknown): void;
    };
    readonly exporters: {
      /** Makes the files of an export, for an exporter listed in plugin.json. */
      register(id: string, handler: (input: ExporterInput) => ExportResult | Promise<ExportResult>): void;
    };

    readonly document: {
      /** The whole document. A change starts from what this gave. */
      get(): Promise<Project>;
      /** Facts about the document, without its artwork. */
      info(): Promise<DocumentInfo>;
      /**
       * Replaces the document with `project` as one Undo step named after the plugin and `label`.
       * Needs the "document.write" permission. Refused when the document changed since `get()`,
       * while a symbol is being edited, and while the editor is busy (during an export, say).
       */
      update(project: Project, label?: string): Promise<void>;
      /**
       * `get()`, then `change`, then `update()`: change the document in place, or return a new one.
       * Resolves to the document as saved.
       */
      edit(label: string, change: (project: Project) => void | Project | Promise<void | Project>): Promise<Project>;
    };

    /** New document parts, with ids and every field the document needs. Add them to the document yourself. */
    readonly create: {
      rectangle(options: BoxOptions & { cornerRadius?: number }): Shape;
      ellipse(options: BoxOptions): Shape;
      /** A straight line. `strokeWidth` is 1 unless given. */
      line(options: { x1: number; y1: number; x2: number; y2: number; stroke?: string; strokeWidth?: number }): Shape;
      /** An instance of a symbol of `project.symbols`, at its size. */
      instance(symbol: SymbolDefinition, options?: { x?: number; y?: number; instanceName?: string }): Shape;
      /** An unlocked, visible layer with one keyframe on frame 0. Add it to `project.layers`. */
      layer(name: string, shapes?: Shape[]): Layer;
    };

    readonly selection: {
      get(): Promise<Selection>;
      /**
       * Chooses the active layer, the frame and the selected shapes. Shapes must be on that layer at
       * that frame. Resolves to the selection as it is now.
       */
      set(selection: Partial<Selection>): Promise<Selection>;
    };

    readonly render: {
      /** A PNG of a frame of the document, like File > Export > PNG. */
      frame(options?: { frame?: number; scale?: number; transparent?: boolean }): Promise<Uint8Array<ArrayBuffer>>;
    };
    readonly export: {
      /**
       * The document published with the Splash player, with the settings of the Export window:
       * one HTML file, or a web folder.
       */
      player(options?: { format?: 'html' | 'web-folder'; scaleMode?: 'showAll' | 'noBorder' | 'exactFit' | 'noScale' }): Promise<PlayerFile[]>;
    };

    readonly ui: {
      /** Shows a message in the status bar, or as an error. */
      notify(message: string, options?: { error?: boolean }): Promise<void>;
      /** Asks the user for settings. Resolves to the values by field id, or null if they cancel. */
      form(form: Form): Promise<Record<string, FieldValue> | null>;
      /** Opens a panel listed in plugin.json. */
      openPanel(panel: string): Promise<void>;
      /** Sends data to an open panel. Resolves to false when the panel is not open. */
      postMessage(panel: string, data: unknown): Promise<boolean>;
    };

    /** The plugin's own values, kept between sessions. JSON values, 1 MiB in all. */
    readonly storage: {
      get<T = unknown>(key: string): Promise<T | null>;
      set(key: string, value: unknown): Promise<void>;
      delete(key: string): Promise<void>;
      keys(): Promise<string[]>;
    };

    /** TypeScript files of the project's scripts folder. Paths are below it, such as "lib/Input.ts". */
    readonly scripts: {
      /** Empty when the project is not saved to a folder. */
      list(): Promise<string[]>;
      /** The file as the Script Editor shows it, or null when there is no such file. */
      read(path: string): Promise<string | null>;
      /** Adds or replaces a file. Needs the "scripts.write" permission and a project saved to a folder. */
      write(path: string, text: string): Promise<void>;
    };

    on<E extends keyof Events>(event: E, handler: (data: Events[E]) => unknown): void;
    off<E extends keyof Events>(event: E, handler: (data: Events[E]) => unknown): void;

    readonly util: {
      /** A new unique id for a shape, layer or symbol. */
      id(): string;
      /** The keyframe a layer shows at `frame`: the last one at or before it. */
      keyAt(layer: Layer, frame: number): Keyframe | undefined;
    };
  }
}

/** The editor, for a plugin's code. */
declare const splash: SplashPlugin.Api;
