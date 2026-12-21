// The desktop plugin folder. The plugins in it are found and run by plugins/manager.svelte.ts.
const folderKey = 'splash-plugin-folder-v1';

export function pluginFolder() {
  return localStorage.getItem(folderKey);
}

export function setPluginFolder(folder: string | null) {
  if (folder === null) localStorage.removeItem(folderKey);
  else localStorage.setItem(folderKey, folder);
}

export async function choosePluginFolder() {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('desktop_plugins_choose_folder');
}
