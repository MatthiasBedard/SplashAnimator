/** Projects the user opened or saved, newest first. Shown on the welcome screen. */
export type RecentProject = {
  /** The project's .spl folder as the storage layer names it: a full path in the desktop and
   * mobile apps, a folder name in the browser. */
  folder: string;
  /** The project's name when it was last opened or saved. */
  name: string;
  /** When it was last opened or saved, in milliseconds since the epoch. */
  at: number;
};

export const RECENT_PROJECTS_KEY = 'splash-recent-projects-v1';
export const RECENT_PROJECTS_LIMIT = 10;

type RecentStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** The folder's own name ("Robot.spl"), without its parent folders. */
export function recentProjectFolderName(folder: string) {
  return folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;
}

/** Provider selections have a stable, drive-specific identity. Never fall back
 * to opening a same-named project in the private library. */
export function androidProjectSelection(folder: string | null) {
  if (!folder) return { external: true };
  if (folder.includes('/project-trees/')) return { external: true, project: folder };
  return { project: recentProjectFolderName(folder) };
}

export function recentProjectLocation(folder: string, android: boolean) {
  if (!android) return folder;
  const location = androidProjectSelection(folder).external ? 'Device or network drive' : 'App library';
  return `${location} · ${recentProjectFolderName(folder)}`;
}

/** Drops malformed entries and repeated folders and keeps the first RECENT_PROJECTS_LIMIT. The
 * list is kept in the order it was written, which is newest first. */
export function normalizeRecentProjects(value: unknown): RecentProject[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const list: RecentProject[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue;
    const { folder, name, at } = entry as Partial<RecentProject>;
    if (typeof folder !== 'string' || !folder || folder.length > 4096 || seen.has(folder)) continue;
    seen.add(folder);
    list.push({
      folder,
      name: typeof name === 'string' && name.trim() ? name.slice(0, 200)
        : recentProjectFolderName(folder).replace(/\.spl$/i, ''),
      at: typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : 0,
    });
  }
  return list.slice(0, RECENT_PROJECTS_LIMIT);
}

/** The list with this project first; an earlier entry for the same folder is replaced. */
export function rememberRecentProject(
  list: readonly RecentProject[],
  project: { folder: string; name: string },
  at: number,
): RecentProject[] {
  return normalizeRecentProjects([{ ...project, at }, ...list.filter(entry => entry.folder !== project.folder)]);
}

export function forgetRecentProject(list: readonly RecentProject[], folder: string): RecentProject[] {
  return list.filter(entry => entry.folder !== folder);
}

export function loadRecentProjects(storage: Pick<Storage, 'getItem'>): RecentProject[] {
  try { return normalizeRecentProjects(JSON.parse(storage.getItem(RECENT_PROJECTS_KEY) ?? '[]')); }
  catch { return []; }
}

/** Applies a change to the stored list and returns the result. The list is read again first so
 * another window's entries are kept. A failed write still returns the changed list for this session. */
export function updateRecentProjects(
  storage: RecentStorage,
  change: (list: RecentProject[]) => RecentProject[],
): RecentProject[] {
  const next = change(loadRecentProjects(storage));
  try { storage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(next)); }
  catch { /* The list still applies to the current session. */ }
  return next;
}
