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

## Writing browser tests (learned clearing old failures, Dec 2026)
- A moved or nudged selection floats until it is dropped (Escape, or a click elsewhere); only then does the recovery copy (`splash-recovery-v1`) change. Press Escape before reading it.
- The editor ignores shortcuts while it is busy (`main.editor` gets `inert`): wait for `not.toHaveAttribute('inert', '')` before Undo.
- Menus exist in the page only while open, and a press elsewhere closes them; to keep one open while clicking another control, use `locator.dispatchEvent('click')`.
- Document tabs have their own "×" buttons: close a dialog with `button[aria-label="Close dialog"]`. Popups scroll inside `.popup-body`, the Export dialog inside `.export-layout`.
- To use real app modules in a test page, bundle them with `bundleForPage` (`tests/e2e/page-bundle.ts`) instead of pasting source files. Compare worker geometry with geometry computed in the page, not in Node: the last digit can round differently.
- A view moved by part of a pixel shows the earlier scene image and is drawn exactly once it rests for 150 ms (`viewSettleDelay`). Tests that count scene paints should let it settle first.
- HTML export defaults to the Splash player; the previous player's options need `previousHtmlPlayer(page)` from `tests/e2e/export-settings.ts`.

## Known failing browser tests (against a build, Windows, 2026-12-21)
Every spec file was run against a production build (`vite build` with a throwaway test licence, then `vite preview`; 4 workers) and the failures were sorted into outdated tests (updated or removed, each with a comment naming the change) and app bugs (fixed). These still fail; compare against them instead of re-running the previous commit:
- Need the dev server on port 1420, because its project folder bridge accepts only that host: the 4 "Saved to folder" tests in `audio-import.spec.ts`. Its test on line 37 is sensitive to load and passes alone.
- The previous player's HTML (`exportHTML`, "Animation only"): `nested-movies.spec.ts` "held graphic" and "mapped button Up" (HTML at ticks 4 and 6); `symbols.spec.ts` "published HTML loops Movie Clip-local Event and Start cues", "movie clips advance with the root paused and export across root loops" and "exported buttons cancel skipped reentry while whole-timeline holds keep movie continuity".
- `symbols.spec.ts`: "Test Movie plays one synchronized pass with Graphic inside Movie Clip sound" (the timeline waveform path stays empty), "button authoring preview animates nested movies and restarts changed state frames" (no "Edit symbol timeline" button in its group any more) and "stage button poses run nested movies independently and restart changed states".
- `timeline-range.spec.ts`: "multi-layer range batches..." (Remove frames fits the scene duration since Nov 30, 4e2e699; the rest of the test needs replanning), "explicit multi-track mapping..." (Copy mapped frame tracks says destinations must be separate from the sources while the frame selection has grown to the destination layer: probably an app bug), and both "distribute artwork to layers preserves ... exposure history and undo" (pixels).
- `gradient-preview.spec.ts`: the 2 accelerated text-rich tile cases (error about 10 against a limit of 8; depends on the GPU).
- `curve-snap.spec.ts`: "Pen previews and saves a true tangent from the previous anchor" (the cue check reads a blended pixel).
- `property-selection-retention.spec.ts`: "failed property rebuild restores..." (a fill edit on Merge Drawing paint no longer goes through the geometry worker, so the simulated failure never happens).
- `timeline-tween-automatic.spec.ts`: "mixed merged paint and Pencil curves..." (blue reads 15,15,255).
- `editor-page-zoom.spec.ts`: an app layout problem. At 200% page zoom on a 1024×768 window the stage column (tool bar, tool options, a canvas of at least 116 px) and the bottom dock (a 31 px header plus the timeline's 130 px minimum from `workspaceSizing`) need about 360 px of a 268 px work area, so the timeline is half below the window. Needs a design decision.
- Unchanged from before: `script-editor.spec.ts` "Monaco blur save rejects an actual intervening document Undo and retains the draft"; `symbol-menu.spec.ts` 2 detached paint-extraction worker tests; `cross-layer-selection.spec.ts` "merged publication rejects actual late policy/source after all detached worker results exist" (2); `text-authoring.spec.ts` 2 pixel and width comparisons.
- Not a failure, but noted: in `bucket.spec.ts`, deselecting after a recolor joins same-color paint adds an Undo step that changes nothing visible; the test steps over it (see its comment).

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

## Plugins (pluggin, Dec 2026)
- Guide for users and plugin authors: `docs/PLUGINS.md`. Authoring package with the typed API and four example plugins: `packages/plugin-api` (no package.json; excluded from the root tsconfig so its `splash` global stays out of the editor's types; check it with `node node_modules/typescript/bin/tsc -p packages/plugin-api`).
- Editor side, `apps/editor/src/plugins/`: `manifest.ts` (plugin.json checks, permissions, form fields), `sandbox.ts` with `sandbox.html`/`panel.html` (the sealed frames and their policy), `runtime.ts` (what runs in the plugin's worker: its source is sent into the sandbox, so it may not use imports or module values), `host.ts` (one running plugin; checks every message), `api.ts` (carries out a call after its permission and argument checks), `manager.svelte.ts` (discovery, grants, running plugins, panels, Stop activities), `sources.ts` (desktop plugin folder, browser IndexedDB). In App.svelte the block starts at "Plugins: the editor's side of the plugin API" (`pluginEditor`).
- Security model, keep it: plugin code runs in a Worker inside a `sandbox="allow-scripts"` frame (opaque origin, no IPC key) with a policy that allows inline and blob scripts and `connect-src` only for the origins the plugin declared and the user enabled. The desktop app serves those pages from `splash-plugin:` (`src-tauri/src/plugin_sandbox.rs`); the policy is written twice, there and in `sandbox.ts`, and both have tests with the same strings. The main window's policy allows only that scheme in `frame-src`. Never add `allow-same-origin`, IPC or a broader `frame-src`.
- Desktop reads a package only when it is first used (`desktop_plugins_load`: named files only, no links, size limits); plugin exports save through `save_plugin_export`.
- Svelte 5: an array or record in `$state` proxies its items, so `list.filter(item => item !== raw)` never matches a raw object. The manager's lists, which are only ever replaced, are `$state.raw` for that reason.
- Tests: unit `tests/plugin-*.test.ts` (`plugin-harness.ts` runs the real runtime in `node:vm` over a MessageChannel); browser `tests/e2e/plugins.spec.ts` (installs the examples with `setInputFiles(folder)`, probes the sandbox) and `tests/e2e/desktop-plugins.spec.ts` (mocked Tauri, the splash-plugin pages routed with their header policy). A panel's page: `page.frameLocator('[data-plugin-panel="<plugin>/<panel>"] iframe').frameLocator('iframe')`. Playwright init scripts also run in plugin frames: guard them with `window === window.top`. A frame navigation the policy refuses shows Chrome's error page in that frame, so don't expect the frame to keep its content.

## Timeline frame commands and large projects (Dec 2026)
- Insert frame / keyframe / blank keyframe (`insertTimelineCell` in App.svelte, `prepareTimelineRowInsertions` in `apps/editor/src/timeline-keyframe.ts`) cost what the edited rows cost, not what the project costs. The before-image is `new HistoryCapture(projectRenderSignature)` (its `snapshot` is the detached copy to prepare from, its `json` goes to Undo), and the prepared project shares every untouched layer, key and setting with it. A layer without tweens, camera or bones also shares each key's `shapes` array, so row commands must never write into a key's shapes (`tests/timeline-command-cost.test.ts` runs them on a frozen source and counts reads).
- `publishFrameTransaction` (remove, paste and move frames) takes its before-image the same way and checks the prepared project once.
- Don't add whole-project work per command: on a 1.7 MB project one `selectionTrajectoryStamp` is about 100 ms, `$state.snapshot(project)` 250 ms, `structuredClone` 35 ms, `validateLiveGraphicData` 50 ms. `validateProject` returns a JSON copy, which is most of its cost; `checkProject` is the same checks without the copy.
- What is left after any edit on such a project is about 200 ms for `projectRenderSignature` (JSON of the whole reactive document). Every edit pays it, also a layer toggle.
- Against `vite preview`, `editor.spec.ts` (lines 40, 143, 153, 164) and `shortcuts.spec.ts` (65, 162) fail with and without these changes; not looked into.

## Reproducing user reports
Ask for, or try both values of, the settings that change behavior: Selection layers mode (Active layer / Visible), drawing mode (Merge / Object), inside a symbol or on the scene, and whether the frame is a key or inside a tween.
