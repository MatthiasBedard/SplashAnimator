import type { Point, Project } from '../../../packages/document/src';
import { validateLiveGraphicData } from '../../../packages/document/src/live-motion';
import type { LiveAuthoringSource } from '../../../packages/animation/src/live-motion-owner';
import { selectionTrajectoryStamp } from '../../../packages/animation/src/selection-trajectory';
import { createLatestFrameTask } from './latest-frame-task';

export type TangentRole = 'incoming' | 'outgoing';
export type TangentPickBase = Readonly<{
  layerId: string;
  spanId: string;
  waypointIndex: number;
  role: TangentRole;
}>;
export type TangentOwnerBase = {
  readonly layerId: string;
  readonly spanId: string;
  readonly waypointIndex: number;
  readonly role: TangentRole;
  readonly point: Readonly<Point>;
  readonly anchor: Readonly<Point>;
};
export interface TangentScope<Owner> {
  resolve(layerId: string, spanId: string, id: string, index: number, role: TangentRole): Owner;
  assertCurrent(): void;
  dispose(): void;
}
type Request<Owner> = { owner: Owner; target: Readonly<Point> };
/** What differs between root and complete-group waypoint handle drags. */
export interface TangentKind<Owner, Scope extends TangentScope<Owner>> {
  /** Lower-case name used in messages: 'waypoint handle' or 'group waypoint handle'. */
  lower: string;
  ownerField: 'shapeId' | 'groupId';
  capture(readSource: () => LiveAuthoringSource): Scope;
  preparePositions(requests: Request<Owner>[], options: { validate: () => void }): Project;
  preparePairs(
    requests: Request<Owner>[],
    options: { coupling: 'aligned'; validate: () => void },
  ): Project;
  /** Coupling changes invalidate inputs even when policy is not being checked. */
  couplingIsInput?: boolean;
  /** Messages whose wording does not follow from `lower`. */
  text: {
    alignedField: string;
    pair: string;
    alignedPair: string;
    couplingPair: string;
    publisher: string;
    alignedPublisher: string;
  };
}
export interface TangentDraft<Owner> {
  readonly project: Project;
  readonly owner: Owner;
  readonly target: Readonly<Point>;
  readonly opposite?: Readonly<Point>;
  validate(): void;
}
export interface TangentDragState<Pick, Owner> {
  context: { readSource(): LiveAuthoringSource; validate(): void };
  pick: Pick;
  target: Point;
  revision: number;
  enabled: boolean;
  policy: number;
  authoring?: boolean;
  authoringPolicy?: number;
  alignedAuthoring?: boolean;
  alignedAuthoringPolicy?: number;
  coupling?: 'independent' | 'aligned';
  couplingRevision?: number;
  preview: TangentDraft<Owner> | null;
}
export type TangentView = {
  origin: Point;
  zoom: number;
  width: number;
  height: number;
};
type View = TangentView & {
  left: number;
  top: number;
  cssWidth: number;
  cssHeight: number;
};
function fieldOf(value: object, key: string, L: string) {
  const d = Object.getOwnPropertyDescriptor(value, key);
  if (!d || !d.enumerable || !('value' in d))
    throw Error(`${L} inputs require original enumerable data fields.`);
  return d.value;
}
function synchronousOf(run: () => void, L: string) {
  const result = run() as unknown;
  if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
    void Promise.resolve(result).catch(() => {});
    throw Error(`${L} admission must be synchronous.`);
  }
}
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);

export type TangentDragOptions<Pick, Owner> = {
  canvas: HTMLCanvasElement;
  state(): TangentDragState<Pick, Owner>;
  view(): TangentView;
  foreground(owner: Owner, point: Readonly<Point>): boolean;
  preview(value: TangentDraft<Owner> | null, live: boolean): void;
  active(value: boolean): void;
  error(cause: unknown): void;
  requestFrame(callback: () => void): number;
  cancelFrame(handle: number): void;
  publish?(pick: Pick, target: Readonly<Point>, validate: () => void): void;
  publishAligned?(pick: Pick, target: Readonly<Point>, validate: () => void): void;
};

/** Private original explicit owner/stored-slot/role capture and coalesced history-free
 * scratch preparation. Each coupling mode requires its own explicit authoring policy
 * and original publisher. */
export function createTangentDrag<
  Pick extends TangentPickBase,
  Owner extends TangentOwnerBase,
  Scope extends TangentScope<Owner>,
>(kind: TangentKind<Owner, Scope>, options: TangentDragOptions<Pick, Owner>) {
  const { canvas, state, view: readView, foreground, preview, active, error } = options;
  const l = kind.lower,
    L = capital(kind.lower),
    T = kind.text;
  const field = (value: object, key: string) => fieldOf(value, key, L);
  const synchronous = (run: () => void) => synchronousOf(run, L);
  type Base = Omit<
    TangentDragState<Pick, Owner>,
    | 'preview'
    | 'authoring'
    | 'authoringPolicy'
    | 'alignedAuthoring'
    | 'alignedAuthoringPolicy'
    | 'coupling'
    | 'couplingRevision'
  > & {
    authoring: boolean;
    authoringPolicy: number;
    alignedAuthoring: boolean;
    alignedAuthoringPolicy: number;
    coupling: 'independent' | 'aligned';
    couplingRevision: number;
    pickStamp: string;
    readSource: TangentDragState<Pick, Owner>['context']['readSource'];
    validateSource: () => void;
  };
  type Gesture = {
    epoch: number;
    base: Base;
    view: View;
    pointer: number;
    start: Point;
    scope: Scope;
    owner: Owner;
    oppositeOwner?: Owner;
    target: Readonly<Point>;
    prior: TangentDraft<Owner> | null;
    preview: TangentDraft<Owner> | null;
    observer?: ResizeObserver;
    expire?: () => void;
  };

  const descriptor = Object.getOwnPropertyDescriptor(options, 'publish');
  if (
    descriptor &&
    (!descriptor.enumerable ||
      !('value' in descriptor) ||
      (descriptor.value !== undefined && typeof descriptor.value !== 'function'))
  )
    throw Error(`${L} authoring requires an original publisher data field.`);
  const publish = descriptor?.value as typeof options.publish;
  const alignedDescriptor = Object.getOwnPropertyDescriptor(options, 'publishAligned');
  if (
    alignedDescriptor &&
    (!alignedDescriptor.enumerable ||
      !('value' in alignedDescriptor) ||
      (alignedDescriptor.value !== undefined && typeof alignedDescriptor.value !== 'function'))
  )
    throw Error(T.alignedField);
  const publishAligned = alignedDescriptor?.value as typeof options.publishAligned;
  let drag: Gesture | undefined, released: Gesture | undefined;
  let epoch = 0,
    capturing = false,
    disposed = false,
    depth = 0;
  let deferred: Gesture | undefined;
  function read() {
    const raw = state();
    if (!raw || typeof raw !== 'object') throw Error(`Choose original ${l} inputs.`);
    const context = field(raw, 'context'),
      pick = field(raw, 'pick'),
      target = field(raw, 'target');
    const revision = field(raw, 'revision'),
      enabled = field(raw, 'enabled'),
      policy = field(raw, 'policy');
    const hasAuthoring = Object.hasOwn(raw, 'authoring'),
      hasAuthoringPolicy = Object.hasOwn(raw, 'authoringPolicy');
    if (hasAuthoring !== hasAuthoringPolicy) throw Error(T.pair);
    const authoring = hasAuthoring ? field(raw, 'authoring') : false,
      authoringPolicy = hasAuthoringPolicy ? field(raw, 'authoringPolicy') : 0;
    const hasAlignedAuthoring = Object.hasOwn(raw, 'alignedAuthoring'),
      hasAlignedAuthoringPolicy = Object.hasOwn(raw, 'alignedAuthoringPolicy');
    if (hasAlignedAuthoring !== hasAlignedAuthoringPolicy) throw Error(T.alignedPair);
    const alignedAuthoring = hasAlignedAuthoring ? field(raw, 'alignedAuthoring') : false,
      alignedAuthoringPolicy = hasAlignedAuthoringPolicy ? field(raw, 'alignedAuthoringPolicy') : 0;
    const hasCoupling = Object.hasOwn(raw, 'coupling'),
      hasCouplingRevision = Object.hasOwn(raw, 'couplingRevision');
    if (hasCoupling !== hasCouplingRevision) throw Error(T.couplingPair);
    const coupling = hasCoupling ? field(raw, 'coupling') : 'independent',
      couplingRevision = hasCouplingRevision ? field(raw, 'couplingRevision') : 0;
    const previous = field(raw, 'preview') as TangentDraft<Owner> | null;
    validateLiveGraphicData({
      pick,
      target,
      revision,
      enabled,
      policy,
      authoring,
      authoringPolicy,
      alignedAuthoring,
      alignedAuthoringPolicy,
      coupling,
      couplingRevision,
    });
    if (
      !context ||
      typeof context !== 'object' ||
      !pick ||
      !target ||
      Reflect.ownKeys(pick).some(
        (k) =>
          !['layerId', 'spanId', kind.ownerField, 'waypointIndex', 'role'].includes(k as string),
      ) ||
      Reflect.ownKeys(target).some((k) => !['x', 'y'].includes(k as string)) ||
      !['layerId', 'spanId', kind.ownerField].every(
        (k) => typeof field(pick, k) === 'string' && field(pick, k).length,
      ) ||
      !Number.isSafeInteger(field(pick, 'waypointIndex')) ||
      field(pick, 'waypointIndex') < 0 ||
      !['incoming', 'outgoing'].includes(field(pick, 'role')) ||
      ![field(target, 'x'), field(target, 'y')].every(Number.isFinite) ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      !Number.isSafeInteger(policy) ||
      policy < 0 ||
      typeof enabled !== 'boolean' ||
      typeof authoring !== 'boolean' ||
      !Number.isSafeInteger(authoringPolicy) ||
      authoringPolicy < 0 ||
      typeof alignedAuthoring !== 'boolean' ||
      !Number.isSafeInteger(alignedAuthoringPolicy) ||
      alignedAuthoringPolicy < 0 ||
      !['independent', 'aligned'].includes(coupling) ||
      !Number.isSafeInteger(couplingRevision) ||
      couplingRevision < 0 ||
      (previous !== null && typeof previous !== 'object')
    )
      throw Error(`Choose finite original ${l} inputs and policy revisions.`);
    const readSource = field(context, 'readSource'),
      validateSource = field(context, 'validate');
    if (typeof readSource !== 'function' || typeof validateSource !== 'function')
      throw Error(`Choose original ${l} source callbacks.`);
    const base: Base = {
      context,
      pick,
      target: { x: target.x, y: target.y },
      revision,
      enabled,
      policy,
      authoring,
      authoringPolicy,
      alignedAuthoring,
      alignedAuthoringPolicy,
      coupling,
      couplingRevision,
      pickStamp: selectionTrajectoryStamp(pick),
      readSource,
      validateSource,
    };
    return { base, previous };
  }
  function view(): View {
    const v = readView();
    validateLiveGraphicData(v);
    const origin = field(v, 'origin');
    const r = canvas.getBoundingClientRect();
    const out = {
      origin: { x: field(origin, 'x'), y: field(origin, 'y') },
      zoom: field(v, 'zoom'),
      width: field(v, 'width'),
      height: field(v, 'height'),
      left: r.left,
      top: r.top,
      cssWidth: r.width,
      cssHeight: r.height,
    };
    validateLiveGraphicData(out);
    if (Math.min(out.zoom, out.width, out.height, out.cssWidth, out.cssHeight) <= 0)
      throw Error(`Invalid ${l} canvas view.`);
    return out;
  }
  function inputs(b: Base, v: View, policy = true, layout = true) {
    const now = read().base;
    if (
      disposed ||
      now.context !== b.context ||
      now.readSource !== b.readSource ||
      now.validateSource !== b.validateSource ||
      now.pick !== b.pick ||
      now.pickStamp !== b.pickStamp ||
      now.revision !== b.revision ||
      now.target.x !== b.target.x ||
      now.target.y !== b.target.y ||
      (kind.couplingIsInput &&
        (now.coupling !== b.coupling || now.couplingRevision !== b.couplingRevision)) ||
      (policy &&
        (!now.enabled ||
          now.policy !== b.policy ||
          now.authoring !== b.authoring ||
          now.authoringPolicy !== b.authoringPolicy ||
          now.alignedAuthoring !== b.alignedAuthoring ||
          now.alignedAuthoringPolicy !== b.alignedAuthoringPolicy ||
          now.coupling !== b.coupling ||
          now.couplingRevision !== b.couplingRevision)) ||
      (layout && JSON.stringify(view()) !== JSON.stringify(v))
    )
      throw Error(`The original ${l} inputs, policy or view changed.`);
  }
  function assert(g: Gesture, captured = true, source = true) {
    const check = () => {
      inputs(g.base, g.view);
      if (
        (captured && g.epoch !== epoch) ||
        read().previous !== g.preview ||
        (captured ? drag !== g || !canvas.hasPointerCapture(g.pointer) : released !== g)
      )
        throw Error(`The ${l} capture changed.`);
    };
    check();
    if (source) {
      synchronous(g.base.validateSource);
      g.scope.assertCurrent();
    }
    check();
  }
  function report(cause: unknown) {
    try {
      error(cause);
    } catch {
      /* Cleanup already ran. */
    }
  }
  function restore(g: Gesture) {
    const shown = () => {
      try {
        return read().previous === g.preview;
      } catch {
        return false;
      }
    };
    try {
      if (!shown()) return; // A newer independent preview owns the display.
      // Independent numeric previews do not inherit this gesture's layout or
      // policy. Gesture-owned priors still enforce their own captured lifetime.
      inputs(g.base, g.view, false, false);
      synchronous(g.base.validateSource);
      synchronous(() => g.prior?.validate());
      // Prior admission is a callback boundary: it cannot publish a numeric
      // preview after changing the original source, even on cancellation.
      synchronous(g.base.validateSource);
      inputs(g.base, g.view, false, false);
      if (!shown()) return; // Prior validation may publish a newer numeric preview.
      preview(g.prior, false);
    } catch {
      if (shown()) preview(null, false);
    } finally {
      g.scope.dispose();
    }
  }
  function cleanup(g: Gesture) {
    task.cancel();
    if (drag === g) drag = undefined;
    if (released === g) released = undefined;
    g.observer?.disconnect();
    if (canvas.hasPointerCapture(g.pointer)) canvas.releasePointerCapture(g.pointer);
    try {
      active(false);
    } catch (cause) {
      report(cause);
    }
  }
  function cancel() {
    epoch++;
    const g = drag ?? released;
    if (!g) return;
    g.expire?.();
    cleanup(g);
    if (depth) deferred = g;
    else restore(g);
  }
  function work<T>(run: () => T) {
    depth++;
    try {
      return run();
    } finally {
      if (!--depth && deferred) {
        const g = deferred;
        deferred = undefined;
        restore(g);
      }
    }
  }
  function fail(g: Gesture, cause: unknown) {
    if (drag === g || released === g) cancel();
    report(cause);
  }
  function offer(g: Gesture, target: Readonly<Point>, captured: boolean, current = () => true) {
    work(() => {
      const admit = () => {
        if (!current() || g.target !== target) throw Error(`${L} target was superseded.`);
        assert(g, captured);
      };
      admit();
      const project =
        g.base.coupling === 'aligned'
          ? kind.preparePairs([{ owner: g.owner, target }], {
              coupling: 'aligned',
              validate: admit,
            })
          : kind.preparePositions([{ owner: g.owner, target }], { validate: admit });
      const stamp = selectionTrajectoryStamp(project);
      admit();
      let opposite: Readonly<Point> | undefined;
      if (g.base.coupling === 'aligned') {
        const r = g.oppositeOwner!,
          path = project.layers
            .find((l) => l.id === r.layerId)!
            .liveMotionSpans!.find((s) => s.id === r.spanId)!.path!,
          point =
            r.role === 'incoming'
              ? path.waypointIncoming![r.waypointIndex]
              : path.waypointTangents![r.waypointIndex + 1];
        opposite = Object.freeze({ x: r.anchor.x + point.x, y: r.anchor.y + point.y });
      }
      // A retained draft owns its source/inputs and candidate, never a public
      // proposed point. Keep this closure free of prior-preview chains.
      const { base, view: frozenView, scope, owner } = g;
      let valid = true;
      const proposal: TangentDraft<Owner> = Object.freeze({
        project,
        owner,
        target,
        ...(opposite ? { opposite } : {}),
        validate() {
          if (!valid) throw Error(`${L} draft was discarded.`);
          inputs(base, frozenView);
          synchronous(base.validateSource);
          scope.assertCurrent();
          inputs(base, frozenView);
          validateLiveGraphicData(project);
          if (!valid || selectionTrajectoryStamp(project) !== stamp)
            throw Error(`The ${l} draft candidate changed.`);
        },
      });
      proposal.validate();
      admit();
      g.expire?.();
      g.expire = () => {
        valid = false;
      };
      g.preview = proposal;
      preview(proposal, captured);
      admit();
      proposal.validate();
      if (read().previous !== proposal) throw Error(`${L} preview publication changed.`);
    });
  }
  const task = createLatestFrameTask<{ gesture: Gesture; target: Readonly<Point> }>({
    // Native events do not stamp/clone/compile the whole source. Original
    // source admission happens in the one latest-target task and on release.
    admit(value) {
      assert(value.gesture, true, false);
      return { ...value };
    },
    run({ gesture, target }, current) {
      offer(gesture, target, true, current);
    },
    onError(cause, { gesture }) {
      fail(gesture, cause);
    },
    requestFrame: options.requestFrame,
    cancelFrame: options.cancelFrame,
  });
  function down(e: PointerEvent): boolean {
    if (capturing || depth) {
      epoch++;
      if (depth) cancel();
      return false;
    }
    if (disposed || drag || e.button !== 0 || !e.isPrimary || e.pointerType === 'touch')
      return false;
    capturing = true;
    let scope: Scope | undefined;
    try {
      // Policy/target/pick revisions precede layout and private source reads.
      const owned = ++epoch;
      const { base, previous } = read();
      if (!base.enabled) return false;
      if (base.coupling === 'independent' && base.authoring && typeof publish !== 'function')
        throw Error(T.publisher);
      if (
        base.coupling === 'aligned' &&
        base.alignedAuthoring &&
        typeof publishAligned !== 'function'
      )
        throw Error(T.alignedPublisher);
      const v = view();
      let initial = true;
      const check = () => {
        if (initial && owned !== epoch) throw Error(`${L} initial capture changed.`);
        inputs(base, v);
        synchronous(base.validateSource);
        inputs(base, v);
      };
      check();
      if (
        ![e.clientX, e.clientY, e.pointerId].every(Number.isFinite) ||
        !Number.isSafeInteger(e.pointerId)
      )
        throw Error(`Invalid ${l} pointer.`);
      if (
        e.clientX < v.left ||
        e.clientX >= v.left + v.cssWidth ||
        e.clientY < v.top ||
        e.clientY >= v.top + v.cssHeight
      )
        return false;
      scope = kind.capture(() => {
        check();
        const source = base.readSource();
        check();
        return source;
      });
      const owner = scope.resolve(
        base.pick.layerId,
        base.pick.spanId,
        field(base.pick, kind.ownerField),
        base.pick.waypointIndex,
        base.pick.role,
      );
      const oppositeOwner =
        base.coupling === 'aligned'
          ? scope.resolve(
              owner.layerId,
              owner.spanId,
              (owner as unknown as Record<string, string>)[kind.ownerField],
              owner.waypointIndex,
              owner.role === 'incoming' ? 'outgoing' : 'incoming',
            )
          : undefined;
      const screen = {
        x: v.left + ((owner.point.x * v.zoom + v.origin.x) * v.cssWidth) / v.width,
        y: v.top + ((owner.point.y * v.zoom + v.origin.y) * v.cssHeight) / v.height,
      };
      if (Math.hypot(e.clientX - screen.x, e.clientY - screen.y) > 9) return false;
      const point = Object.freeze({
        x: (((e.clientX - v.left) * v.width) / v.cssWidth - v.origin.x) / v.zoom,
        y: (((e.clientY - v.top) * v.height) / v.cssHeight - v.origin.y) / v.zoom,
      });
      if (foreground(owner, point) !== true) throw Error(`Foreground artwork owns this ${l}.`);
      check();
      scope.assertCurrent();
      check();
      const g: Gesture = {
        epoch: owned,
        base,
        view: v,
        pointer: e.pointerId,
        start: { x: e.clientX, y: e.clientY },
        scope,
        owner,
        oppositeOwner,
        target: owner.point,
        prior: previous,
        preview: previous,
      };
      canvas.focus({ preventScroll: true });
      check();
      released = undefined;
      drag = g;
      scope = undefined;
      canvas.setPointerCapture(g.pointer);
      assert(g);
      g.observer = new ResizeObserver(changed);
      g.observer.observe(canvas);
      active(true);
      assert(g);
      initial = false;
      e.preventDefault();
      return true;
    } catch (cause) {
      // A rejected initial pick does not own an older released proposal.
      // Retain it only after its own source/input/view admission; a newly
      // acquired gesture still cancels/restores through the normal lifetime.
      if (drag) cancel();
      else changed();
      report(cause);
      return false;
    } finally {
      scope?.dispose();
      capturing = false;
    }
  }
  function update(e: PointerEvent, finishing: boolean): boolean {
    // Capture has already cleared during synchronous release publication.
    // Reentrant delivery from the owned pointer still invalidates that work.
    if (depth && released?.pointer === e.pointerId) {
      cancel();
      return true;
    }
    const g = drag;
    if (!g || e.pointerId !== g.pointer) return false;
    if (depth) {
      cancel();
      return true;
    }
    try {
      assert(g, true, false);
      let dx = ((e.clientX - g.start.x) * g.view.width) / g.view.cssWidth / g.view.zoom;
      let dy = ((e.clientY - g.start.y) * g.view.height) / g.view.cssHeight / g.view.zoom;
      if (e.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      const target = Object.freeze({ x: g.owner.point.x + dx, y: g.owner.point.y + dy });
      if (![target.x, target.y, dx, dy].every(Number.isFinite))
        throw Error(`${L} pointer target overflows.`);
      g.target = target;
      const zero = target.x === g.owner.point.x && target.y === g.owner.point.y;
      if (finishing) {
        // Clear native ownership before any fresh all-request preparation.
        cleanup(g);
        released = g;
        if (zero) {
          cancel();
          return true;
        }
        assert(g, false);
        const publisher =
          g.base.coupling === 'aligned'
            ? g.base.alignedAuthoring && publishAligned
            : g.base.authoring && publish;
        if (publisher) {
          work(() => {
            const admit = () => assert(g, false);
            admit();
            // The original publisher freshly owns root/index/role and the full
            // document transaction; a public scratch pose never owns writes.
            synchronous(() => publisher(g.base.pick, target, admit));
            g.expire?.();
            if (released === g) released = undefined;
            g.scope.dispose();
          });
        } else offer(g, target, false);
      } else if (zero) {
        task.cancel();
        g.expire?.();
        if (read().previous === g.preview) {
          synchronous(() => g.prior?.validate());
          assert(g);
          preview(g.prior, true);
          g.preview = g.prior;
        }
      } else task.request({ gesture: g, target });
      e.preventDefault();
      return true;
    } catch (cause) {
      fail(g, cause);
      return true;
    }
  }
  function changed() {
    const g = drag ?? released;
    if (!g) return;
    try {
      assert(g, !!drag);
      synchronous(() => g.preview?.validate());
      // Preview admission is a callback boundary; retention also requires
      // fresh enclosing source/input/native ownership after it returns.
      assert(g, !!drag);
    } catch {
      cancel();
    }
  }
  const lost = (e: PointerEvent) => {
    if (drag?.pointer === e.pointerId) cancel();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && drag) {
      e.preventDefault();
      cancel();
    }
  };
  canvas.addEventListener('lostpointercapture', lost);
  window.addEventListener('scroll', changed, true);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', key);
  return {
    down,
    move: (e: PointerEvent) => update(e, false),
    up: (e: PointerEvent) => update(e, true),
    cancel,
    changed,
    dispose() {
      if (disposed) return;
      cancel();
      disposed = true;
      task.dispose();
      canvas.removeEventListener('lostpointercapture', lost);
      window.removeEventListener('scroll', changed, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key);
    },
  };
}
