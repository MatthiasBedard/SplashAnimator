import type { Project } from '@splash/document';

export function usesMovieClipScripts(project: Pick<Project, 'frameScripts' | 'symbols'>) {
  if (!project.symbols?.some((def) => def.defaultPlayback === 'movie')) return false;
  return (
    project.frameScripts?.some((frame) => {
      const tokens = frame.source.match(
        /\/\/[^\n\r]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_$][\w$]*/g,
      );
      return tokens?.includes('getMovieClip');
    }) ?? false
  );
}
