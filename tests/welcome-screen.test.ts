import { describe, expect, it } from 'vitest';
import { newProject, validateProject } from '../packages/document/src';
import { ON_APP_OPEN_CHOICES, ON_APP_OPEN_KEY, loadOnAppOpen, normalizeOnAppOpen, resolveAppOpen, saveOnAppOpen }
  from '../apps/editor/src/app-open';
import { PROJECT_TEMPLATES, applyProjectTemplate, templateSummary } from '../apps/editor/src/project-templates';
import { RECENT_PROJECTS_KEY, RECENT_PROJECTS_LIMIT, forgetRecentProject, loadRecentProjects, normalizeRecentProjects,
  androidProjectSelection, recentProjectFolderName, recentProjectLocation, rememberRecentProject, updateRecentProjects, type RecentProject } from '../apps/editor/src/recent-projects';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}
const recent = (folder: string, at: number, name = folder.replace(/\.spl$/, '')): RecentProject => ({ folder, name, at });

it('distinguishes same-named Android projects across the library and two drives', () => {
  const local = '/data/files/projects/Robot.spl';
  const drive = '/data/cache/project-trees/one/Robot.spl';
  const other = '/data/cache/project-trees/two/Robot.spl';
  expect(androidProjectSelection(null)).toEqual({ external: true });
  expect(androidProjectSelection(local)).toEqual({ project: 'Robot.spl' });
  expect(androidProjectSelection('Robot.spl')).toEqual({ project: 'Robot.spl' });
  for (const folder of [drive, other]) {
    expect(androidProjectSelection(folder)).toEqual({ external: true, project: folder });
    expect(recentProjectLocation(folder, true)).toBe('Device or network drive · Robot.spl');
  }
  expect(recentProjectLocation(local, true)).toBe('App library · Robot.spl');
  expect(recentProjectLocation(drive, false)).toBe(drive);
});

describe('On app open', () => {
  it('offers Welcome screen, New project and Last project, with Welcome screen as the default', () => {
    expect(ON_APP_OPEN_CHOICES.map(choice => choice.label)).toEqual(['Welcome screen', 'New project', 'Last project']);
    expect(loadOnAppOpen(memoryStorage())).toBe('welcome');
    for (const saved of ['', 'Welcome', 'last project', '{"value":"new"}']) expect(normalizeOnAppOpen(saved)).toBe('welcome');
    for (const saved of [undefined, null, 3, {}]) expect(normalizeOnAppOpen(saved)).toBe('welcome');
  });

  it('keeps the chosen option', () => {
    const storage = memoryStorage();
    for (const { value } of ON_APP_OPEN_CHOICES) {
      saveOnAppOpen(storage, value);
      expect(storage.getItem(ON_APP_OPEN_KEY)).toBe(value);
      expect(loadOnAppOpen(storage)).toBe(value);
    }
  });

  it('falls back to the default when storage cannot be used', () => {
    const blocked = { getItem() { throw Error('denied'); }, setItem() { throw Error('denied'); } };
    expect(loadOnAppOpen(blocked)).toBe('welcome');
    expect(() => saveOnAppOpen(blocked, 'new')).not.toThrow();
  });

  it('shows the welcome screen or the new project as chosen', () => {
    const projects = [recent('Robot.spl', 20), recent('Bird.spl', 10)];
    expect(resolveAppOpen('welcome', [])).toEqual({ show: 'welcome' });
    expect(resolveAppOpen('welcome', projects)).toEqual({ show: 'welcome' });
    expect(resolveAppOpen('new', [])).toEqual({ show: 'new' });
    expect(resolveAppOpen('new', projects)).toEqual({ show: 'new' });
  });

  it('Last project reopens the most recent project and shows the welcome screen when there is none', () => {
    const projects = [recent('Robot.spl', 20), recent('Bird.spl', 10)];
    expect(resolveAppOpen('last', projects)).toEqual({ show: 'last', project: projects[0] });
    expect(resolveAppOpen('last', [])).toEqual({ show: 'welcome' });
  });

  it('a window that shows shared projects starts on the empty project they replace', () => {
    const projects = [recent('Robot.spl', 20)];
    for (const { value } of ON_APP_OPEN_CHOICES) expect(resolveAppOpen(value, projects, true)).toEqual({ show: 'new' });
  });
});

describe('recent projects', () => {
  it('puts an opened or saved project first and keeps one entry per folder', () => {
    let list = rememberRecentProject([], { folder: 'C:\\Art\\Robot.spl', name: 'Robot' }, 100);
    list = rememberRecentProject(list, { folder: 'C:\\Art\\Bird.spl', name: 'Bird' }, 200);
    expect(list.map(entry => entry.name)).toEqual(['Bird', 'Robot']);
    // Saving Robot again, under a new name, moves it to the top without a second entry.
    list = rememberRecentProject(list, { folder: 'C:\\Art\\Robot.spl', name: 'Robot v2' }, 300);
    expect(list).toEqual([
      { folder: 'C:\\Art\\Robot.spl', name: 'Robot v2', at: 300 },
      { folder: 'C:\\Art\\Bird.spl', name: 'Bird', at: 200 },
    ]);
  });

  it('keeps the newest projects up to the limit', () => {
    let list: RecentProject[] = [];
    for (let index = 0; index < RECENT_PROJECTS_LIMIT + 5; index++)
      list = rememberRecentProject(list, { folder: `Project ${index}.spl`, name: `Project ${index}` }, index + 1);
    expect(list).toHaveLength(RECENT_PROJECTS_LIMIT);
    expect(list[0].name).toBe(`Project ${RECENT_PROJECTS_LIMIT + 4}`);
    expect(list.at(-1)!.name).toBe('Project 5');
  });

  it('removes a project from the list', () => {
    const list = [recent('Robot.spl', 20), recent('Bird.spl', 10)];
    expect(forgetRecentProject(list, 'Robot.spl')).toEqual([list[1]]);
    expect(forgetRecentProject(list, 'Missing.spl')).toEqual(list);
  });

  it('reads a stored list in its order and drops entries it cannot use', () => {
    expect(normalizeRecentProjects([
      recent('New.spl', 50),
      null, 'Robot.spl', { name: 'No folder', at: 9 }, { folder: '', name: 'Empty', at: 9 },
      recent('Old.spl', 5),
      { folder: 'New.spl', name: 'Repeated', at: 1 },
      { folder: '/home/me/Unnamed.spl', name: '  ', at: 'yesterday' },
    ])).toEqual([
      { folder: 'New.spl', name: 'New', at: 50 },
      { folder: 'Old.spl', name: 'Old', at: 5 },
      { folder: '/home/me/Unnamed.spl', name: 'Unnamed', at: 0 },
    ]);
    for (const saved of [undefined, null, 'Robot.spl', { folder: 'Robot.spl' }]) expect(normalizeRecentProjects(saved)).toEqual([]);
  });

  it('names a folder by its last path segment', () => {
    expect(recentProjectFolderName('C:\\Art\\Robot.spl')).toBe('Robot.spl');
    expect(recentProjectFolderName('/data/user/0/app/projects/Bird.spl')).toBe('Bird.spl');
    expect(recentProjectFolderName('Fish.spl')).toBe('Fish.spl');
  });

  it('stores the list and keeps what another window added meanwhile', () => {
    const storage = memoryStorage();
    expect(loadRecentProjects(storage)).toEqual([]);
    updateRecentProjects(storage, list => rememberRecentProject(list, { folder: 'Robot.spl', name: 'Robot' }, 10));
    // Another window records Bird before this one records Fish.
    storage.setItem(RECENT_PROJECTS_KEY, JSON.stringify([recent('Bird.spl', 20), ...loadRecentProjects(storage)]));
    const list = updateRecentProjects(storage, current => rememberRecentProject(current, { folder: 'Fish.spl', name: 'Fish' }, 30));
    expect(list.map(entry => entry.name)).toEqual(['Fish', 'Bird', 'Robot']);
    expect(loadRecentProjects(storage)).toEqual(list);
    expect(updateRecentProjects(storage, current => forgetRecentProject(current, 'Bird.spl')).map(entry => entry.name)).toEqual(['Fish', 'Robot']);
  });

  it('reads an unusable stored list as empty and survives a failed write', () => {
    expect(loadRecentProjects(memoryStorage({ [RECENT_PROJECTS_KEY]: '{not json' }))).toEqual([]);
    expect(loadRecentProjects({ getItem() { throw Error('denied'); } })).toEqual([]);
    const full = { getItem: () => null, setItem() { throw Error('quota'); } };
    expect(updateRecentProjects(full, list => rememberRecentProject(list, { folder: 'Robot.spl', name: 'Robot' }, 10)))
      .toEqual([{ folder: 'Robot.spl', name: 'Robot', at: 10 }]);
  });
});

describe('Start new templates', () => {
  it('offers three or four templates with distinct ids and names', () => {
    expect(PROJECT_TEMPLATES.length).toBeGreaterThanOrEqual(3);
    expect(PROJECT_TEMPLATES.length).toBeLessThanOrEqual(4);
    expect(new Set(PROJECT_TEMPLATES.map(template => template.id)).size).toBe(PROJECT_TEMPLATES.length);
    expect(new Set(PROJECT_TEMPLATES.map(template => template.name)).size).toBe(PROJECT_TEMPLATES.length);
  });

  it.each(PROJECT_TEMPLATES.map(template => [template.name, template] as const))(
    '%s starts a valid project with its stage size and frame rate', (_name, template) => {
      const untouched = newProject();
      const project = applyProjectTemplate(newProject(), template);
      expect(project).toMatchObject({ width: template.width, height: template.height, fps: template.fps });
      expect(() => validateProject(project)).not.toThrow();
      // Only the stage size and the frame rate differ from a new project.
      expect({ ...project, id: '', layers: [], width: 0, height: 0, fps: 0 })
        .toEqual({ ...untouched, id: '', layers: [], width: 0, height: 0, fps: 0 });
      expect(project.layers).toHaveLength(untouched.layers.length);
    });

  it('describes a template by its size and frame rate', () => {
    expect(templateSummary({ width: 1920, height: 1080, fps: 24 })).toBe('1920 × 1080 · 24 fps');
    expect(PROJECT_TEMPLATES.map(templateSummary)).toEqual([
      '1920 × 1080 · 24 fps', '1280 × 720 · 30 fps', '1080 × 1920 · 30 fps', '1080 × 1080 · 30 fps',
    ]);
  });
});
