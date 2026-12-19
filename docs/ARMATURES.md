# Bones, armatures and pose layers

Splash Animator's Bone tool works like the Bone tool in Flash / Adobe Animate.

## Using it

- **Bone tool (M).** Press on a symbol instance or drawing object and drag to another one: the
  two are joined by a bone and move to a new armature (pose) layer above their layer. Drag from a
  bone's tail joint to add a child bone, ending on more artwork to bring it into the armature.
- **Shape bones.** Press inside a drawing and release without another piece of artwork under the
  pointer to give the drawing bones it bends with. On a Merge Drawing layer the whole frame's
  drawing gets the bones. Add more bones from the tail joint to make a bendable chain.
- **Posing.** With the Selection tool (or the Bone tool on a bone's body), drag a bone or the
  artwork it moves: the chain bends with inverse kinematics while the root stays put. Shift-drag
  turns only that bone. Drag the root joint to move the whole armature. Posing on a frame that
  has no pose keyframe adds one; the frames in between turn every joint smoothly, eased by the
  span's Ease setting or its easing curve.
- **Armature panel.** Shown while an armature layer is active: pick a bone, rename it, set its
  angle at this frame, switch joint rotation off, constrain it to a minimum and maximum angle,
  delete it (Delete key with the Bone tool), set the pose span's ease or clear a pose keyframe.
- **Joint translation.** Turn on X and/or Y translation for a bone to let IK slide its joint
  along the parent bone's axes (the stage's for the root), within a minimum and maximum.
- **Pins.** A pinned bone keeps its tail where it is while you drag other bones: the pinned
  branch bends to stay put, and dragging below a pin leaves the bones above it alone. Pins show
  as squares on the stage. Drag a pinned bone itself to move it.
- **Springs.** Spring strength (0 is off) and damping make a bone trail the motion of its
  parents and settle after the last pose keyframe; the layer's frames run on past the last pose
  until the bone comes to rest. The stage overlay shows the pose keys' targets.
- **Drawing on pose layers.** Any tool can edit a frame of a pose layer: paint, transforms, new
  artwork and deletions go back into the rig's rest artwork, so every frame updates. Artwork that
  follows a bone moves back through that bone's pose; bendable drawings are unbent; new artwork
  follows the nearest bone.
- **Timeline commands.** They work like they do on a tween span. Insert frame (F5) and remove
  frames stretch or shrink the span and move the pose keyframes after them. Keyframe (F6) inside
  the span adds a pose keyframe holding the pose at that frame. Blank keyframe (F7) ends the span
  there: the frames after it are ordinary frames, drawn like any other blank keyframe. Dragging a
  pose keyframe along the timeline moves it, and undo/redo restore the span with the frames.
  Duplicating an armature layer copies its rig with new artwork ids and a "copy" name.
- **Easing curves.** Expand the pose layer's lanes (▸ in its timeline header, or right-click a
  span and choose Edit pose easing curve) to get a Pose easing lane, the same curve editor and
  presets tween spans use. The right-click Pose easing menu applies a preset directly. A curve
  replaces the span's numeric Ease, and setting Ease again replaces the curve.
- **Inside symbols.** Armatures work in a symbol's timeline too; the rig is saved on the
  symbol's layer.
- **Timeline.** A pose layer's span is drawn in violet with a diamond on each pose keyframe.

Deleting the first (root) bone removes the armature; the layer keeps its animation as ordinary
keyframes.

## Data model

An armature is saved on its layer as `layer.armature` (see
`packages/document/src/armature.ts`):

| field      | meaning |
|------------|---------|
| `bones`    | Rest pose. Each bone has a head (`x`, `y`), a direction `angle` (degrees, clockwise from +x), a `length`, an optional `parentId`, and joint settings `fixed`, `minAngle`, `maxAngle`, `pinned`, `slideX`/`slideY` (`{ min, max }` translation range) and `spring` (`{ strength, damping }`, 0 to 100). Parents come before children; the first bone is the root. |
| `artwork`  | The rigged artwork in its rest pose. |
| `bindings` | `{ shapeId, boneId }`: artwork that follows a bone rigidly (instances, objects). |
| `skins`    | `{ shapeId, boneIds }`: drawings whose points bend with those bones. Weights are worked out from the rest geometry when the pose is applied, so they are not saved. |
| `poses`    | Pose keyframes: `{ frame, x, y, angles, shifts?, ease?, curve? }`. `ease` (-100 to 100) or `curve` (a timeline `MotionEase`, as tweens use) eases the span that starts at the key; a key never has both. `x`, `y` place the root head; `angles` has one entry per bone, the root's stage angle followed by each bone's angle relative to its parent; `shifts` holds each joint's translation as `[x0, y0, x1, y1, ...]` when any joint has slid. |
| `end`      | First frame after the armature's span, when it ends before the timeline does. |

A pose is only a position and one number per bone, so per-frame rig data stays small. The
layer's `keys` are generated from this record by `bakeArmatureLayer`
(`packages/geometry/src/armature.ts`) whenever the rig or a pose changes, which lets playback,
export, onion skins and every other reader treat the layer as ordinary keyframes. Keys outside
the span (before the first pose key, or from `end` on) are the layer's own and are kept by the
bake. After any timeline command, `reconcileArmatures` compares the layer's keys with the ones
before the command and moves the pose keys and `end` to follow (`followTimelineEdit`).

## Driving rigs from code

All rig math lives in one self-contained function, `armatureKernel()` in
`packages/geometry/src/armature-kernel.ts`. The editor uses it, and the script runtime embeds the
same source in its sandbox, so a pose computed in a script matches the editor exactly. Its
`poseSession` is the pose API both sides share.

### In frame scripts

`stage.getArmature(name, layerId?)` returns the armature on the current frame (or `undefined`):

```js
const arm = stage.getArmature('Armature');
arm.bones;                               // ['Bone_1', 'Bone_2', ...]
arm.rotate('Bone_1', 5);                 // turn a joint (limits still apply)
arm.reach('Bone_2', { x: 300, y: 120 }); // IK; pins hold unless { ignorePins: true }
arm.aim('Bone_3', { x: 0, y: 0 });
arm.slide('Bone_2', 10, 0);              // joints with translation on
arm.moveTo(200, 150);                    // move the root joint
arm.tail('Bone_2'); arm.worldAngle('Bone_1'); arm.pose();
arm.reset();                             // follow the timeline again
```

A scripted pose overrides the timeline's pose for that armature on every frame until `reset()`,
and the next frame's script continues from it. It is kept in script state under
`$splashArmaturePoses` and shown by the Script Preview (`applyStageArmatures` in
`packages/scripting/src/stage-armature.ts`). Script replays (replay HTML and replay video)
record each tick's scripted poses as `armaturePoses` on the presentation pose; the web exporter
compiles each distinct pose once and swaps it in for the armature layer on those ticks
(`packages/animation/src/armature-replay.ts`, `armatureVariants` in `packages/export-web`).
Scripts reach armatures on the main timeline; armatures inside symbols play their timeline poses.

### In the Splash player

Test Movie and the Splash exports run scripts in `packages/player`. There every timeline, also one
inside a symbol, has `getArmature(name)` (`packages/player/src/runtime/armature.ts`). It uses the
same kernel. The bones are only published when a script mentions `getArmature`.

### In editor code

`packages/geometry/src/rig.ts` wraps the same session for editor-side code:

```ts
import { createRig } from '../packages/geometry/src/rig';

const rig = createRig(layer.armature!);
rig.bones;                       // [{ id, name, parent, length, fixed, limits, pinned, slideX, slideY, spring }]
const pose = rig.poseAt(12);     // a pose session from the pose keys at frame 13 (shownAt adds springs)
pose.rotate('Upper arm', 20);    // turn a joint (degrees, relative to its parent)
pose.reach('Hand', { x: 300, y: 120 }); // IK: bend the chain so the hand's tail reaches the point
pose.aim('Head', { x: 0, y: 0 });       // point one bone without moving its parents
pose.moveTo(200, 150);           // move the root joint
pose.tail('Hand');               // read placements: head(), tail(), angle(), worldAngle(), offset()
pose.artwork();                  // the posed artwork as vectors
layer.armature = rig.withPose(pose.toKey(12, 50)); // write a pose keyframe (ease 50)
// then re-bake: bakeArmatureLayer(layer, duration)
```

Lower-level building blocks in `armature.ts`: `solveForward` (forward kinematics), `solveReach`
(constrained CCD inverse kinematics with joint translation and pins), `solveAim`, `poseAt`
(interpolated pose at a frame), `armatureFramePoses`/`poseAtFrame` (with springs),
`createArmaturePoser` (pose to artwork) and `bakeArmatureLayer`. Authoring operations (create an
armature, add or delete bones, joint settings, pose keys, ease and curves, absorbing artwork edits,
following frame inserts) are in `armature-edit.ts`; each returns new layers and never changes
its input.
