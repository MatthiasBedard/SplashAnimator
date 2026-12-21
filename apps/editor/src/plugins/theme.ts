/**
 * The look of a plugin panel: the editor's colors as stable variables (--splash-text,
 * --splash-background, --splash-surface, --splash-line, --splash-accent, --splash-accent-text,
 * --splash-brand, --splash-on-brand, --splash-font) and plain styles for text and controls.
 * A panel can use the variables in its own styles and override the rest.
 */
export function panelTheme(root: Element = document.documentElement): string {
  const style = getComputedStyle(root);
  // Values go into a style element: keep only what colors and font lists are made of.
  const safe = (value: string, fallback: string) => {
    const trimmed = value.trim();
    return trimmed && trimmed.length < 200 && /^[#\w\s,.()%'"-]+$/.test(trimmed) ? trimmed : fallback;
  };
  const read = (name: string, fallback: string) => safe(style.getPropertyValue(name), fallback);
  const variables: Record<string, string> = {
    '--splash-text': safe(style.color, '#d9dbe4'),
    '--splash-background': safe(style.backgroundColor, '#20232a'),
    '--splash-surface': read('--surface-dark', '#202833'),
    '--splash-line': read('--accent-divider', '#47576d'),
    '--splash-accent': read('--accent', '#6baaff'),
    '--splash-accent-text': read('--accent-text', '#b5d5ff'),
    '--splash-brand': read('--brand', '#0064e5'),
    '--splash-on-brand': read('--on-brand', '#ffffff'),
    '--splash-font': safe(style.fontFamily, "'Segoe UI', sans-serif"),
  };
  const declarations = Object.entries(variables).map(([name, value]) => `${name}:${value}`).join(';');
  return `:root{color-scheme:dark;${declarations}}` +
    'html,body{margin:0}body{padding:10px;font:12px/1.45 var(--splash-font);color:var(--splash-text);background:var(--splash-background);accent-color:var(--splash-accent)}' +
    '*{box-sizing:border-box}button,input,select,textarea{font:inherit;color:inherit}' +
    'button{padding:4px 10px;border:1px solid var(--splash-line);border-radius:3px;background:var(--splash-surface);cursor:pointer}' +
    'button:hover{border-color:var(--splash-accent)}button.primary{background:var(--splash-brand);border-color:var(--splash-brand);color:var(--splash-on-brand)}' +
    'input,select,textarea{border:1px solid var(--splash-line);border-radius:3px;background:var(--splash-surface);padding:3px 6px}' +
    'a{color:var(--splash-accent-text)}:focus-visible{outline:2px solid var(--splash-accent);outline-offset:1px}';
}
