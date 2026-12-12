<script lang="ts">
  import type { Armature, ArmaturePose } from '../../../packages/document/src';
  import { armatureSpan } from '../../../packages/geometry/src/armature';
  import type { BoneSettings } from '../../../packages/geometry/src/armature-edit';
  import { PropBool, PropButton, PropButtons, PropChoice, PropGroup, PropHelp, PropNote, PropNumber, PropText } from './properties';

  // Flash's Property inspector for bones and pose layers: the selected bone's name, its joint
  // rotation switch and limits, joint translation, pin and spring, its angle in the current pose,
  // and the ease of the pose span.
  let {
    armature,
    frame,
    duration,
    pose,
    selected,
    disabled,
    select,
    settings,
    setAngle,
    ease,
    clear,
    remove,
  }: {
    armature: Armature;
    frame: number;
    duration: number;
    pose: ArmaturePose | undefined;
    selected: string | undefined;
    disabled: boolean;
    select: (bone: string | undefined) => void;
    settings: (bone: string, settings: BoneSettings) => void;
    setAngle: (bone: string, degrees: number) => void;
    ease: (value: number) => void;
    clear: () => void;
    remove: (bone: string) => void;
  } = $props();

  const index = $derived(armature.bones.findIndex(bone => bone.id === selected));
  const bone = $derived(index >= 0 ? armature.bones[index] : undefined);
  const span = $derived(armatureSpan(armature, duration));
  const poseKey = $derived(armature.poses.find(item => item.frame === frame));
  const spanStart = $derived([...armature.poses].reverse().find(item => item.frame <= frame));
  const round = (value: number) => Math.round(value * 100) / 100;
</script>

<PropNote tone="status">{armature.name} · {armature.bones.length} {armature.bones.length === 1 ? 'bone' : 'bones'} ·
  frames {span.start + 1}–{span.end}</PropNote>
<PropChoice label="Bone" ariaLabel="Selected bone" tooltip="The bone to edit. You can also click a bone on the stage."
  {disabled} value={selected ?? ''} options={[{ value: '', label: 'None' }, ...armature.bones.map(item => ({ value: item.id, label: item.name }))]}
  onchange={value => select(value || undefined)} />
{#if bone}
  {#key bone.id}
    <PropText label="Name" ariaLabel="Bone name" tooltip="Scripts find bones by this name." {disabled} value={bone.name} maxLength={200}
      onchange={name => settings(bone.id, { name })} />
    {#if pose}
      <PropNumber label={bone.parentId ? 'Angle' : 'Angle on stage'} ariaLabel="Bone angle" unit="°" step={1}
        tooltip={bone.parentId ? 'Rotation relative to the parent bone at this frame. Changing it sets a pose keyframe here.'
          : 'Rotation of the root bone at this frame. Changing it sets a pose keyframe here.'}
        {disabled} value={round(pose.angles[index])} onchange={value => setAngle(bone.id, value)} />
    {/if}
    <PropGroup title="Joint: rotation">
      <PropBool label="Enable" ariaLabel="Joint rotation enabled" tooltip="When off, IK never turns this joint."
        {disabled} checked={!bone.fixed} onchange={checked => settings(bone.id, { fixed: !checked })} />
      <PropBool label="Constrain" ariaLabel="Constrain joint rotation" tooltip="Keep the joint angle between a minimum and a maximum."
        disabled={disabled || !!bone.fixed} checked={bone.minAngle !== undefined}
        onchange={checked => settings(bone.id, { limits: checked ? { min: -45, max: 45 } : null })} />
      {#if bone.minAngle !== undefined && bone.maxAngle !== undefined}
        <PropNumber label="Min" ariaLabel="Joint minimum angle" unit="°" min={-360} max={360} {disabled} value={bone.minAngle}
          tooltip="Smallest angle relative to the parent bone (to the stage for the root)."
          onchange={value => settings(bone.id, { limits: { min: value, max: Math.max(value, bone.maxAngle!) } })} />
        <PropNumber label="Max" ariaLabel="Joint maximum angle" unit="°" min={-360} max={360} {disabled} value={bone.maxAngle}
          tooltip="Largest angle relative to the parent bone (to the stage for the root)."
          onchange={value => settings(bone.id, { limits: { min: Math.min(value, bone.minAngle!), max: value } })} />
      {/if}
    </PropGroup>
    {#each [['X', 'slideX'], ['Y', 'slideY']] as const as [axis, field] (field)}
      {@const range = bone[field]}
      <PropGroup title={`Joint: ${axis} translation`}>
        <PropBool label="Enable" ariaLabel={`Joint ${axis} translation enabled`}
          tooltip={`Let IK slide this joint along its parent's ${axis} axis${bone.parentId ? '' : ' (the stage for the root)'}.`}
          {disabled} checked={!!range} onchange={checked => settings(bone.id, { [field]: checked ? { min: -20, max: 20 } : null })} />
        {#if range}
          <PropNumber label="Min" ariaLabel={`Joint ${axis} translation minimum`} unit="px" min={-10000} max={10000} {disabled} value={range.min}
            tooltip="Furthest the joint slides back from where it was drawn."
            onchange={value => settings(bone.id, { [field]: { min: Math.min(0, value), max: range.max } })} />
          <PropNumber label="Max" ariaLabel={`Joint ${axis} translation maximum`} unit="px" min={-10000} max={10000} {disabled} value={range.max}
            tooltip="Furthest the joint slides forward from where it was drawn."
            onchange={value => settings(bone.id, { [field]: { min: range.min, max: Math.max(0, value) } })} />
        {/if}
      </PropGroup>
    {/each}
    <PropGroup title="Pin and spring">
      <PropBool label="Pin" ariaLabel="Pin bone" tooltip="Keep this bone's tail in place while you drag other bones. Bones above a pin hold still."
        {disabled} checked={!!bone.pinned} onchange={checked => settings(bone.id, { pinned: checked })} />
      <PropNumber label="Strength" ariaLabel="Spring strength" min={0} max={100} step={1} int scrub {disabled}
        value={bone.spring?.strength ?? 0}
        tooltip="Spring: 0 is off. Higher values make the bone follow its pose more stiffly; it trails motion and settles after the last pose."
        onchange={value => settings(bone.id, { spring: value > 0 ? { strength: value, damping: bone.spring?.damping ?? 50 } : null })} />
      {#if bone.spring}
        <PropNumber label="Damping" ariaLabel="Spring damping" min={0} max={100} step={1} int scrub {disabled}
          value={bone.spring.damping} tooltip="How quickly the spring stops bouncing: 0 bounces longest, 100 settles without overshoot."
          onchange={value => settings(bone.id, { spring: { strength: bone.spring!.strength, damping: value } })} />
      {/if}
    </PropGroup>
    <PropButton wide variant="danger" {disabled} tooltip="Delete this bone and the bones below it (Delete). Deleting the first bone removes the armature and keeps its frames."
      onclick={() => remove(bone.id)}>Delete bone</PropButton>
  {/key}
{/if}
<PropGroup title="Pose">
  {#if spanStart}
    <PropNumber label="Ease" ariaLabel="Pose span ease" min={-100} max={100} step={1} int scrub {disabled}
      value={spanStart.ease ?? 0} tooltip="Ease of the span from this pose keyframe: negative eases in, positive eases out."
      onchange={ease} />
    {#if spanStart.curve}
      <PropNote tone="status">This span uses a custom easing curve from the timeline's Pose easing lane. Setting Ease here replaces it.</PropNote>
    {/if}
  {/if}
  <PropButtons>
    <PropButton tooltip="Remove the pose keyframe on this frame." onclick={clear}
      disabled={disabled || !poseKey || poseKey === armature.poses[0]}>Clear pose</PropButton>
  </PropButtons>
  <PropHelp>Drag bones on the stage to pose. A pose on a new frame adds a pose keyframe; the frames between pose keyframes turn each joint smoothly. Open the layer's lanes in the timeline (▸) to shape the easing curve of each span.</PropHelp>
</PropGroup>
