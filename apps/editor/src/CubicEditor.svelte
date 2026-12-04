<script module lang="ts">
  export interface LiveCubicStageHooks {
    down(e: PointerEvent): void;
    move(e: PointerEvent): void;
    up(e: PointerEvent): void;
    cancel(): void;
    scene(ctx: CanvasRenderingContext2D, outlineWidth: number): boolean;
    handles(ctx: CanvasRenderingContext2D): void;
  }
  /** What differs between the root and nested-movie curve control panels. */
  export interface CubicEditorKind {
    /** Lower-case panel noun: 'live curve' or 'nested movie curve'. */
    noun: string;
    /** Draft button noun: 'Use {draft} draft target'. */
    draft: string;
    capture: typeof import('../../../packages/animation/src/live-cubic-controls').captureLiveCubicControls;
    prepare: typeof import('../../../packages/animation/src/live-cubic-controls').prepareLiveCubicControlPositions;
    createDrag: typeof import('./live-cubic-drag').createLiveCubicDrag;
  }
</script>

<script lang="ts">
  import { onMount, onDestroy, untrack } from 'svelte';
  import type { Point, Project } from '../../../packages/document/src';
  import type { LiveCubicControlOwner } from '../../../packages/animation/src/live-cubic-controls';
  import { selectionTrajectoryStamp } from '../../../packages/animation/src/selection-trajectory';
  import { prepareLiveMotionFrameCapture } from '../../../packages/animation/src/live-motion-presentation';
  import type {
    LiveCubicDraft,
    LiveCubicDragState,
    LiveCubicPick,
    LiveCubicView,
  } from './live-cubic-drag';
  import { createLiveStagePainter } from './live-stage-paint';
  import { createLatestFrameTask } from './latest-frame-task';
  let {
    snapshot,
    at,
    canvas,
    view,
    validate,
    publish,
    close,
    connect,
    invalidate,
    kind,
  }: {
    snapshot: Project;
    at: number;
    canvas: HTMLCanvasElement;
    view: () => LiveCubicView;
    validate: () => void;
    publish: (pick: LiveCubicPick, target: Point, validate: () => void) => void;
    close: () => void;
    connect: (hooks: LiveCubicStageHooks | undefined) => void;
    invalidate: () => void;
    kind: CubicEditorKind;
  } = $props();
  const k = untrack(() => kind),
    L = k.noun[0].toUpperCase() + k.noun.slice(1);
  const original = untrack(() => ({
    snapshot,
    at,
    canvas,
    view,
    validate,
    publish,
    close,
    connect,
    invalidate,
  }));
  const context = {
    readSource: () => {
      original.validate();
      return { project: original.snapshot, revision: 0, frame: original.at };
    },
    validate: original.validate,
  };
  let choices = $state<ReturnType<typeof k.capture>['choices']>([]),
    chosen = $state('');
  let x = $state(NaN),
    y = $state(NaN),
    enabled = $state(false),
    authoring = $state(false),
    children = $state(false),
    dragging = $state(false);
  let message = $state('Preparing original curve handles…'),
    draft = $state.raw<LiveCubicDraft | null>(null);
  let selectedOwner = $state.raw<LiveCubicControlOwner>();
  const inputs: LiveCubicDragState = {
    context,
    pick: { layerId: '', spanId: '', shapeId: '', role: 'start' },
    target: { x: NaN, y: NaN },
    revision: 0,
    policy: 0,
    enabled: false,
    authoring: false,
    authoringPolicy: 0,
    preview: null,
  };
  let controller: ReturnType<typeof k.createDrag> | undefined;
  let selectionScope: ReturnType<typeof k.capture> | undefined;
  let numericScope: ReturnType<typeof k.capture> | undefined;
  let base: ReturnType<typeof createLiveStagePainter> | undefined;
  let painter: ReturnType<typeof createLiveStagePainter> | undefined;
  let preparing: ReturnType<typeof createLiveStagePainter> | undefined;
  let alive = true,
    serial = 0,
    renderJob: AbortController | undefined;
  function clearPaint() {
    serial++;
    renderJob?.abort();
    renderJob = undefined;
    preparing?.dispose();
    preparing = undefined;
    painter?.dispose();
    painter = undefined;
    original.invalidate();
  }
  const paintTask = createLatestFrameTask<LiveCubicDraft>({
    admit: (value) => value,
    run: (value) => {
      void renderPreview(value);
    },
    onError: (cause) => {
      message = String(cause);
    },
    requestFrame: (callback) => requestAnimationFrame(callback),
    cancelFrame: (handle) => cancelAnimationFrame(handle),
  });
  async function renderPreview(value: LiveCubicDraft) {
    clearPaint();
    const job = new AbortController(),
      owned = serial,
      rememberedChildren = children;
    renderJob = job;
    const current = () => {
      job.signal.throwIfAborted();
      original.validate();
      value.validate();
      if (!alive || owned !== serial || draft !== value || rememberedChildren !== children)
        throw Error(`${L} render changed.`);
    };
    let next: ReturnType<typeof createLiveStagePainter> | undefined;
    try {
      current();
      const project = rememberedChildren
        ? await prepareLiveMotionFrameCapture(
            () => {
              current();
              return { project: value.project, revision: 0 };
            },
            original.at,
            { signal: job.signal, validate: current, rememberedChildren: true },
          )
        : value.project;
      current();
      next = createLiveStagePainter(project, current);
      preparing = next;
      await next.prepare(original.at, current);
      current();
      painter = next;
      preparing = undefined;
      next = undefined;
      message = `Unapplied ${k.noun} preview. Use numeric Commit to author it.`;
      original.invalidate();
    } catch (cause) {
      if (alive && owned === serial) {
        message = String(cause);
        original.invalidate();
      }
    } finally {
      if (preparing === next) preparing = undefined;
      next?.dispose();
    }
  }
  function preview(value: LiveCubicDraft | null) {
    inputs.preview = value;
    draft = value;
    paintTask.cancel();
    clearPaint();
    if (value) paintTask.request(value);
  }
  function clear() {
    controller?.cancel();
    numericScope?.dispose();
    numericScope = undefined;
    preview(null);
  }
  function editTarget(nx: number, ny: number) {
    x = nx;
    y = ny;
    inputs.target = { x, y };
    inputs.revision++;
    clear();
    message = 'Numeric target changed. Preview or Commit prepares it freshly.';
  }
  function pick(value: string) {
    const index = Number(value),
      hint = choices[index];
    if (!Number.isSafeInteger(index) || String(index) !== value || !hint) {
      message = `Choose an original ${k.noun} control.`;
      return;
    }
    inputs.revision++;
    clear();
    selectionScope?.dispose();
    selectedOwner = undefined;
    inputs.pick = { layerId: '', spanId: '', shapeId: '', role: 'start' };
    try {
      original.validate();
      const scope = k.capture(context.readSource);
      try {
        const owner = scope.resolve(hint.layerId, hint.spanId, hint.shapeId, hint.role);
        original.validate();
        inputs.pick = Object.freeze({
          layerId: owner.layerId,
          spanId: owner.spanId,
          shapeId: owner.shapeId,
          role: owner.role,
        });
        inputs.target = { ...owner.point };
        x = owner.point.x;
        y = owner.point.y;
        selectedOwner = owner;
        chosen = value;
        selectionScope = scope;
      } catch (cause) {
        scope.dispose();
        throw cause;
      }
      message =
        'Original control selected. Dragging and authoring on release are separate opt-ins.';
    } catch (cause) {
      message = String(cause);
    }
    original.invalidate();
  }
  function admitInput() {
    const revision = inputs.revision,
      pick = inputs.pick,
      target = { x, y };
    if (!selectedOwner || !Number.isFinite(x) || !Number.isFinite(y))
      throw Error('Enter finite document X and Y.');
    const active = () => {
      original.validate();
      if (
        !alive ||
        inputs.revision !== revision ||
        inputs.pick !== pick ||
        !Object.is(x, target.x) ||
        !Object.is(y, target.y)
      )
        throw Error(`${L} numeric inputs changed.`);
    };
    active();
    return { pick, target, active };
  }
  function numericPreview() {
    try {
      controller?.cancel();
      numericScope?.dispose();
      preview(null);
      const input = admitInput(),
        scope = k.capture(context.readSource);
      numericScope = scope;
      const owner = scope.resolve(
        input.pick.layerId,
        input.pick.spanId,
        input.pick.shapeId,
        input.pick.role,
      );
      const target = Object.freeze(input.target);
      const project = k.prepare([{ owner, target }], {
        validate: input.active,
      });
      const stamp = selectionTrajectoryStamp(project);
      const value: LiveCubicDraft = Object.freeze({
        project,
        owner,
        target,
        validate: () => {
          input.active();
          scope.assertCurrent();
          if (selectionTrajectoryStamp(project) !== stamp)
            throw Error(`${L} preview candidate changed.`);
        },
      });
      value.validate();
      preview(value);
    } catch (cause) {
      message = String(cause);
    }
  }
  function commit() {
    try {
      const input = admitInput();
      original.publish(input.pick, input.target, input.active);
    } catch (cause) {
      message = String(cause);
    }
  }
  function screen(p: Readonly<Point>, v: LiveCubicView, r: DOMRect) {
    return {
      x: ((p.x * v.zoom + v.origin.x) * r.width) / v.width,
      y: ((p.y * v.zoom + v.origin.y) * r.height) / v.height,
    };
  }
  function handles(ctx: CanvasRenderingContext2D) {
    let saved = false;
    try {
      if (!selectedOwner || !base) return;
      original.validate();
      selectionScope?.assertCurrent();
      base.check(original.at);
      const v = original.view(),
        r = original.canvas.getBoundingClientRect(),
        owner = selectedOwner;
      const span = original.snapshot.layers
        .find((l) => l.id === owner.layerId)!
        .liveMotionSpans!.find((s) => s.id === owner.spanId)!;
      const shape = original.snapshot.layers
        .find((l) => l.id === owner.layerId)!
        .keys.find((k) => k.frame === (owner.role === 'start' ? span.start : span.end))!
        .shapes.find((s) => s.id === owner.shapeId)!;
      const anchor = screen(shape, v, r),
        point = screen(owner.point, v, r);
      ctx.save();
      saved = true;
      const dpr = original.canvas.width / v.width;
      ctx.setTransform((dpr * v.width) / r.width, 0, 0, (dpr * v.height) / r.height, 0, 0);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#007eaa';
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(anchor.x, anchor.y);
      ctx.lineTo(point.x, point.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(point.x, point.y, 4, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      if (draft && painter) {
        draft.validate();
        const proposed = screen(draft.target, v, r);
        ctx.fillStyle = '#007eaa';
        ctx.beginPath();
        ctx.arc(proposed.x, proposed.y, 4, 0, 2 * Math.PI);
        ctx.fill();
        ctx.stroke();
      }
    } catch {
      /* Source changes remove ownership; parent lifetime closes the mode. */
    } finally {
      if (saved) ctx.restore();
    }
  }
  onMount(() => {
    let mounted = true;
    controller = k.createDrag({
      canvas: original.canvas,
      view: original.view,
      state: () => inputs,
      foreground(owner, point) {
        if (!base) return false;
        const foreground = base.foregroundIdentity(original.at, point, 0);
        return (
          !foreground ||
          (foreground.layerId === owner.layerId && owner.shapeIds.includes(foreground.shapeId))
        );
      },
      preview: (value) => preview(value),
      active: (value) => {
        dragging = value;
      },
      error: (cause) => {
        message = String(cause);
      },
      publish: original.publish,
      requestFrame: (callback) => requestAnimationFrame(callback),
      cancelFrame: (handle) => cancelAnimationFrame(handle),
    });
    original.connect({
      down: (e) => {
        controller?.down(e);
      },
      move: (e) => {
        controller?.move(e);
      },
      up: (e) => {
        controller?.up(e);
      },
      cancel: () => controller?.cancel(),
      handles,
      scene(ctx, outlineWidth) {
        try {
          if (draft && painter) {
            draft.validate();
            painter.paint(ctx, original.at, outlineWidth);
            return true;
          }
        } catch {
          /* Never paint stale drafts. */
        }
        return false;
      },
    });
    try {
      const scope = k.capture(context.readSource);
      choices = scope.choices;
      scope.dispose();
      if (choices.length) pick('0');
      else message = 'No original single-cubic controls on visible unlocked tracks at this frame.';
      const originalPainter = createLiveStagePainter(original.snapshot, original.validate);
      base = originalPainter;
      void originalPainter.prepare(original.at, original.validate).then(
        () => {
          if (mounted) original.invalidate();
        },
        (cause) => {
          if (mounted) message = String(cause);
        },
      );
    } catch (cause) {
      message = String(cause);
    }
    return () => {
      mounted = false;
    };
  });
  onDestroy(() => {
    alive = false;
    controller?.dispose();
    paintTask.dispose();
    clearPaint();
    selectionScope?.dispose();
    numericScope?.dispose();
    base?.dispose();
    original.connect(undefined);
  });
</script>

<section aria-label="{L} controls" class="property-section">
  <h3>LIVE CURVE CONTROL</h3>
  <label
    >Original control<select
      aria-label="{L} control"
      value={chosen}
      onchange={(e) => pick(e.currentTarget.value)}
      disabled={dragging}
    >
      {#each choices as choice, i}<option value={String(i)}
          >{choice.layerId} / {choice.spanId} / {choice.shapeId} / {choice.role}</option
        >{/each}
    </select></label
  >
  <label
    ><input
      aria-label="Drag {k.noun} controls"
      type="checkbox"
      checked={enabled}
      onchange={(e) => {
        enabled = e.currentTarget.checked;
        inputs.enabled = enabled;
        inputs.policy++;
        controller?.changed();
        original.invalidate();
      }}
    />Drag original handles on the stage</label
  >
  <label
    ><input
      aria-label="Author {k.noun} on release"
      type="checkbox"
      checked={authoring}
      onchange={(e) => {
        authoring = e.currentTarget.checked;
        inputs.authoring = authoring;
        inputs.authoringPolicy!++;
        controller?.changed();
        original.invalidate();
      }}
    />Author {k.noun} on release</label
  >
  <label
    >Document X<input
      aria-label="{L} document X"
      type="number"
      step="any"
      value={x}
      oninput={(e) => editTarget(e.currentTarget.valueAsNumber, y)}
    /></label
  >
  <label
    >Document Y<input
      aria-label="{L} document Y"
      type="number"
      step="any"
      value={y}
      oninput={(e) => editTarget(x, e.currentTarget.valueAsNumber)}
    /></label
  >
  <label
    ><input
      aria-label="{L} remembered children"
      type="checkbox"
      checked={children}
      onchange={(e) => {
        children = e.currentTarget.checked;
        inputs.revision++;
        clear();
      }}
    />Evaluate remembered child timelines</label
  >
  <button disabled={!selectedOwner || dragging} onclick={numericPreview}
    >Preview {k.noun} control</button
  >
  <button
    disabled={!draft || dragging}
    onclick={() => {
      const point = draft!.target;
      editTarget(point.x, point.y);
    }}>Use {k.draft} draft target</button
  >
  <button disabled={!selectedOwner || dragging} onclick={commit}>Commit {k.noun} control</button>
  <button
    onclick={() => {
      clear();
      message = 'Curve preview discarded. Numeric inputs remain.';
    }}>Discard {k.noun} preview</button
  >
  <button onclick={original.close}>Close {k.noun} controls</button>
  <p>
    Drags normally create unapplied previews. Use draft copies its target to the numeric fields;
    Commit freshly prepares one undoable edit. Author on release opts into that edit when a drag
    ends. Other curve settings stay intact.
  </p>
  <p role="status" aria-label="{L} status">{message}</p>
</section>

<style>
  label {
    display: block;
    margin: 0.5rem 0;
  }
  input[type='number'],
  select {
    width: 100%;
  }
  button {
    margin: 0.2rem;
  }
</style>
