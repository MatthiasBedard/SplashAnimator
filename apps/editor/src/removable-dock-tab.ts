import type { Attachment } from 'svelte/attachments';

export type TabMenu = (tab: HTMLButtonElement, x: number, y: number, remove: () => void) => void;

export function removableDockTab(open: TabMenu, remove: () => void): Attachment<HTMLButtonElement> {
  return tab => {
    function context(event: MouseEvent) {
      event.preventDefault();
      event.stopPropagation();
      open(tab, event.clientX, event.clientY, remove);
    }
    function keyboard(event: KeyboardEvent) {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      event.preventDefault();
      event.stopPropagation();
      const box = tab.getBoundingClientRect();
      open(tab, box.left, box.bottom, remove);
    }
    tab.addEventListener('contextmenu', context);
    tab.addEventListener('keydown', keyboard);
    return () => {
      tab.removeEventListener('contextmenu', context);
      tab.removeEventListener('keydown', keyboard);
    };
  };
}
