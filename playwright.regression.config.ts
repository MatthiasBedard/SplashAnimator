import { defineConfig } from '@playwright/test';

// Everyday workflows that have regressed before, against the production build.
// Run with `pnpm test:regression` (builds with a test license first). Every spec
// here passes today; a failure means a change broke one of these workflows.
// Add a spec when a regression is fixed so it cannot come back unnoticed.
const port = process.env.SPLASH_REGRESSION_PORT ?? '1422';
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: [
    // Startup, licensing and the workspace
    'startup.spec.ts',
    'licensing.spec.ts',
    'scenes.spec.ts',
    'toolbar-icons.spec.ts',
    'panel-workspace.spec.ts',
    'workspace-resize.spec.ts',
    'web-themes.spec.ts',
    'rulers.spec.ts',
    // Drawing, selection and editing paths
    'strokes.spec.ts',
    'pencil-merge.spec.ts',
    'pencil-quality.spec.ts',
    'selected-erase.spec.ts',
    'subselection-area.spec.ts',
    'subselection-retention.spec.ts',
    'paint-selection.spec.ts',
    'paint-region-transform.spec.ts',
    'polygon-lasso.spec.ts',
    'handle-snapping.spec.ts',
    'connected-anchor.spec.ts',
    'curve-anchor-retention.spec.ts',
    'selection-free-transform.spec.ts',
    'artwork-clipboard.spec.ts',
    'bitmap.spec.ts',
    'bitmap-trace.spec.ts',
    'text-layout.spec.ts',
    // Library and menus
    'library.spec.ts',
    'library-interaction.spec.ts',
    'context-menu.spec.ts',
    // Timeline frames, layers and tweens
    'timeline-insertion.spec.ts',
    'timeline-extend.spec.ts',
    'timeline-layer-ends.spec.ts',
    'timeline-layer-order.spec.ts',
    'timeline-layer-rename.spec.ts',
    'timeline-scrollbars.spec.ts',
    'layer-outlines.spec.ts',
    'layer-presentation.spec.ts',
    'layer-scene.spec.ts',
    'shape-tween-morph.spec.ts',
    'symbol-timeline-parity.spec.ts',
    'script-tweened-instances.spec.ts',
    'tween-scrub-performance.spec.ts',
    'live-update.spec.ts',
    'live-motion-stage.spec.ts',
    'live-graphics.spec.ts',
    'live-movies.spec.ts',
    // Masks
    'mask-authoring.spec.ts',
    'mask-resources.spec.ts',
    // Export
    'av-download.spec.ts',
    'opus.spec.ts',
    'project-av.spec.ts',
    'autosave-background.spec.ts',
    'script-explorer-menu.spec.ts',
    'menu-stacking.spec.ts',
    'view-menu-toggles.spec.ts',
    'selection-modes-transform.spec.ts',
    'stage-pan-reuse.spec.ts',
    'selection-stroke-scale-cache.spec.ts',
  ],
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : 2,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 1440, height: 1000 } },
  webServer: {
    command: `pnpm exec vite preview --config apps/editor/vite.config.ts --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
