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
  span's Ease setting.
- **Armature panel.** Shown while an armature layer is active: pick a bone, rename it, set its
  angle at this frame, switch joint rotation off, constrain it to a minimum and maximum angle,
  delete it (Delete key with the Bone tool), set the pose span's ease or clear a pose keyframe.
- **Timeline.** A pose layer's span is drawn in violet with a diamond on each pose keyframe.

Deleting the first (root) bone removes the armature; the layer keeps its animation as ordinary
keyframes.

## Data model

An armature is saved on its layer as `layer.armature` (see
`packages/document/src/armature.ts`):

| field      | meaning |
|------------|---------|
| `bones`    | Rest pose. Each bone has a head (`x`, `y`), a direction `angle` (degrees, clockwise from +x), a `length`, an optional `parentId`, and joint settings `fixed`, `minAngle`, `maxAngle`. Parents come before children; the first bone is the root. |
| `artwork`  | The rigged artwork in its rest pose. |
| `bindings` | `{ shapeId, boneId }`: artwork that follows a bone rigidly (instances, objects). |
| `skins`    | `{ shapeId, boneIds }`: drawings whose points bend with those bones. Weights are worked out from the rest geometry when the pose is applied, so they are not saved. |
| `poses`    | Pose keyframes: `{ frame, x, y, angles, ease? }`. `x`, `y` place the root head; `angles` has one entry per bone, the root's stage angle followed by each bone's angle relative to its parent. |
| `end`      | First frame after the armature's span, when it ends before the timeline does. |

A pose is only a position and one number per bone, so per-frame rig data stays small. The
layer's `keys` are generated from this record by `bakeArmatureLayer`
(`packages/geometry/src/armature.ts`) whenever the rig or a pose changes, which lets playback,
export, onion skins and every other reader treat the layer as ordinary keyframes.

## Driving rigs from code

`packages/geometry/src/rig.ts` is the code-facing API. The editor's Bone tool goes through the
same functions, and it is the surface intended for the scripting runtime:

```ts
import { createRig } from '../packages/geometry/src/rig';

const rig = createRig(layer.armature!);
rig.bones;                       // [{ id, name, parent, length, fixed, limits }]
const pose = rig.poseAt(12);     // a pose session starting from what frame 13 shows
pose.rotate('Upper arm', 20);    // turn a joint (degrees, relative to its parent)
pose.reach('Hand', { x: 300, y: 120 }); // IK: bend the chain so the hand's tail reaches the point
pose.aim('Head', { x: 0, y: 0 });       // point one bone without moving its parents
pose.moveTo(200, 150);           // move the root joint
pose.tail('Hand');               // read placements: head(), tail(), angle(), worldAngle()
pose.artwork();                  // the posed artwork as vectors
layer.armature = rig.withPose(pose.toKey(12, 50)); // write a pose keyframe (ease 50)
// then re-bake: bakeArmatureLayer(layer, duration)
```

Lower-level building blocks in `armature.ts`: `solveForward` (forward kinematics), `solveReach`
(constrained CCD inverse kinematics), `solveAim`, `poseAt` (interpolated pose at a frame),
`createArmaturePoser` (pose to artwork) and `bakeArmatureLayer`. Authoring operations (create an
armature, add or delete bones, joint settings, pose keys, ease) are in `armature-edit.ts`; each
returns new layers and never changes its input.

## Not yet

- Exposing `createRig` inside the scripting runtime (the API above is shaped for it).
- Pins, spring physics and joint translation from Flash's bone properties.
- Editing an armature layer with drawing tools; they are blocked on pose layers, as in Flash.
- Timeline frame commands (insert/remove frames, cut/paste) don't move pose keyframes yet; a pose layer re-bakes its keys from the rig after such a change, and pose keys past a shortened timeline are dropped.
