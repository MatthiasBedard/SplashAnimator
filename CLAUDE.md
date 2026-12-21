# Claude Code notes for Splash Animator

@AGENTS.md

AGENTS.md above is the working agreement and wins over anything here. This file adds what earlier Claude sessions learned in this repo.

## Environment
- Windows checkout, pnpm 9 (`packageManager` in package.json), Svelte 5 + TypeScript monorepo: `apps/editor` (the app), `packages/*` (document, geometry, animation, scripting, stage, export-web, audio...).
- Git uses `core.autocrlf=true`; the working tree is CRLF, the repo is LF. Don't convert line endings by hand.
- Use this folder (`ClaudeWorkspace\ClientApp`), never the user's own checkout. Keep the user's dev server (port 1420) running; iteration browser tests use 1423, production tests 1422.

## Git
- Local commits only. Never push or touch remotes unless the user explicitly asks.
- Commit on the branch that is checked out (currently `drawing-fixes`) unless the user names another. Don't switch branches with uncommitted work.
- One user outcome per commit; say in the message when a test changed because behavior changed on purpose.

## Commands that work well
- Types: `pnpm check:types` (incremental). Full: `pnpm check` (svelte-check + tsc, a few minutes).
- Lint: `pnpm lint:changed <paths>`. Linting `App.svelte` directly needs a big stack: `node --stack-size=16000 node_modules/eslint/bin/eslint.js apps/editor/src/App.svelte`.
- Unit: `pnpm vitest run tests/<file>.test.ts`. The full suite (`pnpm test`) is ~400 files / ~10,500 tests and takes ~4 min on the 24-thread dev PC; run it once on final code, not per edit.
- Unit, while editing: `pnpm test:changed` runs only the tests that import files changed since the last commit; `pnpm test:fast` runs everything (~1 min). Both use `--mode fast`, which skips the ~40 tests with a timeout of 60 s or more (the 100,000-shape artwork-budget suites, ~80% of the suite's CPU time). `pnpm vitest related <source files>` and plain `pnpm vitest` (watch) also work. Changing package.json, vitest.config.ts or tests/setup makes `--changed` run everything. The full `pnpm test` is still required before committing.
- Browser, iterating: `pnpm test:iterate tests/e2e/<file>.spec.ts -g '<case>'`. First page load can take >10 s; tests use `toBeVisible({ timeout: 30_000 })` on the first button.
- Before committing changes to App.svelte or shared packages: `pnpm check:types`, `pnpm test`, `pnpm test:regression` (AGENTS.md).

## Known failing browser tests (as of the symbol export commit)
These failed before the latest changes too (checked in a Linux cloud copy with the iteration config; re-check once on Windows). Compare against them instead of re-running the previous commit:
- `script-editor.spec.ts` (against a build, Windows, 2026-12-19): only "Monaco blur save rejects an actual intervening document Undo and retains the draft".
- `script-order-stops.spec.ts`: "numeric mixed predicates..." (needs the `createScriptSession` test hook).
- `production.spec.ts` (against a build, 2026-12-19): about 140 of its 370 tests fail, nearly all in main-timeline motion, path, audio-worker and old script-engine tests that predate the Splash player. Before chasing one, run it on the commit you started from.
- `text-authoring.spec.ts` (dev server): about a dozen pixel and width comparisons (mixed-direction text, color ranges, Indic fallback, text-width reflow).
- `symbol-menu.spec.ts`: 2 detached paint-extraction worker tests ("Cancel during detached paint extraction cannot publish a symbol" and its sibling).
- `cross-layer-group.spec.ts`: 4 (keyboard groups; same-layer Group/Ungroup movie clock; movie/graphic with movie playback grouped onto another layer).
- `cross-layer-selection.spec.ts`: "merged publication rejects actual late policy/source after all detached worker results exist" (2).
- `timeline-range.spec.ts`: "Insert frame and Remove keyframe ... publish valid changes once" (since removed with opacity bindings).
- `editor-accessibility.spec.ts`: "application menus scroll long lists..." (two "Play" buttons in the Control menu).
- `timeline-tween-automatic.spec.ts`: "mixed merged paint and Pencil curves..." and one audio-commands test.
- `export-window.spec.ts`: 11 export tests (single-frame formats, configured PNG/GIF/HTML downloads, HTML sizing, live tween HTML, frame range). Probably because the cloud run had no export licence; not confirmed.
- `symbol-frame-sources.spec.ts`: "timeline Script attaches a starter and saves on blur, tab switch and window exit" and "root source Apply Undo and recovery preserve complete inactive symbol-local bodies".

## Where things live (symbol parity work, Dec 2026)
- `apps/editor/src/App.svelte` is ~23,500 lines. Search for a function by name; don't read it whole.
- Editing inside a symbol: a draft project (`scopedSymbol`), built by `prepareSymbolScene` and saved by `finishSymbolScene` / `composeScopedSymbolProject` in `apps/editor/src/symbol-scene-scope.ts`. Nested drafts stack through `suspendedParent`.
- Library edits inside a symbol: `apps/editor/src/symbol-library-draft.ts` (entries, organization, frame scripts of other symbols; delete/registration replayed as `symbolSceneLibraryOps`).
- Symbol live tweens: `timeline.liveMotionSpans` / `layer.liveMotionSpans`, with baked in-between keys. `symbolLayers()` = frame view, `symbolAuthoredLayers()` = editing view. Baking: `packages/animation/src/symbol-live-motion.ts`.
- Script placements: a tween keeps its instance (`packages/animation/src/placement-exposure.ts`); presentation bakes live tweens (`bakeScriptedTweens` in `packages/scripting/src/stage-visibility.ts`).
- Inside a symbol, Export swaps in the whole movie (`enterExportView`/`leaveExportView` in App.svelte) and restores the symbol when the window closes. The scene's frame scripts are edited from a symbol as `Frames/Scene/Frame N`, kept in the draft as `symbolSceneRootScripts` and published on Save.
- Buttons: new buttons (Library ＋ New → New button, or F8 with type Button) get Flash's four labelled frames via `flashButtonStates()` in `packages/geometry/src/symbols.ts`. A button can be motion tweened directly (`graphics` continuity) or inside a tweened movie clip (`movies` continuity). It stays one button for the whole tween:
  - the button plan takes the live tween ranges (`compileGraphicButtonPlan(..., tweens)`), and the live Test Movie session passes them and keeps Over/Down while a tweened button moves;
  - HTML export gives every pose one token (`tweenTokens` in `packages/export-web/src/index.ts`; movie clips on a tweened layer use `tweenMovieButtonSignature`, shared with the script routes), and `button-runtime.ts` carries the state to the pose with the same token;
  - outside the interactive players a button instance never plays through its frames: `symbolExposures` shows its Up frame unless playback is `single` (how the players ask for a state's frame);
  - scripts address a tweened button as one placement; a hidden tweened button lists its tween-start token and one token per in-between frame (`captureButtonVisibility`), because the step preview renders the tween baked into keys.
- Cross-layer clipboard: `apps/editor/src/cross-layer-clipboard.ts` (paste goes onto the selected layer; Merge Drawing copies float until deselected).
- Onion skins: `packages/animation/src/onion.ts` (`live` hook for live tween poses).
- Full history and rationale: the claude.ai project doc `claude/symbol-timeline-parity.md`.

## Bones and pose layers (ik-bone-tool, Dec 2026)
- Flash-style Bone tool (M). `layer.armature` holds the rest bones, artwork, bindings/skins and lean pose keys (`packages/document/src/armature.ts`); the layer's `keys` are generated by `bakeArmatureLayer` (`packages/geometry/src/armature.ts`). Authoring ops: `armature-edit.ts`; code-facing API: `rig.ts` (`createRig`). Details: `docs/ARMATURES.md`.
- Rig math is one self-contained function, `armatureKernel()` (`armature-kernel.ts`): don't reference imports or module values inside it, because the script sandbox embeds its source (`stage.getArmature`, `packages/scripting/src/stage-armature.ts`).
- Editor glue is the "IK Bone tool" block in App.svelte (`beginBoneGesture`/`moveBoneGesture`/`finishBoneGesture`, `editArmature`), `bone-tool.ts` (hit testing, overlay) and `ArmatureProperties.svelte`. An effect on `historyTick` (`syncArmatureLayers`) runs `reconcileArmatures` after every history change, including commands that bypass `recordChange`: tool edits on a posed frame go back into the rest artwork (`absorbArmatureEdits`) and pose keys and the span end follow timeline commands (`followTimelineEdit`). Pose span easing uses the timeline lanes (`pose:<frame>` span ids in `timeline-lanes.ts`).
- The older two-bone line rig (`two-bone-ik.ts`, `TwoBoneControls.svelte`) is separate and unchanged.

## Replace and shade brush (replace-shading-tool, Dec 2026)
- Tool `shade` (U) is the Brush with its own paint: `brushTool` in App.svelte is true for both, the draft is still a `brush` stroke, and the queued job carries `mode: 'recolor'` plus a `BrushRecolor` (`packages/geometry/src/brush-recolor.ts`). Settings and what one stroke paints: `apps/editor/src/recolor-brush.ts`; the shade picker is `ShadeStrip.svelte`.
- In Merge Drawing one planar map does the whole stroke: the footprint goes in as a seed with `recolor` (`planar.ts` `Item.recolor`, `planarMergeLayer` option `recolor`), and each face under it comes out as paint of the fill under it in that fill's new color. This costs about what a Brush stroke costs. Cutting each fill on its own (two planar merges per fill) took seconds for a long stroke; that path (`recolorPlacements` with `exactOverlap`) is now only the fallback when the map declines or a fill is not planar-mergeable (a blurred one, say). If the final merge declines too, the new paint stays above its fills unmerged (`retainedOverlap`). The older cutters are not used: they flatten the curves of everything touched.
- Outside Merge Drawing the same map (`visibleOverlaps`) gives each object new paint right above it, only where the object shows under the stroke. Brush objects and outlined objects are still cut as finely flattened outlines.
- Sample all layers (`recolorSettings.allLayers`, `BrushCommit.under`, `sampledRecolor`): the editor sends the artwork of the visible layers under the active one near the stroke (`artworkUnder`), the map reads the whole stack, and the new paint goes on the active layer only. Lines of the lower layers enter the map as their outlines so the paint stops at them. Tweened lower layers are read as their keyframe draws them.
- Unchanged shapes go back to the editor by reference (`unchangedRoots`), as with the Brush. The tool never moves to a new layer and follows the layer's drawing mode, not Separate brush objects.
- Shading all colors draws the stroke as see-through black or white (alpha = shade strength) and gives each fill its own shade on release; with a selected color the stroke is drawn in the one resulting color.

## Color sampling and color drags (replace-shading-tool, Dec 2026)
- `window-color.ts` reads the color at a window point from canvas pixels and computed styles, and draws an enlarged patch. `SamplerLens.svelte` shows the color chip and the zoomed view at the pointer; the Eyedropper tool (App.svelte, `eyedropperAt`) and the color picker's sample button (`ColorPickerHost.svelte`) both use it. Preference `samplerZoom` turns the zoomed view off.
- The picker's sampler is not an overlay: it listens on the document in the capture phase and takes only the left click (pick), right-click and Escape (cancel), so the wheel and the middle mouse button still move the view. The system EyeDropper API is not used: the desktop web view reports it as cancelled at once.
- A right-click with the Eyedropper tool puts the color in the stroke well and opens no context menu.
- Color drags live in `ColorPickerHost.svelte` (`colorDrags`): a press on any `input[type=color]` or any element with `data-color` (palette swatches outside reorder mode) that moves more than 5 px carries the color, and releasing over another well sets it through the well's own `change` event.

## Pen pressure, touch and pen input (Dec 2026)
- The Eraser follows pen pressure with the Brush's own settings (`pressureSize`, `minimumSize`, `brushResponse`): `beginErase` adds `pressure: { minimum, response }` to the queued erase, `eraserRadiusAt` / `eraserNib` in `packages/geometry/src/erase.ts` size the cutter per trail point through `brushNib`, and `paintEraserTrail` draws the same shape while dragging. A mouse or a finger reports pressure 1, so it erases at the whole size.
- Minimum size is stored as a fraction (0.01 to 1) and shown as a whole percentage, 1 to 100, in a scrub field (`minimumSize` in `tool-properties.ts`).
- Color wells and `data-color` swatches have `touch-action: none` (set in `ColorPickerHost.svelte`). Without it the browser takes a finger or pen drag as a scroll and cancels the press, which ended color drags.
- Press and hold (`long-press.ts`, host rules in App.svelte) is the right-click of a finger or a pen everywhere. In the timeline and on the canvas (`'gesture'`) it cancels the started gesture first; on the canvas only with the Selection and Subselection tools unless the preference turns it on for every tool, and a pen never with the other tools. Anywhere else (`'menu'`) it sends `contextmenu` and takes the press over only when a handler prevented the default, so a slow tap on a plain button is still a tap. A menu opened this way must not close on a release: the swatch menu is a `popover="manual"` for that reason (an auto popover is dismissed by the lifting finger).
- Browser tests: `tests/e2e/eraser-pressure.spec.ts`, `tests/e2e/touch-pen-interactions.spec.ts` (a finger through CDP `Input.dispatchTouchEvent`, which the browser can still turn into a scroll; a pen through `Input.dispatchMouseEvent` with `pointerType: 'pen'`).

## Scripts and the Splash player (splash-player-scripting, Dec 2026)
- Scripts run in `packages/player` (Flash-style API: `stop()`, `gotoAndPlay()`, instance names as variables). Control > Test movie plays a scripted movie in the Test Movie window, Control > Check scripts lists mistakes, and the script editor asks one shared language worker (`packages/player/src/language/language-worker.ts`, ended 1.5 s after the last editor closes).
- The older engine in `packages/scripting` only serves the "Animation only (previous player)" HTML export. Its preview window, script artwork worker, replay video, stop inspector and old language service were deleted with their tests (Dec 2026). The replay paths inside `packages/export-web` (`exportScriptReplayHTML`, `PresentationPose`) are woven into the shared animation exporter and were left in place.
- Browser tests that type scripts must use the new API: `timeline.stop()` and `state.x` are reported as mistakes.
- Tab order and the focus ring of a played movie: `packages/player/src/runtime/focus.ts` (`core.tab`, linked in for buttons, input text and click actions). Layer masks under a camera are drawn through `core.lens.order/paint/soft` (`scene-camera.ts`, `movieclip.ts` `_renderLayers`).
- On desktop the "One HTML file" export saves through `save_image_export` (it accepts `.html`); only "Web folder" uses `publishWebFolder`.
- Some spec files only work against a build (`**/assets/language-worker-*.js` routes, `dist/assets`): `script-editor.spec.ts`, `production.spec.ts`.

## Project format (Dec 2026 cleanup)
- One schema version: 82. `validateProject` asserts it and `storage.validateManifest` rejects any other manifest or document version. There are no migrations; older projects don't open. The user asked for this while the app is early: don't add migrations or version gates unless asked.
- Removed with their saved fields: remembered motion (`motionSpans`, bake/preview/export modes, the shared-endpoint junction panel), root opacity bindings (`opacityBindings`), the sampled editing stage, and the older symbol tween upgrade. Tweens are live tweens only (`liveMotionSpans`). Also gone: the load-time repair of graphic tweens saved before keyframe cuts, and the mapping of retired panel ids in saved workspace layouts (an unknown panel id resets the layout to the default).

## Reproducing user reports
Ask for, or try both values of, the settings that change behavior: Selection layers mode (Active layer / Visible), drawing mode (Merge / Object), inside a symbol or on the scene, and whether the frame is a key or inside a tween.
