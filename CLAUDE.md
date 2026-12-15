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
- `script-editor.spec.ts`: 12 Monaco/heap tests.
- `script-order-stops.spec.ts`: 2 numeric-run tests (need the `createScriptSession` test hook).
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

## Project format (Dec 2026 cleanup)
- One schema version: 82. `validateProject` asserts it and `storage.validateManifest` rejects any other manifest or document version. There are no migrations; older projects don't open. The user asked for this while the app is early: don't add migrations or version gates unless asked.
- Removed with their saved fields: remembered motion (`motionSpans`, bake/preview/export modes, the shared-endpoint junction panel), root opacity bindings (`opacityBindings`), the sampled editing stage, and the older symbol tween upgrade. Tweens are live tweens only (`liveMotionSpans`). Also gone: the load-time repair of graphic tweens saved before keyframe cuts, and the mapping of retired panel ids in saved workspace layouts (an unknown panel id resets the layout to the default).

## Live sync with tablets (Web Server; fix-networking, Dec 2026)
- Rule: live sync never reads, copies, compares or validates a whole project on the editor's thread. Each side hands the project's JSON text (a string the editor keeps anyway, `projectRenderSignature`) to a background worker and gets back the few operations that change what it shows.
- Files: `remote-sync.ts` (operations, `HostDocument`, `ClientDocument`), `remote-session.ts` (`RemoteHost`, `RemoteClient`: transport and editor glue), `remote-host-core.ts` + `remote-host-worker.ts` (PC), `remote-client-core.ts` + `remote-sync-worker.ts` (tablet). The Rust side (`src-tauri/src/web_server.rs`) only relays text.
- A tablet stroke: the tablet's worker diffs the text and sends an `edit` (shape-level changes inside the keyframe). The PC's worker merges and validates it (`HostDocument.prepare`), the PC editor applies the returned operations with `applyShared` as one Undo step ("Edit from tablet"), then `commit` tells the other browsers. The tablet that drew gets a ~100-byte note (`same: 1`) and does not take its project again. A PC stroke goes the other way as an `update`.
- `applyShared` copies only the containers on the changed path: every untouched layer, keyframe and shape stays the same object, so the reactive state, the text cache and the renderer keep what they have. Don't hand the editor a deep copy.
- If the PC's project changed while its worker merged an edit (the text is not the one the worker saw) or the editor is mid-gesture, the PC sends `abort` and merges again later. Merge rules are unchanged: keyframes are atomic, a keyframe both devices changed is asked for again in full (`resend`) and the later edit replaces it whole, edits apply in timestamp order.
- The PC does no sync work while no browser is connected (`RemoteHost.audience`); a browser ignores what was broadcast before its `welcome`. The wire format did not change.
- `projectRenderSignature` is exactly `JSON.stringify(project)`, kept in pieces (`project-text.ts`, `project-text-cache.svelte.ts`): each shape, keyframe, layer, symbol and scene owns a derived text and only changed pieces are made again. Before this, any project with more than one keyframe per layer (or a symbol) was serialized whole through the reactive state after every edit: over a second on a tablet for 4.5 MB.
  - Svelte pitfall: a `$derived` created while another derived runs is not a dependency of it, so the reader goes stale. `outsideReader` in the cache works around it; `tests/project-text-cache.test.ts` compiles a fixture with the Svelte plugin to guard it.
- In App.svelte `clone(project)` parses that text instead of serializing the reactive project, `HistoryCapture.snapshot` is decoded only when read, and the Brush, Pencil, shape tools, Eraser and paint tools decode only their keyframe (`keyArtworkCopy`) and hand Undo the text (`new HistoryCapture(stamp)`). The brush keeps unchanged shapes as the objects they were in any project (`retainRoots`), not only single-keyframe ones.
- `validateRetainedDrawing` (the whole-project check after a Merge Drawing edit) took over a second on a tablet for 4.5 MB: it read the project through the reactive state and then copied it. It now uses `assertProject` (`validateProject` without the copy). Commits that already wait for a worker (Eraser, paint drops, Pencil, Brush) use `validateRetainedDrawingInBackground`: the same check on the project's text in `retained-drawing-worker.ts` (`retained-drawing-check.ts`), then they look again whether the project is still the one they started from. The synchronous callers (Delete, duplicate, region clipboard, Bucket fill joins) still check on the editor's thread.
- Still done on the whole project after every edit: the Undo snapshot (`HistoryEntry` encodes the text) and the recovery write (`localStorage.setItem`). Together about 20 ms per MB of project JSON on a 4x-throttled tablet page. Many e2e tests read the recovery record from localStorage right after an edit, so moving it needs the whole browser suite.
- Tests: `tests/remote-session.test.ts` runs a real `RemoteHost` and `RemoteClient`s over a fake network (pass a `HostTransport` / a `socket`), including a check that a stroke reads no artwork outside its keyframe. Native end-to-end: `tests/native/web-server.spec.ts` (needs `SPLASH_WEB_SERVER_TEST_EXE`).

## Reproducing user reports
Ask for, or try both values of, the settings that change behavior: Selection layers mode (Active layer / Visible), drawing mode (Merge / Object), inside a symbol or on the scene, and whether the frame is a key or inside a tween.
