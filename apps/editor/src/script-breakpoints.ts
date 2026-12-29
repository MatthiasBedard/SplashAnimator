/** Lines to stop at while testing, by script path. Every window of the editor shares them. */
const prefix = 'splash-breakpoints:';
const listeners = new Set<() => void>();
window.addEventListener('storage', (event) => {
  if (event.key?.startsWith(prefix)) for (const listener of listeners) listener();
});
export function breakpointsOf(project: string): Record<string, number[]> {
  try {
    return JSON.parse(localStorage.getItem(prefix + project) ?? '{}') as Record<string, number[]>;
  } catch {
    return {};
  }
}
export function setBreakpoints(project: string, script: string, lines: readonly number[]): void {
  const all = breakpointsOf(project), next = [...new Set(lines)].sort((a, b) => a - b);
  if (String(all[script] ?? '') === String(next)) return;
  if (next.length) all[script] = next;
  else delete all[script];
  try {
    if (Object.keys(all).length) localStorage.setItem(prefix + project, JSON.stringify(all));
    else localStorage.removeItem(prefix + project);
  } catch {
    // Without storage, breakpoints last as long as their editor.
  }
  for (const listener of listeners) listener();
}
export function observeBreakpoints(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
