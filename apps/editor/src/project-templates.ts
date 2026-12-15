import type { Project } from '../../../packages/document/src';

/** A "Start new" choice on the welcome screen: a new project with this stage size and frame rate. */
export type ProjectTemplate = {
  id: string;
  name: string;
  /** Stage size in pixels. */
  width: number;
  height: number;
  /** Frames per second. */
  fps: number;
};

// Edit this list to change what the welcome screen offers. Sizes and frame rates must pass
// validateProject (1–8192 px a side, 1–120 fps).
export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  { id: 'full-hd', name: 'Full HD', width: 1920, height: 1080, fps: 24 },
  { id: 'hd', name: 'HD', width: 1280, height: 720, fps: 30 },
  { id: 'mobile-portrait', name: 'Mobile portrait', width: 1080, height: 1920, fps: 30 },
  { id: 'square', name: 'Square', width: 1080, height: 1080, fps: 30 },
];

/** "1920 × 1080 · 24 fps" */
export function templateSummary(template: Pick<ProjectTemplate, 'width' | 'height' | 'fps'>) {
  return `${template.width} × ${template.height} · ${template.fps} fps`;
}

/** Gives a new project the template's stage size and frame rate; everything else stays as created. */
export function applyProjectTemplate<T extends Pick<Project, 'width' | 'height' | 'fps'>>(
  project: T,
  template: Pick<ProjectTemplate, 'width' | 'height' | 'fps'>,
): T {
  project.width = template.width;
  project.height = template.height;
  project.fps = template.fps;
  return project;
}
