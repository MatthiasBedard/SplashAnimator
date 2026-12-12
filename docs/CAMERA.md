# Cameras and layer depth

The drawing stage stays in 2D while you edit. Open **Window → Camera Preview** to see the shot and **Window → 3D Preview** to see the camera from outside. Drag the title bar to move either preview, resize it from the corner, or use the pop-out button. The desktop window stays above its editor. Choose **Dock** to return it to the workspace.

## Try a parallax move

1. Make a scene with a background and a foreground layer. In **Properties → Layer → Layer depth**, set the background Z to 600. Leave the foreground at 0.
2. Click the video camera beside the timeline's Add layer button. The yellow row takes its first pose from **Document settings → Canvas camera**.
3. Select a later frame on that row, press **F6**, and change Camera X to 200. Scrub to see the foreground move faster than the background in Camera Preview.
4. To keep a title fixed, click its camera icon beside the outline, eye and lock controls. An empty slot means that the layer stays in screen space and skips the lens effects.

Turn **Tween to next keyframe** off to hold a pose until a cut. Numeric properties and fog color interpolate linearly. Switches change at the destination key. A locked camera still renders. Hiding the camera or inserting a blank key reveals the next visible camera, falling back to the canvas camera.

Enable **Preferences → Camera → Allow multiple camera layers** for cuts between cameras. The top exposed camera wins. Turning this preference off preserves existing cameras.

## Placing artwork

- Positive Z moves away from the initial camera. Negative Z moves closer. An instance's Z adds to its layer's Z. Select a graphic or movie clip on the scene timeline and expand **Symbol depth** to edit that placement.
- **Resize with distance** applies perspective scaling to the Z offset. Leave it off for parallax with the original apparent size at the starting viewpoint.
- **Use Z axis for draw order** lets nearer artwork cover farther artwork. Equal depths retain their drawing order. Masks remain composited as groups.
- **Enable 3D rotation** exposes X and Y tilt. **Always face camera** keeps the plane facing the viewer as the camera turns.
- **Tween depth to next keyframe** animates depth and tilt on the track. Use the same instance at both endpoints.

## Flying and focusing

Select **Control camera** to edit the shot or **Control view** to move only the observer. Use W/A/S/D to fly, E/Q to rise and descend, Shift for faster movement and the wheel to adjust speed. Move the mouse to look around, or drag if mouse capture is unavailable. Home resets the view. Escape releases control and commits a camera move as one undo step. Change key assignments, speed, sensitivity and vertical direction under **Preferences → Camera**.

The yellow cube shows the camera in 3D Preview. The projected rectangle shows its framing at the reference distance. For a head-on shot at the default camera position and Z multiplier, set **Focal Z** to the artwork's combined Z. **Focus depth** sets the width of the sharp zone and **Blur** limits the softening outside it. **Fog** tints more distant planes. Shake intensity is in pixels, frequency in Hz and duration in seconds from the camera key.

The floating previews fit within 960 × 720 internal pixels. Export resolution follows the export settings. Perspective-tilted planes use bounded raster textures. For complex scenes on slower devices, close the observer when you finish positioning the camera.
