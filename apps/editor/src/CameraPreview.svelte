<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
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
    busy,
    clocks,
    failed,
    tracks,
    draft,
  }: {
    project: Project;
    frame: number;
    prefs: CameraPrefs;
    revision: number;
    observer: boolean;
    desktop: boolean;
    close: () => void;
    apply: (pose: Camera) => void;
    busy: boolean;
    clocks?: Record<string, number>;
    failed: (message: string) => void;
    tracks?: PreviewFrame['tracks'];
    draft?: PreviewDraft;
  } = $props();
  let remote = $state.raw<ReturnType<typeof detachPreview>>();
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
    if (!observer && next.finish) {
      local = undefined;
      if (JSON.stringify(shot.camera) !== JSON.stringify(next.pose)) apply(next.pose);
    } else local = next;
  }
  function detach(place: WindowPlace) {
    ready = false;
    remote = detachPreview(
      place,
      observer,
      desktop,
      (event) => {
        if (event.data.type === 'ready') ready = true;
        if (event.data.type === 'move') update(event.data.value);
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
  const exposure = $derived({ frame, clocks, tracks, revision });
  const meta = $derived<PreviewMeta>({ view, observer, shot: draft?.camera ?? shot.camera, draft });
  // A detached window owns its GPU and input loop. Keep scene transfers
  // separate from the small messages produced during a property scrub.
  $effect(() => {
    if (!remote || !ready) return;
    const source = project;
    void revision;
    remote.send({ type: 'scene', project: untrack(() => $state.snapshot(source)) });
  });
  $effect(() => {
    if (remote && ready) remote.send({ type: 'frame', exposure: $state.snapshot(exposure) });
  });
  $effect(() => {
    if (remote && ready) remote.send({ type: 'view', meta: $state.snapshot(meta) });
  });
  onDestroy(() => untrack(() => remote?.shutdown()));
</script>

{#if !remote}
  <FramePickerSurface title={observer ? '3D Preview' : 'Camera Preview'} {close} {detach}>
    <CameraSurface {project} {meta} {exposure} finish={update} {failed} />
  </FramePickerSurface>
{/if}
