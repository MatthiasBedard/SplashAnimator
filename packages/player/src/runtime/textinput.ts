import { core } from './core';
import { mul } from './display';
import { toCss } from './geom';
import { runScripts } from './movieclip';
import { stage } from './stage';
import { TextField } from './text';

/*
 * A focused input field is covered by a real text box, so typing, selecting, pasting, phone
 * keyboards and other writing systems work as everywhere else on the web.
 */
let box: HTMLInputElement | HTMLTextAreaElement | undefined, field: TextField | undefined;

function place(): void {
  if (!box || !field) return;
  if (!field.stage) {
    stage.focus = null;
    return;
  }
  const canvas = stage._canvas!, v = stage._view, r = canvas.clientWidth / canvas.width, l = canvas.clientHeight / canvas.height;
  const s = box.style, f = field._f, lift = field._lift();
  const m = mul(mul([v[0] * r, 0, 0, v[3] * l, v[4] * r, v[5] * l], field._world()), [1, 0, 0, 1, 0, lift]);
  s.left = canvas.offsetLeft + 'px';
  s.top = canvas.offsetTop + 'px';
  s.transform = `matrix(${m.join()})`;
  s.width = field.width / Math.abs(field.scaleX || 1) + 'px';
  // One line is centered in its box, so the box is one line high.
  s.height = (field.multiline ? field.height / Math.abs(field.scaleY || 1) : f.size * field.lineHeight) + 'px';
  s.font = field._font();
  s.lineHeight = String(field.lineHeight);
  s.letterSpacing = field.letterSpacing + 'px';
  s.textAlign = field.align;
  s.color = toCss(field.color);
  s.background = f.background ?? 'transparent';
}
function open(next: TextField): void {
  field = next;
  box = document.createElement(field.multiline ? 'textarea' : 'input');
  if (box instanceof HTMLInputElement) box.type = field.displayAsPassword ? 'password' : 'text';
  box.value = field.text;
  if (field.maxChars) box.maxLength = field.maxChars;
  box.spellcheck = false;
  box.setAttribute('aria-label', field.name || 'Text');
  Object.assign(box.style, { position: 'absolute', transformOrigin: '0 0', margin: '0', padding: '0', border: '0', outline: 'none', resize: 'none', overflow: 'hidden', boxSizing: 'border-box', zIndex: '1' });
  box.addEventListener('input', () => {
    if (!field || !box) return;
    const allowed = field.restrict ? box.value.replace(only(field.restrict), '') : box.value;
    if (allowed !== box.value) box.value = allowed;
    field._typed(allowed);
    runScripts();
  });
  box.addEventListener('blur', () => {
    if (stage.focus === field) stage.focus = null;
  });
  stage._canvas!.parentElement!.append(box);
  field._editing = true;
  field._fresh();
  place();
  box.focus();
  box.select();
}
/** 'A-Z 0-9' or '^abc' as an expression for everything that isn't allowed. */
function only(restrict: string): RegExp {
  const not = restrict.startsWith('^'), set = (not ? restrict.slice(1) : restrict).replace(/[\]\\^]/g, '\\$&');
  return new RegExp(`[${not ? '' : '^'}${set}]`, 'g');
}
function close(): void {
  const old = field, gone = box;
  field = box = undefined;
  if (!old) return;
  old._editing = false;
  old._fresh();
  gone?.remove();
}
core.start.push(() => {
  stage.on('focusIn', (e) => {
    if (e.target instanceof TextField && e.target._input) open(e.target);
  }, { capture: true });
  stage.on('focusOut', (e) => {
    if (e.target === field) close();
  }, { capture: true });
});
core.hooks.settle.push((inTick) => {
  if (!inTick) place();
});
core.hooks.reset.push(close);
