<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { toolWindowPlace } from './frame-picker-window';
  import type { CurveEdit } from './camera-curve-editor';
  import FramePickerSurface from './FramePickerSurface.svelte';
  import CameraSurface from './CameraSurface.svelte';
  import {
    observerPose,
    type PreviewMeta,
    type PreviewFrame,
    type PreviewDraft,
    detachPreview,
    type ControlUpdate,
    type PreviewState,
    type WindowPlace,
  } from './camera-preview';
  import type { CameraPrefs } from './camera-controls';
  import { defaultCamera, sceneCamera, type Camera } from '../../../packages/document/src/camera';
  import type { Project } from '../../../packages/document/src';

  let {
    project,
    frame,
    prefs,
    revision,
    observer,
    desktop,
    close,
    apply,
    applyCurve,
    busy,
    clocks,
    failed,
    tracks,
    draft,
    sampled,
    placements,
    navigate,
  }: {
    sampled?: PreviewFrame['sampled'];
    placements?: PreviewFrame['placements'];
    navigate?: (pose?: Camera) => void;
    project: Project;
    frame: number;
    prefs: CameraPrefs;
    revision: number;
    observer: boolean;
    desktop: boolean;
    close: () => void;
    apply: (pose: Camera) => void;
    applyCurve: (edit: CurveEdit) => void;
    busy: boolean;
    clocks?: Record<string, number>;
    failed: (message: string) => void;
    tracks?: PreviewFrame['tracks'];
    draft?: PreviewDraft;
  } = $props();
  let remote = $state.raw<ReturnType<typeof detachPreview>>();
  let opening = $state(true);
  // Only detach on a fresh open. Dock and native window failures stay in the editor.
  onMount(() => {
    if (desktop) detach(toolWindowPlace(observer ? 'observer' : 'camera'));
    opening = false;
  });
  let ready = $state(false),
    local = $state.raw<ControlUpdate>();

  const shot = $derived(sceneCamera(project, frame));
  const version = $derived(
    [
      project.id,
      project.scenes?.activeId,
      ...(observer ? [] : [frame, revision, shot.layer?.id]),
    ].join('/'),
  );
  const home = $derived(observer ? observerPose(project.width) : defaultCamera);
  const view = $derived<PreviewState>({
    home,
    prefs,
    version,
    frame,
    disabled: !observer && (busy || !!shot.layer?.locked),
    pose:
      local?.version === version ? local.pose : observer ? home : (draft?.camera ?? shot.camera),
  });
  function update(next: ControlUpdate) {
    if (next.version !== version || view.disabled) return;
    if (observer) local = next;
    else {
      navigate?.(next.finish ? undefined : next.pose);
      if (next.finish && JSON.stringify(shot.camera) !== JSON.stringify(next.pose))
        apply(next.pose);
    }
  }
  $effect(() => {
    void version;
    void view.disabled;
    void remote;
    return () => navigate?.();
  });
  function detach(place: WindowPlace) {
    ready = false;
    remote = detachPreview(
      place,
      observer,
      desktop,
      (event) => {
        if (event.data.type === 'ready') ready = true;
        if (event.data.type === 'move') update(event.data.value);
        if (event.data.type === 'curve' && observer) {
          const sender = remote;
          applyCurve(event.data.value);
          // Publish the scene update first. A rejected edit also needs a reply.
          void tick().then(() => sender?.send({ type: 'curveDone' }));
        }
        if (event.data.type === 'error') failed(event.data.message);
      },
      (dock) => {
        remote = undefined;
        ready = false;
        if (!dock) close();
      },
      failed,
    );
  }
  const exposure = $derived({ frame, clocks, tracks, revision, sampled, placements });
  const meta = $derived<PreviewMeta>({
    view,
    observer,
    shot: draft?.camera ?? shot.camera,
    cameraLayerId: shot.layer?.id,
    pathLocked: busy || !!shot.layer?.locked,
    draft,
  });
  // Deliver a coherent pose in one message. Navigation and scrubbing need
  // only metadata. Reuse the detached window's scene and textures until edited.
  let sent: { project: Project; exposure: PreviewFrame } | undefined;
  $effect(() => {
    if (!remote || !ready) {
      sent = undefined;
      return;
    }
    const sceneChanged = sent?.project !== project || sent.exposure.revision !== revision;
    remote.send({
      type: 'preview',
      project: sceneChanged ? untrack(() => $state.snapshot(project)) : undefined,
      exposure: sceneChanged || sent?.exposure !== exposure ? $state.snapshot(exposure) : undefined,
      meta: $state.snapshot(meta),
    });
    sent = { project, exposure };
  });
  onDestroy(() => untrack(() => remote?.shutdown()));
</script>

{#if !opening && !remote}
  <FramePickerSurface title={observer ? '3D Preview' : 'Camera Preview'} {close} {detach}>
    <CameraSurface {project} {meta} {exposure} finish={update} {applyCurve} {failed} />
  </FramePickerSurface>
{/if}
